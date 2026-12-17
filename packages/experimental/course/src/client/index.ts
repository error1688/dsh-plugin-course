/**
 * Browser client entry for `@deepseek-ai/dsh-course`: mounts the `course` Remote,
 * registers the eight-language `course` dictionaries, decorates `/course`, and
 * wires the right-Sidebar interactive course studio and global Learning Hub.
 * Same-package tests reach internal helpers directly through `../src/client/...`.
 * @module @deepseek-ai/dsh-course/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-course/remote'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CourseLocaleKey } from './locales.ts'
import { inject, mountCourse } from './mount.ts'

export { inject }

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Interactive course studio and Learning Hub copy. */
    'course': CourseLocaleKey
  }
}

/**
 * Client plugin body: mount the generated `course` Remote and register the
 * dictionaries, `/course` command, right-Sidebar studio, embedded Q&A slot,
 * Learning Hub, plugin settings card, hot-enable projection refresh, and
 * wide-viewport auto-open observer.
 * @param ctx - client root Cordis context.
 * @returns disposer withdrawing the UI and then the Remote.
 */
export async function apply(ctx: ClientContext): Promise<() => Promise<void>> {
  return await mountCourse(ctx, remote)
}
