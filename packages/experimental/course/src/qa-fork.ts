/**
 * Host-side Q&A Session Fork orchestration using verified DSH Session/Agent APIs:
 * - `buildForkSeed` (`@deepseek-ai/dsh-session`)
 * - `ReadonlySessionData.fork` (`@deepseek-ai/dsh-session-data`)
 * - `ctx.agents.createFromData` (`@deepseek-ai/dsh-agent`)
 *
 * Keeps forked Q&A messages isolated in the side child Session (`origin: 'side'`,
 * `parentSession: mainSession.id`) and clears any inherited main-course inbox items
 * before injecting the serialized circled context as the child's first question.
 * @module @deepseek-ai/dsh-course/qa-fork
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { buildForkSeed, SessionSeq } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionData } from '@deepseek-ai/dsh-session-data'
import { CourseError } from './errors.ts'
import { registerCourseQaTutorPrompt } from './prompts.ts'
import { serializeQaAnchorContext } from './qa-context.ts'
import type { SerializedQaContext } from './qa-context.ts'
import type { CourseState, QaAnchor, SimParamValue } from './types.ts'

/** Inputs for {@link forkCourseQaSession}. */
export interface ForkCourseQaOptions {
  /** Optional explicit child SessionId; generated automatically when omitted. */
  readonly qaSessionId?: SessionId | undefined
  readonly state: CourseState
  readonly anchor: QaAnchor
  readonly question?: string | undefined
  readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>> | undefined
  readonly signal?: AbortSignal | undefined
}

/** Result returned by {@link forkCourseQaSession}. */
export interface ForkCourseQaResult {
  readonly qaSessionId: SessionId
  readonly handle: AgentHandle
  readonly boundary: SessionSeq
  readonly serialized: SerializedQaContext
}

/**
 * Resolve the latest contiguous event `SessionSeq` boundary safe to fork from
 * (bounded by `persistedEventCount` when storage persistence tracks a watermark).
 * @param events - source session events with contiguous seqs starting at 0.
 * @param persistedEventCount - optional persisted event watermark.
 * @returns inclusive fork boundary seq, or `undefined` if no events exist.
 */
export function selectCourseForkBoundary(
  events: readonly SessionEvent[],
  persistedEventCount?: number,
): SessionSeq | undefined {
  if (events.length === 0) return undefined
  const limit = persistedEventCount !== undefined && persistedEventCount > 0
    ? Math.min(events.length, persistedEventCount)
    : events.length
  const boundaryIdx = limit - 1
  if (boundaryIdx < 0) return undefined
  const event = events[boundaryIdx]
  if (event === undefined || event.seq !== boundaryIdx) return undefined
  return SessionSeq(boundaryIdx)
}

/**
 * Construct a forked Q&A seed event list over `[0..boundary]` using the
 * repository's canonical `buildForkSeed` (adds `session/end-seed { inherited: true }`
 * and closes any open turn/step cleanly with `kind: 'forked'`).
 * @param events - source main-course events.
 * @param boundary - inclusive event seq boundary.
 * @returns detached fork seed event array.
 */
export function buildCourseQaForkSeed(
  events: readonly SessionEvent[],
  boundary: SessionSeq,
): SessionEvent[] {
  if (boundary < 0 || boundary >= events.length || events[boundary]?.seq !== boundary) {
    throw new CourseError(
      `invalid fork boundary ${boundary} for event log of length ${events.length}`,
      'COURSE_FORK_FAILED',
    )
  }
  return buildForkSeed(events, boundary)
}

/**
 * Serialize a Host `CourseState` and circled `QaAnchor` into the structured
 * context block injected as the forked Q&A child session's first user question.
 * @param state - main-course state at the raise-hand instant.
 * @param anchor - circled stage anchor.
 * @param question - optional explicit learner question.
 * @param simParamsSnapshot - optional live client slider parameter snapshot.
 * @returns structured {@link SerializedQaContext}.
 */
export function serializeHostQaContext(
  state: CourseState,
  anchor: QaAnchor,
  question?: string,
  simParamsSnapshot?: Readonly<Record<string, SimParamValue>>,
): SerializedQaContext {
  const latestBeat = state.beats.at(-1)
  return serializeQaAnchorContext(
    {
      mathSteps: state.math.steps,
      highlightedMathStepId: state.math.highlightedStepId,
      codeFiles: state.code.files,
      activeCodeFile: state.code.activeFilePath,
      sim: state.sim,
      simParams: simParamsSnapshot ?? state.sim?.params ?? {},
      ...(state.stage === undefined ? {} : { stageModules: state.stage.modules }),
      beatId: latestBeat?.beatId ?? null,
      spokenScript: latestBeat?.spokenScript,
    },
    anchor,
    question,
  )
}

