/**
 * Explicit deterministic state machine for `CourseService`.
 * @module @deepseek-ai/dsh-course/state-machine
 */
import type { CourseConfig, CourseEvent, CoursePhase, CourseState, CourseTransitionResult } from './types.ts';
/** Default configuration ceilings for course payloads when no override is configured. */
export declare const DEFAULT_COURSE_CONFIG: CourseConfig;
/**
 * Authoritative transition table mapping `(currentPhase, eventType)` to allowed target phase(s).
 * Any pair absent from this table is an illegal transition and fails loud with `COURSE_INVALID_TRANSITION`.
 */
export declare const COURSE_TRANSITIONS: Readonly<Record<CoursePhase, Readonly<Partial<Record<CourseEvent['type'], readonly CoursePhase[]>>>>>;
/**
 * Check whether an event type is admitted from the given course phase.
 * @param phase - current course phase.
 * @param eventType - incoming state-machine event discriminant.
 * @returns whether `(phase, eventType)` appears in {@link COURSE_TRANSITIONS}.
 */
export declare function canTransition(phase: CoursePhase, eventType: CourseEvent['type']): boolean;
/**
 * Construct the initial empty `IDLE` course state.
 * @param lastSummary - optional summary preserved after a completed course.
 * @returns fresh immutable `CourseState` in `IDLE`.
 */
export declare function createInitialCourseState(lastSummary?: string | null): CourseState;
/**
 * Execute one deterministic transition on the course state machine.
 * Enforces {@link COURSE_TRANSITIONS} and every domain guard before returning the next state.
 * @param state - current immutable course state.
 * @param event - triggering event.
 * @param config - configured size and script limits.
 * @returns next immutable state and transition metadata.
 * @throws {CourseError} on illegal transitions or guard violations.
 */
export declare function transitionCourseState(state: CourseState, event: CourseEvent, config?: CourseConfig): CourseTransitionResult;
