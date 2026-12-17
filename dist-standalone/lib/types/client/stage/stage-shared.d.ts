/**
 * Shared stage prop interfaces and formatting helpers used across
 * {@link CourseStage}, {@link DynamicStageSurface}, {@link AnnotatedCanvas}, and {@link SourceStage}.
 * @module @deepseek-ai/dsh-course/client/stage/stage-shared
 */
import type { MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { CodeRunOutput, SimStageState } from '../../types.ts';
import type { WidgetActionEvent } from '../../widget-protocol.ts';
import type { NS } from '../locales.ts';
/** Shared lab-execution, workspace-preview, and micro-widget callbacks across stage surfaces. */
export interface CourseStageSurfaceCallbacks {
    readonly onRunLabCode?: ((request: {
        readonly moduleId?: string | undefined;
        readonly filePath: string;
        readonly language: string;
        readonly content: string;
    }) => Promise<CodeRunOutput>) | undefined;
    readonly onSubmitLabWork?: ((request: {
        readonly moduleId?: string | undefined;
        readonly filePath: string;
        readonly language: string;
        readonly content: string;
        readonly runOutput?: CodeRunOutput | undefined;
    }) => void | Promise<void>) | undefined;
    readonly onOpenDocument?: ((uri: string, page?: number) => void) | undefined;
    readonly onOpenWeb?: ((url: string) => void) | undefined;
    readonly onOpenTerminal?: (() => void) | undefined;
    readonly onWidgetAction?: ((event: WidgetActionEvent) => void | Promise<void>) | undefined;
}
/**
 * Derive memoized markdown code-block and image-lightbox labels for stage document panels.
 * @param t - localized course translator.
 * @returns memoized `markdownLabels` and `lightboxLabels` objects.
 */
export declare function useStageMarkdownAndLightboxLabels(t: PropsLocale<typeof NS>['t']): {
    readonly markdownLabels: MarkdownLabels;
    readonly lightboxLabels: {
        readonly dialog: string;
        readonly close: string;
    };
};
/**
 * Format a compact Q&A excerpt combining a simulation scene title with its live readouts.
 * @param simState - simulation scene state.
 * @param readouts - live readout key/value map emitted by the sandbox.
 * @returns formatted excerpt string.
 */
export declare function formatSimAskExcerpt(simState: SimStageState, readouts: Readonly<Record<string, number | string>>): string;
