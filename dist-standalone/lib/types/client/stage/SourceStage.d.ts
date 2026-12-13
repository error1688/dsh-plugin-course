/**
 * Source-Grounded Stage panel: displays PDF/Office document pages, homework
 * images, or web references side-by-side with teaching modules, integrating
 * `ImageLightbox`, right-Sidebar Document Preview, and right-Sidebar Browser.
 * @module @deepseek-ai/dsh-course/client/stage/SourceStage
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { SourceStageModule } from '../../types.ts';
import type { NS } from '../locales.ts';
/** Inputs of {@link SourceStage}. */
export interface SourceStageProps extends PropsLocale<typeof NS> {
    readonly module: SourceStageModule;
    readonly onAskSource: (module: SourceStageModule) => void;
    readonly onOpenDocument?: ((uri: string, page?: number) => void) | undefined;
    readonly onOpenWeb?: ((url: string) => void) | undefined;
}
/**
 * Render a grounded {@link SourceStageModule} alongside active lesson boards.
 * @param props - source module state, ask callback, preview openers, and translator.
 * @returns Source Stage section element.
 */
export declare function SourceStage({ module, onAskSource, onOpenDocument, onOpenWeb, t, }: SourceStageProps): ReactNode;
