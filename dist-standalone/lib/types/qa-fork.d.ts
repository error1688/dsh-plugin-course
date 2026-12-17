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
import type { Context } from '@deepseek-ai/cordis';
import type { AgentHandle } from '@deepseek-ai/dsh-agent';
import { SessionSeq } from '@deepseek-ai/dsh-session';
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session';
import type { SerializedQaContext } from './qa-context.ts';
import type { CourseState, QaAnchor, SimParamValue } from './types.ts';
/** Inputs for {@link forkCourseQaSession}. */
export interface ForkCourseQaOptions {
    /** Optional explicit child SessionId; generated automatically when omitted. */
    readonly qaSessionId?: SessionId | undefined;
    readonly state: CourseState;
    readonly anchor: QaAnchor;
    readonly question?: string | undefined;
    readonly simParamsSnapshot?: Readonly<Record<string, SimParamValue>> | undefined;
    readonly signal?: AbortSignal | undefined;
}
/** Result returned by {@link forkCourseQaSession}. */
export interface ForkCourseQaResult {
    readonly qaSessionId: SessionId;
    readonly handle: AgentHandle;
    readonly boundary: SessionSeq;
    readonly serialized: SerializedQaContext;
}
/**
 * Resolve the latest contiguous event `SessionSeq` boundary safe to fork from
 * (bounded by `persistedEventCount` when storage persistence tracks a watermark).
 * @param events - source session events with contiguous seqs starting at 0.
 * @param persistedEventCount - optional persisted event watermark.
 * @returns inclusive fork boundary seq, or `undefined` if no events exist.
 */
export declare function selectCourseForkBoundary(events: readonly SessionEvent[], persistedEventCount?: number): SessionSeq | undefined;
/**
 * Construct a forked Q&A seed event list over `[0..boundary]` using the
 * repository's canonical `buildForkSeed` (adds `session/end-seed { inherited: true }`
 * and closes any open turn/step cleanly with `kind: 'forked'`).
 * @param events - source main-course events.
 * @param boundary - inclusive event seq boundary.
 * @returns detached fork seed event array.
 */
export declare function buildCourseQaForkSeed(events: readonly SessionEvent[], boundary: SessionSeq): SessionEvent[];
/**
 * Serialize a Host `CourseState` and circled `QaAnchor` into the structured
 * context block injected as the forked Q&A child session's first user question.
 * @param state - main-course state at the raise-hand instant.
 * @param anchor - circled stage anchor.
 * @param question - optional explicit learner question.
 * @param simParamsSnapshot - optional live client slider parameter snapshot.
 * @returns structured {@link SerializedQaContext}.
 */
export declare function serializeHostQaContext(state: CourseState, anchor: QaAnchor, question?: string, simParamsSnapshot?: Readonly<Record<string, SimParamValue>>): SerializedQaContext;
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
export declare function forkCourseQaSession(ctx: Context, mainSession: Session, options: ForkCourseQaOptions): Promise<ForkCourseQaResult>;
