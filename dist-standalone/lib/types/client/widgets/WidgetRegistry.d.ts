/**
 * Lazy-loaded declarative Micro-Widget registry mapping `WidgetStageModule.widgetType`
 * onto on-demand dynamic `import()` chunks so main `lib/client.js` stays lean.
 * @module @deepseek-ai/dsh-course/client/widgets/WidgetRegistry
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { QaAnchor, WidgetStageModule } from '../../types.ts';
import type { WidgetActionEvent } from '../../widget-protocol.ts';
import type { NS } from '../locales.ts';
import type { CourseVoiceTranscriber } from '../stage/CourseVoiceButton.tsx';
/** Shared props accepted by every lazy-loaded Wave 1 Micro-Widget component. */
export interface CourseWidgetComponentProps extends PropsLocale<typeof NS> {
    readonly module: WidgetStageModule;
    readonly onAskAnchor: (anchor: QaAnchor, label: string) => void;
    readonly onWidgetAction?: ((event: WidgetActionEvent) => void | Promise<void>) | undefined;
    readonly onTranscribeVoice?: CourseVoiceTranscriber | undefined;
    readonly hostSttAvailable?: boolean | undefined;
    readonly isCompleted?: boolean | undefined;
}
/**
 * Render one `WidgetStageModule` by dispatching to its lazy-loaded Wave 1 widget chunk
 * or a forward-compatible fallback inspector for future/custom widget types.
 * @param props - widget module state, Q&A anchor callback, interactive action sink, and locale translator.
 * @returns rendered micro-widget surface.
 */
export declare function WidgetRegistry({ module, onAskAnchor, onWidgetAction, onTranscribeVoice, hostSttAvailable, isCompleted, t, }: CourseWidgetComponentProps): ReactNode;
