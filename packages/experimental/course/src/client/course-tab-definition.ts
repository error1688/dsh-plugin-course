/**
 * Right-Sidebar tab type definition for the Interactive Course Stage.
 * Follows the `ui-deliverables` `review-definition.ts` registration pattern,
 * with `keepMounted: true` so the sandboxed iframe and CodeMirror instance
 * survive tab switches cleanly.
 * @module @deepseek-ai/dsh-course/client/course-tab-definition
 */

import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { NS } from './locales.ts'

/** Tab kind discriminator opened via `ctx.sidebarRight.openTabIn(sessionId, COURSE_STAGE_KIND)`. */
export const COURSE_STAGE_KIND = 'course-stage'

/** Unique tab implementation identity and `sidebar.right.pane.tab` slot key. */
export const COURSE_STAGE_ID = '@deepseek-ai/dsh-course'

/** Canonical demo resource address recognized by the Course Stage tab type. */
export const COURSE_STAGE_DEMO_ADDRESS = 'dsh-resource://course-stage/demo'

/**
 * Create the static right-Sidebar tab definition for `@deepseek-ai/dsh-course`.
 * @param t - namespace-bound translator, called lazily so locale changes update titles automatically.
 * @returns tab definition passed to `ctx.sidebarRightTabs.register`.
 */
export function courseStageTabDefinition(t: TranslateNS<typeof NS>): SidebarRightTabDefinition {
  return {
    id: COURSE_STAGE_ID,
    kind: COURSE_STAGE_KIND,
    keepMounted: true,
    patterns: ['dsh-resource://course-stage/**'],
    priority: 'builtin',
    title: () => t('tab.title'),
    guide: [
      {
        id: 'course-stage-demo',
        order: 60,
        title: () => t('tab.guideTitle'),
        description: () => t('tab.guideDescription'),
      },
    ],
  }
}
