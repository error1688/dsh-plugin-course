/**
 * Right-Sidebar tab type definition for the Interactive Course Stage.
 * Follows the `ui-deliverables` `review-definition.ts` registration pattern,
 * with `keepMounted: true` so the sandboxed iframe and CodeMirror instance
 * survive tab switches cleanly.
 * @module @deepseek-ai/dsh-course/client/course-tab-definition
 */

import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { CoursePane } from '../types.ts'
import type { NS } from './locales.ts'

/** Tab kind discriminator opened via `ctx.sidebarRight.openTabIn(sessionId, COURSE_STAGE_KIND)`. */
export const COURSE_STAGE_KIND = 'course-stage'

/** Unique tab implementation identity and `sidebar.right.pane.tab` slot key. */
export const COURSE_STAGE_ID = '@deepseek-ai/dsh-course'

/** Canonical demo resource address recognized by the Course Stage tab type. */
export const COURSE_STAGE_DEMO_ADDRESS = 'dsh-resource://course-stage/demo'

/** Navigation parameters accepted when opening or revealing the `course-stage` tab. */
export interface CourseStageTabParams {
  /** Optional target course id (used when reviewing a historical course in a multi-course session). */
  readonly courseId?: string | undefined
  /** Optional delivered beat id to seek the live stage buffer to. */
  readonly beatId?: string | undefined
  /** Optional stage pane (`math`, `code`, or `sim`) to focus on arrival. */
  readonly pane?: CoursePane | undefined
  /** Optional universal stage module id to focus on arrival. */
  readonly moduleId?: string | undefined
  /** Optional highlighted chat excerpt used to seed a raise-hand prompt or idle topic. */
  readonly pendingSelectionExcerpt?: string | undefined
  /** True when the highlighted chat excerpt originates from a message predating the active course. */
  readonly selectionPredatesCourse?: boolean | undefined
}

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    /** Navigation parameters carried when jumping into the interactive course stage tab. */
    'course-stage': CourseStageTabParams
  }
}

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
