/**
 * Math Board pane: renders step-by-step KaTeX derivations as a clean academic
 * timeline with derivation-lineage hover linking, LaTeX copy action, and explicit
 * per-step question triggers (clicking a step selects it without accidentally
 * raising a hand).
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
 * Render the Math Board derivation timeline with KaTeX display math,
 * lineage hover highlighting, LaTeX copy, and explicit ask-step controls.
 * @param props - current math steps, active step highlight, and ask/select callbacks.
 * @returns Math Board panel element.
 */
export declare function MathBoard({ steps, highlightedStepId, onSelectStep, onAskStep, t, }: MathBoardProps): ReactNode;
