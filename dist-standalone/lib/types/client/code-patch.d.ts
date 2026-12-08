/**
 * Pure incremental patch engine for the CodeMirror 6 Code Stage.
 * Computes both the resulting `CodeFileState` and exact UTF-16 `ChangeSpec` ranges
 * so `EditorView.dispatch({ changes })` applies surgical incremental edits.
 * @module @deepseek-ai/dsh-course/client/code-patch
 */
import type { CodeApplyPatchPayload, CodeFileState } from '../types.ts';
/** Minimal CodeMirror 6 `ChangeSpec` unit (pre-transaction UTF-16 offsets). */
export interface CodeMirrorChangeSpec {
    readonly from: number;
    readonly to: number;
    readonly insert: string;
}
/** Machine-readable failure codes returned by {@link applyCodeStagePatch}. */
export type CodePatchErrorCode = 'REVISION_CONFLICT' | 'OUT_OF_RANGE' | 'OVERLAPPING_HUNKS' | 'INVALID_PATCH';
/** Result of applying one `code_apply_patch` payload to a Code Stage file buffer. */
export type CodeStagePatchOutcome = {
    readonly ok: true;
    readonly file: CodeFileState;
    /** Pre-transaction incremental changes applicable directly to CodeMirror 6. */
    readonly changes: readonly CodeMirrorChangeSpec[];
    /** 1-based line numbers affected by this patch. */
    readonly changedLines: readonly number[];
} | {
    readonly ok: false;
    readonly code: CodePatchErrorCode;
    readonly message: string;
};
/**
 * Split normalized LF text into lines (empty string yields an empty array).
 * @param content - UTF-8 source buffer.
 * @returns array of lines without trailing line breaks.
 */
export declare function splitBufferLines(content: string): string[];
/**
 * Apply a list of pre-transaction {@link CodeMirrorChangeSpec} edits to a plain
 * string in reverse offset order — matches CodeMirror 6's simultaneous change-set
 * semantics and lets headless tests verify incremental edit fidelity without a DOM.
 * @param source - pre-patch document string.
 * @param changes - non-overlapping changes referenced against `source` offsets.
 * @returns post-patch document string.
 */
export declare function applyCodeMirrorChangesToString(source: string, changes: readonly CodeMirrorChangeSpec[]): string;
/**
 * Apply one `code_apply_patch` payload (`replace` or `hunks`) to an optional
 * existing `CodeFileState`, returning the new immutable file state together with
 * exact CodeMirror 6 incremental `ChangeSpec` edits and 1-based changed line numbers.
 * @param existing - current file state, or `undefined` when creating a new buffer.
 * @param payload - patch payload from tool/mock script.
 * @returns discriminated success or structured failure.
 */
export declare function applyCodeStagePatch(existing: CodeFileState | undefined, payload: CodeApplyPatchPayload): CodeStagePatchOutcome;
