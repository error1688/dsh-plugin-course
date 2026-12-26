/**
 * Host-side Q&A Session Fork orchestration using verified DSH Session/Agent APIs:
 * - `buildForkSeed` (`@deepseek-ai/dsh-session`)
 * - `ReadonlySessionData.fork` (`@deepseek-ai/dsh-session-data`)
 * - `ctx.agents.createFromData` (`@deepseek-ai/dsh-agent`)
 *
 * Keeps forked Q&A messages isolated in the side child Session (`origin: 'side'`,
 * `parentSession: mainSession.id`), clears inherited main-course inbox items and
 * session-scoped control states (`todos`, `plan`, `goal`), inherits `reasoningEffort`
 * and `agentPreset`, attaches the child to the source Workspace when available,
 * guards all main-course tools at `tools/pre-execute`, and injects the serialized
 * circled context as the child's opening question.
 * @module @deepseek-ai/dsh-course/qa-fork
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm/types'
import { buildForkSeed, SessionSeq } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionData } from '@deepseek-ai/dsh-session-data'
import type {} from '@deepseek-ai/dsh-tools'
import { CourseError } from './errors.ts'
import { registerCourseQaTutorPrompt } from './prompts.ts'
import { serializeQaAnchorContext } from './qa-context.ts'
import type { SerializedQaContext } from './qa-context.ts'
import { COURSE_TOOL_NAMES } from './tools.ts'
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

/** Optional Host `agentPresets` service surface resolved dynamically. */
interface OptionalAgentPresetsService {
  resolve(presetId?: string): Promise<{ readonly id: string }>
  mount(ctx: Context, presetId: string): Promise<void>
}

/** Optional Host `workspaceRegistry` service surface resolved dynamically. */
interface OptionalWorkspaceEntry {
  readonly id: string
  readonly sessionIds: readonly SessionId[]
  attachSession(sessionId: SessionId): Promise<void>
}

interface OptionalWorkspaceRegistryService {
  list(): readonly OptionalWorkspaceEntry[]
}

/** Optional Host `sessionQuery` service surface resolved dynamically for ancestor workspace lookup. */
interface OptionalSessionQueryService {
  traceSession(sessionId: SessionId): Promise<{
    readonly ancestors: readonly { readonly header: SessionHeader }[]
  }>
}

/** Optional Host `agentDefaultModel` service surface resolved dynamically. */
interface OptionalAgentDefaultModelService {
  currentSelection(): {
    readonly provider: string
    readonly model: string
    readonly reasoningEffort?: string
  }
}

interface OptionalServiceMap {
  agentPresets: OptionalAgentPresetsService
  workspaceRegistry: OptionalWorkspaceRegistryService
  sessionQuery: OptionalSessionQueryService
  agentDefaultModel: OptionalAgentDefaultModelService
}

function getOptionalService<K extends keyof OptionalServiceMap>(
  ctx: Context,
  name: K,
): OptionalServiceMap[K] | undefined {
  const key: string = name
  const candidate: unknown = ctx.get(key)
  return typeof candidate === 'object' && candidate !== null
    ? candidate as OptionalServiceMap[K]
    : undefined
}

const FORBIDDEN_QA_TOOLS: ReadonlySet<string> = new Set(COURSE_TOOL_NAMES)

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
  if (persistedEventCount !== undefined && persistedEventCount <= 0) return undefined
  const limit = persistedEventCount !== undefined
    ? Math.min(events.length, persistedEventCount)
    : events.length
  const boundaryIdx = limit - 1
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

function hasUnfinishedTodoInEvents(events: readonly SessionEvent[]): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event === undefined || (event.type as string) !== 'todo/write') continue
    const data = event.data as { readonly todos?: readonly { readonly status?: string }[] } | undefined
    return data?.todos?.some(todo => todo.status !== 'completed') === true
  }
  return false
}

/** Clear inherited session-scoped control state (`todos`, `plan`, `goal`) on the forked Q&A child. */
function dropInheritedQaControlState(
  agentCtx: Context,
  agent: Agent,
  hasUnfinishedTodo: boolean,
): void {
  const projections = agentCtx.get('sessionProjections')
  const { session } = agent
  const rawValues = projections === undefined
    ? {}
    : (projections.getProjections(session, ['todos', 'plan', 'goal'] as never[]).values as {
      readonly todos?: readonly unknown[]
      readonly plan?: { readonly active?: boolean; readonly pending?: boolean }
      readonly goal?: { readonly goal: { readonly id: string; readonly revision: number }; readonly updatedAt: number } | null
    })
  const appendRaw = session.append.bind(session) as (type: string, data: Record<string, unknown>) => void

  if ((rawValues.todos?.length ?? 0) > 0 || hasUnfinishedTodo) {
    appendRaw('todo/write', { todos: [] })
  }
  if (rawValues.plan?.active === true || rawValues.plan?.pending === true) {
    appendRaw('plan/mode', { active: false })
  }
  if (rawValues.goal != null) {
    appendRaw('goal/change', {
      kind: 'goal/change',
      version: 1,
      operation: 'clear',
      cleared: { id: rawValues.goal.goal.id, revision: rawValues.goal.goal.revision + 1 },
      clearedAt: Math.max(Date.now(), rawValues.goal.updatedAt),
    })
  }
}

