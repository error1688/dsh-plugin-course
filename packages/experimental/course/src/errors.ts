/**
 * Structured error definitions for `@deepseek-ai/dsh-course`.
 * @module @deepseek-ai/dsh-course/errors
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'

/** Stable machine-readable error codes raised by the course state machine and tools. */
export type CourseErrorCode =
  | 'COURSE_INVALID_TRANSITION'
  | 'COURSE_TOOL_FORBIDDEN_IN_STATE'
  | 'COURSE_FORK_FAILED'
  | 'COURSE_INVALID_SPOKEN_SCRIPT'
  | 'COURSE_PATCH_CONFLICT'
  | 'COURSE_SIM_LIMIT_EXCEEDED'
  | 'COURSE_INVALID_INPUT'

/** Typed failure owned by `@deepseek-ai/dsh-course`. */
export class CourseError extends HarnessError {
  override readonly code: CourseErrorCode

  /**
   * @param message - actionable description of the violated invariant.
   * @param code - stable course error code.
   * @param options - optional causal error chain.
   */
  constructor(message: string, code: CourseErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'CourseError'
    this.code = code
  }
}
