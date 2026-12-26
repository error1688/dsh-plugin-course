/**
 * Session projection for `@deepseek-ai/dsh-course`, folding committed
 * `plugin:course/state` records into the authoritative per-Session view.
 * @module @deepseek-ai/dsh-course/projection
 */
import { z } from 'zod';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection';
import type { CompactCourseState, CourseProjectionUnitState, CourseRecordPayload, CourseState } from './types.ts';
/** Plugin record type written to the Session log after every committed transition. */
export declare const COURSE_STATE_RECORD: "plugin:course/state";
/** Zod schema validating persisted and projected `CourseState` values. */
export declare const courseStateSchema: z.ZodType<CourseState>;
/** Zod schema validating one committed `plugin:course/state` record payload (v1 full or v2 deduplicated). */
export declare const courseRecordSchema: z.ZodType<CourseRecordPayload>;
/**
 * Deduplicate unchanged heavy fields (`sim.htmlBundle`, `code.files[*].content`,
 * `stage.modules[*]`, `math.steps`, `beats`, and `beatFrames`) against the prior committed
 * state before appending a `plugin:course/state` v2 record.
 * @param previous - previously committed course state, or `null` for the first record.
 * @param next - new post-transition course state.
 * @returns compact course state safe to re-hydrate in {@link createCourseProjection}.
 */
export declare function compactCourseStateForRecord(previous: CourseState | null, next: CourseState): CompactCourseState;
type CourseProjection = ProjectionDefinition<'course', CourseProjectionUnitState>;
/**
 * Create the `course` Session projection definition registered on `ctx.sessionProjections`.
 * Separates bounded internal idempotency recovery state (`handledCallIds`) from the
 * client wire view (`CourseState | null`). A forked child session clears live QA/checkpoint
 * locks at its inherited cut so Q&A branches remain read-only snapshots of the parent stage.
 * @returns complete projection definition with client wire view excluded from Session summaries.
 */
export declare function createCourseProjection(): CourseProjection & {
    wire: NonNullable<CourseProjection['wire']>;
};
/**
 * Re-fold a Session event log to recover the latest committed {@link CourseState}
 * belonging to a specific `courseId` (supporting multi-course sessions where a newer
 * course later replaced the active projection).
 * @param events - ordered Session events from `session.readEvents()`.
 * @param courseId - target course identifier to recover.
 * @returns last committed state for `courseId` (with live QA/checkpoint locks cleared), or `null` if absent.
 */
export declare function foldHistoricalCourseFromEvents(events: readonly SessionEvent[], courseId: string): CourseState | null;
export {};