/**
 * Fork an isolated side Q&A child Session from `mainSession` via the verified
 * `ReadonlySessionData.fork(...)` + `ctx.agents.createFromData(...)` path,
 * clear any inherited main-course inbox items in `setup`, and enqueue the
 * serialized circled context as the child Session's opening user question.
 * Main-course timeline events are never polluted by Q&A child messages.
 * @param ctx - Host Cordis context providing `agents`.
 * @param mainSession - live main-course Session being paused for Q&A.
 * @param options - stage state, circled anchor, optional question, and optional explicit child id.
 * @returns forked child handle, id, boundary, and serialized context.
 * @throws {CourseError} with code `'COURSE_FORK_FAILED'` when forking or agent creation fails.
 */
export async function forkCourseQaSession(
  ctx: Context,
  mainSession: Session,
  options: ForkCourseQaOptions,
): Promise<ForkCourseQaResult> {
  if (mainSession.header.origin === 'side' || mainSession.header.origin === 'subagent') {
    throw new CourseError(
      `cannot fork a course Q&A session from a ${mainSession.header.origin} session`,
      'COURSE_FORK_FAILED',
    )
  }

  const agents = ctx.get('agents')
  if (agents === undefined) {
    throw new CourseError(
      'cannot fork Q&A child session: ctx.agents service is unavailable',
      'COURSE_FORK_FAILED',
    )
  }

  const sourceView = mainSession.readonlyView()
  const sourceEvents = await mainSession.readEvents()
  const boundary = selectCourseForkBoundary(sourceEvents, sourceView.persistedEventCount)
  if (boundary === undefined) {
    throw new CourseError(
      `cannot fork Q&A child session: main session "${mainSession.id}" has no committed events`,
      'COURSE_FORK_FAILED',
    )
  }

  const childId = options.qaSessionId ?? brandString<SessionId>(`course-qa-${randomUUID()}`)
  const serialized = serializeHostQaContext(
    options.state,
    options.anchor,
    options.question,
    options.simParamsSnapshot,
  )

  let childData: SessionData
  try {
    childData = await sourceView.fork(childId, {
      at: boundary,
      meta: {
        ...(mainSession.header.cwd === undefined ? {} : { cwd: mainSession.header.cwd }),
        origin: 'side',
        parentSession: mainSession.id,
      },
    })
  } catch (error) {
    throw new CourseError(
      `failed to fork session "${mainSession.id}" at seq ${boundary}: ${error instanceof Error ? error.message : String(error)}`,
      'COURSE_FORK_FAILED',
      { cause: error },
    )
  }

  const inheritedRoute = agents.get(mainSession.id)?.model.current()
    ?? mainSession.requestHeader()?.config

  let handle: AgentHandle
  try {
    handle = await agents.createFromData(childData, {
      mode: 'create',
      ...(inheritedRoute === undefined
        ? {}
        : { agentOptions: { provider: inheritedRoute.provider, model: inheritedRoute.model } }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      setup(agentCtx, agent) {
        // Clear any pending main-course inbox items inherited at the fork boundary
        // so the Q&A child agent only answers the learner's circled question.
        agent.inbox.clear()
        // Wire model-selection listener so the forked side agent emits model-switch
        // notices on agent/pre-step just like client-ui-sidechat.
        installModelSelection(agentCtx)
        if (agentCtx.get('systemPrompt') !== undefined) {
          registerCourseQaTutorPrompt(agentCtx, childId, serialized.promptBlock)
        }
      },
    })
  } catch (error) {
    throw new CourseError(
      `failed to start forked Q&A agent "${childId}": ${error instanceof Error ? error.message : String(error)}`,
      'COURSE_FORK_FAILED',
      { cause: error },
    )
  }

  // Enqueue circled context + question as the Q&A child session's first message (never touches mainSession)
  handle.agent.followup(createUserMessage({
    content: [{ type: 'text', text: serialized.promptBlock }],
    source: { kind: 'course', reason: 'qa-question' },
  }))

  return {
    qaSessionId: childId,
    handle,
    boundary,
    serialized,
  }
}
