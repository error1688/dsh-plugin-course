/**
 * Registration of the course lifecycle and teaching tools on `ctx.tools`.
 * All parameter and output schemas adhere strictly to `dsh-tools`'s enforced JSON Schema subset.
 * @module @deepseek-ai/dsh-course/tools
 */
import type { Context } from '@deepseek-ai/cordis';
import type { CourseService } from './index.ts';
/** Lifecycle tool names gating `IDLE -> PLANNING -> TEACHING -> COMPLETED` transitions. */
export declare const COURSE_LIFECYCLE_TOOL_NAMES: readonly ["course_start_planning", "course_commit_outline", "course_complete"];
/** Teaching-stage tool names unlocked exclusively during `TEACHING`. */
export declare const COURSE_TEACHING_TOOL_NAMES: readonly ["math_append_step", "code_apply_patch", "stage_mount_sim", "stage_present", "stage_patch", "stage_layout", "speak_beat", "checkpoint_prompt"];
/** Cross-session personal learning memory tool names. */
export declare const COURSE_MEMORY_TOOL_NAMES: readonly ["learner_memory", "course_review_due"];
/** All tool names registered by `@deepseek-ai/dsh-course`. */
export declare const COURSE_TOOL_NAMES: readonly ["course_start_planning", "course_commit_outline", "course_complete", "math_append_step", "code_apply_patch", "stage_mount_sim", "stage_present", "stage_patch", "stage_layout", "speak_beat", "checkpoint_prompt", "learner_memory", "course_review_due"];
/**
 * Register all course lifecycle and teaching tools on `ctx.tools` within one composite Cordis effect.
 * Disposing the returned function or unloading the fiber removes every tool atomically.
 * @param ctx - owning plugin context.
 * @param service - authoritative {@link CourseService} instance.
 * @returns disposer that unregisters all course tools.
 */
export declare function registerCourseTools(ctx: Context, service: CourseService): () => void;
