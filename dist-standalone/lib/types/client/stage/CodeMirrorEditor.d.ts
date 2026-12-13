/**
 * Lazy-loaded CodeMirror 6 editor surface for {@link CodeStage}.
 * Isolated behind a dynamic `import()` boundary so `@codemirror/*` and `@lezer/*`
 * split into on-demand `client.<chunk>.js` chunks and syntax colors ride DSH's
 * `--shiki-token-*` CSS variables across light and dark palettes automatically.
 * @module @deepseek-ai/dsh-course/client/stage/CodeMirrorEditor
 */
import type { ReactNode } from 'react';
import type { CodeFileState } from '../../types.ts';
import type { LatestCodePatchEffect } from '../beat-player.ts';
/** Inputs of {@link CodeMirrorEditor}. */
export interface CodeMirrorEditorProps {
    readonly activeFile: CodeFileState;
    readonly latestPatch: LatestCodePatchEffect | null;
    readonly selectedLineNumber?: number | null | undefined;
    readonly editable?: boolean | undefined;
    readonly value?: string | undefined;
    readonly onChange?: ((nextContent: string) => void) | undefined;
    readonly onSelectLine: (selection: {
        readonly line: number;
        readonly text: string;
    }) => void;
}
/**
 * Render a mounted read-only CodeMirror 6 editor with incremental patch sync,
 * teacher line highlights, learner line selection, DSH shiki-token syntax coloring,
 * and cached lazy language grammar loading.
 * @param props - active file state, latest incremental patch, selected line, and callback.
 * @returns CodeMirror host container element.
 */
export default function CodeMirrorEditor({ activeFile, latestPatch, selectedLineNumber, editable, value, onChange, onSelectLine, }: CodeMirrorEditorProps): ReactNode;
