/**
 * Lazy-loaded CodeMirror 6 editor surface for {@link CodeStage}.
 * Isolated behind a dynamic `import()` boundary so `@codemirror/*` and `@lezer/*`
 * split into on-demand `client.<chunk>.js` chunks and language grammars load only
 * for the language actually displayed.
 * @module @deepseek-ai/dsh-course/client/stage/CodeMirrorEditor
 */
import type { ReactNode } from 'react';
import type { CodeFileState } from '../../types.ts';
import type { LatestCodePatchEffect } from '../beat-player.ts';
/** Inputs of {@link CodeMirrorEditor}. */
export interface CodeMirrorEditorProps {
    readonly activeFile: CodeFileState;
    readonly latestPatch: LatestCodePatchEffect | null;
    readonly onSelectLine: (selection: {
        readonly line: number;
        readonly text: string;
    }) => void;
}
/**
 * Render a mounted read-only CodeMirror 6 editor with incremental patch sync,
 * line highlight decorations, click-to-select line reporting, and cached lazy
 * language grammar loading.
 * @param props - active file state, latest incremental patch, and line-select callback.
 * @returns CodeMirror host container element.
 */
export default function CodeMirrorEditor({ activeFile, latestPatch, onSelectLine, }: CodeMirrorEditorProps): ReactNode;