/** Resolve the Workspace that owns `source` (or its nearest ancestor when `sessionQuery` is mounted). */
async function resolveSourceWorkspace(
  ctx: Context,
  source: SessionHeader,
): Promise<OptionalWorkspaceEntry | undefined> {
  const registry = getOptionalService(ctx, 'workspaceRegistry')
  if (registry === undefined) return undefined
  const workspaces = registry.list()
  const direct = workspaces.find(workspace => workspace.sessionIds.includes(source.id))
  if (direct !== undefined || source.parentSession === undefined) return direct
  const query = getOptionalService(ctx, 'sessionQuery')
  if (query === undefined) return undefined
  try {
    const lineage = await query.traceSession(source.id)
    for (const ancestor of lineage.ancestors) {
      const workspace = workspaces.find(candidate => candidate.sessionIds.includes(ancestor.header.id))
      if (workspace !== undefined) return workspace
    }
  } catch (error) {
    ctx.logger.warn(`course: ancestor workspace lookup failed for "${source.id}": ${String(error)}`)
  }
  return undefined
}

/**
 * Fork an isolated side Q&A child Session from `mainSession` via the verified
 * `ReadonlySessionData.fork(...)` + `ctx.agents.createFromData(...)` path,
 * clear inherited main-course inbox items and session control state (`todos`/`plan`/`goal`),
 * inherit model/reasoning effort and `agentPreset`, attach the child to the source Workspace,
 * block all course tools at `tools/pre-execute`, and enqueue the serialized circled context
 * as the child Session's opening user question.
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

  const presets = getOptionalService(ctx, 'agentPresets')
  let resolvedPresetId: string | undefined
  if (presets !== undefined) {
    const projectedValues: unknown = ctx.get('sessionProjections')
      ?.getProjections(mainSession, ['agentPreset'] as never[])
      .values
    const sourcePreset = readAgentPreset(projectedValues)
    try {
      resolvedPresetId = (await presets.resolve(sourcePreset ?? undefined)).id
    } catch (error) {
      ctx.logger.warn(`course: failed to resolve agentPreset for Q&A fork "${childId}": ${String(error)}`)
    }
  }

  const workspace = await resolveSourceWorkspace(ctx, mainSession.header)
  const hasUnfinishedTodo = hasUnfinishedTodoInEvents(sourceEvents.slice(0, boundary + 1))

  let childData: SessionData
  try {
    childData = await sourceView.fork(childId, {
      at: boundary,
      meta: {
        ...(mainSession.header.cwd === undefined ? {} : { cwd: mainSession.header.cwd }),
        origin: 'side',
        parentSession: mainSession.id,
        ...(resolvedPresetId === undefined ? {} : { agentPreset: resolvedPresetId }),
      },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
  } catch (error) {
    throw new CourseError(
      `failed to fork session "${mainSession.id}" at seq ${boundary}: ${error instanceof Error ? error.message : String(error)}`,
      'COURSE_FORK_FAILED',
      { cause: error },
    )
  }

  const parentAgent = agents.get(mainSession.id)
  const inheritedRoute = parentAgent?.model.current()
    ?? mainSession.requestHeader()?.config
    ?? getOptionalService(ctx, 'agentDefaultModel')?.currentSelection()
  const inheritedMaxTokens = parentAgent?.options.maxTokens

  let handle: AgentHandle
  try {
    handle = await agents.createFromData(childData, {
      ...(inheritedRoute === undefined && inheritedMaxTokens === undefined
        ? {}
        : {
          agentOptions: {
            ...(inheritedRoute === undefined
              ? {}
              : {
                provider: inheritedRoute.provider,
                model: inheritedRoute.model,
                ...(inheritedRoute.reasoningEffort === undefined
                  ? {}
                  : { reasoningEffort: brandString<ReasoningEffortId>(inheritedRoute.reasoningEffort) }),
              }),
            ...(inheritedMaxTokens === undefined ? {} : { maxTokens: inheritedMaxTokens }),
          },
        }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      async setup(agentCtx, agent) {
        // Clear any pending main-course inbox items inherited at the fork boundary
        // so the Q&A child agent only answers the learner's circled question.
        agent.inbox.clear()
        // Wire model-selection listener so the forked side agent emits model-switch
        // notices on agent/pre-step just like client-ui-sidechat.
        installModelSelection(agentCtx)
        if (presets !== undefined && resolvedPresetId !== undefined) {
          await presets.mount(agentCtx, resolvedPresetId)
        }
        dropInheritedQaControlState(agentCtx, agent, hasUnfinishedTodo)
        // Enforce tool-layer isolation so Q&A child sessions can never invoke course write tools.
        agentCtx.on('tools/pre-execute', async (exec, next) => {
          if (FORBIDDEN_QA_TOOLS.has(exec.name)) {
            return {
              kind: 'deny' as const,
              reason: `Course tool "${exec.name}" is forbidden inside a forked Q&A side session.`,
              info: { name: 'CourseError', code: 'COURSE_TOOL_FORBIDDEN_IN_STATE' },
            }
          }
          return next()
        })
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

  if (workspace !== undefined) {
    try {
      await workspace.attachSession(childId)
    } catch (error) {
      ctx.logger.warn(
        `course: Q&A session "${childId}" forked but failed to attach to workspace "${workspace.id}": ${String(error)}`,
      )
    }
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

/** Read the optional `agentPreset` projection without depending on its module augmentation. */
function readAgentPreset(values: unknown): string | undefined {
  if (typeof values !== 'object' || values === null || !('agentPreset' in values)) return undefined
  const preset: unknown = values.agentPreset
  return typeof preset === 'string' ? preset : undefined
}
