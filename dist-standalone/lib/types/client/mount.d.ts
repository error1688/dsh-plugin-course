/**
 * Client-side lifecycle wiring for `@deepseek-ai/dsh-course`:
 * mounts the generated `course` Typert Remote, registers locale dictionaries,
 * the `/course` slash command, the `course-stage` right-Sidebar tab type/body/title,
 * the embedded Q&A Conversation child slot, refreshes projections on already-retained
 * Sessions after hot-enable, and auto-opens the `course-stage` tab the first time the
 * active Session enters `PLANNING` or `TEACHING`.
 * @module @deepseek-ai/dsh-course/client/mount
 */
import type { Context } from '@deepseek-ai/cordis';
import { type ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol';
import type { CoursePhase, CourseTtsStatus } from '../types.ts';
/** Client services required by `@deepseek-ai/dsh-course`; the UI also waits for `remote.course`. */
export declare const inject: string[];
/**
 * Whether a course phase triggers automatic opening of the right-Sidebar `course-stage` tab
 * on first entry during a course run.
 * @param phase - observed course phase for the on-screen Session.
 * @returns true for `PLANNING` and `TEACHING`.
 */
export declare function isCourseAutoOpenPhase(phase: CoursePhase | undefined): boolean;
/**
 * Observe the currently mounted Session's `'course'` projection and automatically
 * open the right-Sidebar `course-stage` tab the first time that Session enters
 * `PLANNING` or `TEACHING`. Returning to `IDLE` resets the latch so a subsequent
 * course in the same Session auto-opens again.
 * @param ctx - Client Cordis context carrying `sessions` and `sidebarRight`.
 * @returns cleanup function detaching all observers.
 */
export declare function observeCourseAutoOpen(ctx: Context): () => void;
/**
 * Mirror Host `course.followTtsStatus` into a shared observable snapshot store
 * (mirrors `packages/experimental/client-ui-read-aloud/src/client/status.ts`).
 * Falls back cleanly to `{ state: 'unavailable' }` if the stream ends or is absent.
 * @param ctx - Client Cordis context owning `remote.course`.
 * @returns observable status store and disposer cancelling the stream.
 */
export declare function observeCourseTtsStatus(ctx: Context): {
    readonly state: ObservableSnapshot<CourseTtsStatus>;
    readonly dispose: () => void;
};
/**
 * Mount the generated `course` Remote, then register the locale dictionaries,
 * `/course` command, right-Sidebar tab type/body/title, embedded Q&A Conversation
 * slot, hot-enable projection refreshes, and `PLANNING`/`TEACHING` auto-open watcher.
 * Follows `mountSidechat`: withdraws the UI before unmounting the Remote, and
 * rolls back the Remote if UI registration fails.
 * @param ctx - Client root Cordis context.
 * @param contribution - generated `course` Remote definitions from `@deepseek-ai/dsh-course/remote`.
 * @returns disposer that tears down the UI and then unmounts the Remote.
 */
export declare function mountCourse(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>>;
