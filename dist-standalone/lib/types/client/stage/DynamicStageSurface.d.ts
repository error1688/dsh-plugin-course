/**
 * Universal multi-module stage surface rendering `StageSceneState` (`canvas`,
 * `lab`, `studio`, `source`, `widget`) across `focus`, `split-horizontal`,
 * `split-vertical`, and `gallery` layouts.
 * @module @deepseek-ai/dsh-course/client/stage/DynamicStageSurface
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { QaAnchor, StageLayout, StageSceneState } from '../../types.ts';
import type { NS } from '../locales.ts';
import type { CourseVoiceTranscriber } from './CourseVoiceButton.tsx';
import { type SimHostTheme } from './SimStage.tsx';
import { type CourseStageSurfaceCallbacks } from './stage-shared.ts';
/** Inputs of {@link DynamicStageSurface}. */
export interface DynamicStageSurfaceProps extends PropsLocale<typeof NS>, CourseStageSurfaceCallbacks {
    readonly scene: StageSceneState;
    readonly containerNarrow: boolean;
    readonly layoutOverride?: StageLayout | null | undefined;
    readonly activeModuleOverride?: string | null | undefined;
    readonly theme?: SimHostTheme | undefined;
    readonly onSelectModule: (moduleId: string) => void;
    readonly onAskAnchor: (anchor: QaAnchor, label: string) => void;
    readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined;
    readonly hostSttAvailable?: boolean | undefined;
    readonly isCompleted?: boolean | undefined;
}
/**
 * Resolve the effective dynamic stage layout shown to the learner, honoring an explicit
 * user override first and collapsing multi-pane layouts to `focus` on narrow containers.
 * @param sceneLayout - stage layout requested by the current lesson scene.
 * @param containerNarrow - whether the stage container is below the split breakpoint.
 * @param layoutOverride - explicit user selection from the layout switcher, if any.
 * @returns effective {@link StageLayout} rendered by {@link DynamicStageSurface}.
 */
export declare function resolveDynamicStageLayout(sceneLayout: StageLayout, containerNarrow: boolean, layoutOverride: StageLayout | null | undefined): StageLayout;
/**
 * Render the active dynamic stage scene composed by `stage_present`, `stage_patch`, and `stage_layout`.
 * @param props - scene state, responsive flags, theme, and interaction callbacks.
 * @returns dynamic stage layout surface.
 */
export declare function DynamicStageSurface({ scene, containerNarrow, layoutOverride, activeModuleOverride, theme, onSelectModule, onAskAnchor, onRunLabCode, onSubmitLabWork, onOpenDocument, onOpenWeb, onOpenTerminal, onWidgetAction, onTranscribeVoice, hostSttAvailable, isCompleted, t, }: DynamicStageSurfaceProps): ReactNode;
