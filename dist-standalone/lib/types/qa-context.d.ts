/**
 * Pure Q&A circled-anchor context serializer shared by Host (`qa-fork.ts`) and
 * Client (`QaOverlay.tsx`), plus deterministic Mock answer streaming chunks.
 * Zero Node/DOM/Cordis dependencies.
 * @module @deepseek-ai/dsh-course/qa-context
 */
import type { CodeFileState, CoursePane, MathStep, QaAnchor, SimParamValue, SimStageState, StageModule } from './types.ts';
/** Stage snapshot inputs consumed by {@link serializeQaAnchorContext}. */
export interface QaContextStageSnapshot {
    readonly mathSteps: readonly MathStep[];
    readonly highlightedMathStepId: string | null;
    readonly codeFiles: Readonly<Record<string, CodeFileState>>;
    readonly activeCodeFile: string | null;
    readonly sim: SimStageState | null;
    readonly simParams: Readonly<Record<string, SimParamValue>>;
    readonly stageModules?: Readonly<Record<string, StageModule>> | undefined;
    readonly beatId: string | null;
    readonly spokenScript?: string | undefined;
}
/** Structured serialized Q&A anchor used for both forked child prompts and UI display. */
export interface SerializedQaContext {
    readonly pane: CoursePane;
    readonly title: string;
    readonly summary: string;
    readonly defaultQuestion: string;
    /** Structured context block injected into the forked Q&A child session's first user message. */
    readonly promptBlock: string;
}
/**
 * Serialize one circled stage anchor (`math` step, `code` line range, or `sim` parameter snapshot)
 * into a self-contained prompt block and UI summary.
 * @param stage - current three-in-one stage snapshot at the moment the learner raised a hand.
 * @param anchor - circled stage anchor.
 * @param customQuestion - optional explicit learner question.
 * @returns structured {@link SerializedQaContext}.
 */
export declare function serializeQaAnchorContext(stage: QaContextStageSnapshot, anchor: QaAnchor, customQuestion?: string): SerializedQaContext;
/**
 * Build deterministic Mock Q&A streaming answer chunks for standalone harness /
 * offline demo testing without calling an external LLM API.
 * @param context - serialized circled context.
 * @param question - learner's question text.
 * @returns ordered text chunks streamed into the QA overlay.
 */
export declare function buildMockQaAnswerChunks(context: SerializedQaContext, question: string): readonly string[];
