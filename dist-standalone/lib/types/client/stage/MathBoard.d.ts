/**
 * Math Board pane: renders step-by-step KaTeX derivations via `@deepseek-ai/dsh-client-ui-primitives/client`
 * (`FenceMathBlock`), highlights the active derivation step, and invokes `onAskStep` when a learner clicks
 * a step to ask a question.
 * @module @deepseek-ai/dsh-course/client/stage/MathBoard
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { MathStep } from '../../types.ts';
import type { NS } from '../locales.ts';
/** Inputs of {@link MathBoard}. */
export interface MathBoardProps extends PropsLocale<typeof NS> {
    readonly steps: readonly MathStep[];
    readonly highlightedStepId: string | null;
    readonly onSelectStep?: (stepId: string) => void;
    readonly onAskStep: (step: MathStep) => void;
}
/**
 * Render the Math Board derivation list with KaTeX typesetting and click-to-ask triggers.
 * @param props - current math steps, active step highlight, and ask/select callbacks.
 * @returns Math Board panel element.
 */
export declare function MathBoard({ steps, highlightedStepId, onSelectStep, onAskStep, t, }: MathBoardProps): ReactNode;
