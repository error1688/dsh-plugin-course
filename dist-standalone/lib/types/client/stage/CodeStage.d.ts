/**
 * Code Stage pane: IDE-style single-row file bar with FileTypeIcon tabs,
 * DSH shiki-themed lazy CodeMirror 6 editor, distinct teacher vs learner line
 * highlights, compact annotations, and an on-demand collapsible run-output drawer.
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
 * Render the Code Stage with an integrated file bar, lazy-loaded CodeMirror 6
 * incremental patch sync, annotations, and collapsible run-output drawer.
 * @param props - file buffers, active file, latest incremental patch, and callbacks.
 * @returns Code Stage panel element.
 */
export declare function CodeStage({ files, activeFilePath, latestPatch, onSelectFile, onAskLine, t, }: CodeStageProps): ReactNode;
