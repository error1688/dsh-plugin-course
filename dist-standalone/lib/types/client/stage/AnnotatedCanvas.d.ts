/**
 * General-purpose Annotated Canvas stage module: renders Markdown + KaTeX +
 * GFM prose alongside structured close-reading blocks (parallel original &
 * translation comparisons, callouts, quotes, lightbox media previews) and
 * clickable inline term annotation pop-cards anchored to raise-hand Q&A.
 * @module @deepseek-ai/dsh-course/client/stage/AnnotatedCanvas
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { AnnotatedBlock, AnnotatedTerm, CanvasStageModule } from '../../types.ts';
import type { NS } from '../locales.ts';
/** Inputs of {@link AnnotatedCanvas}. */
export interface AnnotatedCanvasProps extends PropsLocale<typeof NS> {
    readonly module: CanvasStageModule;
    readonly onAskBlock: (module: CanvasStageModule, block: AnnotatedBlock | null, term?: AnnotatedTerm) => void;
}
/**
 * Render an {@link AnnotatedCanvas} module with structured close-reading blocks,
 * bilingual comparisons, clickable term cards, and `ImageLightbox` previews.
 * @param props - canvas module state, raise-hand callback, and localized translator.
 * @returns Annotated Canvas section element.
 */
export declare function AnnotatedCanvas({ module, onAskBlock, t }: AnnotatedCanvasProps): ReactNode;
