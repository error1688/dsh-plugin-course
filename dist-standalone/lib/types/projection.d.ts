/**
 * Session projection for `@deepseek-ai/dsh-course`, folding committed
 * `plugin:course/state` records into the authoritative per-Session view.
 * @module @deepseek-ai/dsh-course/projection
 */
import { z } from 'zod';
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection';
import type { CourseRecordPayload, CourseState } from './types.ts';
/** Plugin record type written to the Session log after every committed transition. */
export declare const COURSE_STATE_RECORD: 'plugin:course/state';
/** Zod schema validating persisted and projected `CourseState` values. */
export declare const courseStateSchema: z.ZodType<CourseState>;
/** Zod schema validating one committed `plugin:course/state` record payload. */
export declare const courseRecordSchema: z.ZodType<CourseRecordPayload>;
type CourseProjection = ProjectionDefinition<'course', CourseState | null>;
/**
 * Create the `course` Session projection definition registered on `ctx.sessionProjections`.
 * A forked child session clears live QA/checkpoint locks at its inherited cut so Q&A branches
 * remain read-only snapshots of the parent stage without inheriting the parent's pause lock.
 * @returns complete projection definition with client wire view excluded from Session summaries.
 */
export declare function createCourseProjection(): CourseProjection & {
    wire: NonNullable<CourseProjection['wire']>;
};
export {};
