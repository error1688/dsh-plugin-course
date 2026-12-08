/**
 * Code Stage pane built on CodeMirror 6: applies incremental `ChangeSpec` patches
 * to live code buffers, highlights target line ranges via `Decoration.line`,
 * supports click-a-line question callbacks, and displays sandbox run output echoes.
 * @module @deepseek-ai/dsh-course/client/stage/CodeStage
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { CodeFileState } from '../../types.ts';
import type { LatestCodePatchEffect } from '../beat-player.ts';
import type { NS } from '../locales.ts';
/** Inputs of {@link CodeStage}. */
export interface CodeStageProps extends PropsLocale<typeof NS> {
    readonly files: Readonly<Record<string, CodeFileState>>;
    readonly activeFilePath: string | null;
    readonly latestPatch: LatestCodePatchEffect | null;
    readonly onSelectFile: (filePath: string) => void;
    readonly onAskLine: (filePath: string, lineNumber: number, lineText: string) => void;
}
/**
 * Render the CodeMirror 6 Code Stage with incremental patch sync, line highlights,
 * click-to-ask line selection, and run output echo panel.
 * @param props - file buffers, active file, latest incremental patch, and callbacks.
 * @returns Code Stage panel element.
 */
export declare function CodeStage({ files, activeFilePath, latestPatch, onSelectFile, onAskLine, t, }: CodeStageProps): ReactNode;
