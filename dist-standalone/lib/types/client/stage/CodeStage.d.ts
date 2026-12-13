/**
 * Code Stage pane: IDE-style single-row file bar with FileTypeIcon tabs,
 * DSH shiki-themed lazy CodeMirror 6 editor, distinct teacher vs learner line
 * highlights, compact annotations, and an on-demand collapsible run-output drawer.
 * @module @deepseek-ai/dsh-course/client/stage/CodeStage
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { CodeFileState, CodeRunOutput, LabMode } from '../../types.ts';
import type { LatestCodePatchEffect } from '../beat-player.ts';
import type { NS } from '../locales.ts';
/** Inputs of {@link CodeStage}. */
export interface CodeStageProps extends PropsLocale<typeof NS> {
    readonly files: Readonly<Record<string, CodeFileState>>;
    readonly activeFilePath: string | null;
    readonly latestPatch: LatestCodePatchEffect | null;
    readonly onSelectFile: (filePath: string) => void;
    readonly onAskLine: (filePath: string, lineNumber: number, lineText: string) => void;
    /** Optional default interactive mode (`'observe' | 'editable' | 'fill-blank' | 'diff'`). */
    readonly defaultMode?: LabMode | undefined;
    /** Whether to show the one-click Run button when not overridden per file. */
    readonly runnable?: boolean | undefined;
    /** Optional Host sandbox code runner (`course.runLabCode`). Falls back to browser JS Worker when absent. */
    readonly onRunCode?: ((request: {
        readonly filePath: string;
        readonly language: string;
        readonly content: string;
    }) => Promise<CodeRunOutput>) | undefined;
    /** Optional callback submitting learner-edited buffer and run output to the tutor. */
    readonly onSubmitCode?: ((request: {
        readonly filePath: string;
        readonly language: string;
        readonly content: string;
        readonly runOutput?: CodeRunOutput | undefined;
    }) => void | Promise<void>) | undefined;
    /** Optional callback opening a workspace-bound local file in the right-Sidebar document preview. */
    readonly onOpenLocalFile?: ((localPath: string) => void) | undefined;
    /** Optional callback opening a right-Sidebar terminal alongside the lab. */
    readonly onOpenTerminal?: (() => void) | undefined;
}
/**
 * Render the Code Stage / Editable Lab with multi-language CodeMirror 6,
 * `observe | editable | fill-blank | diff` modes (`DiffBlock`), one-click Run
 * (Host sandbox or browser JS Worker), and Submit-to-tutor workflow.
 * @param props - file buffers, active file, latest incremental patch, lab callbacks, and translator.
 * @returns Code Stage / Lab panel element.
 */
export declare function CodeStage({ files, activeFilePath, latestPatch, onSelectFile, onAskLine, defaultMode, runnable, onRunCode, onSubmitCode, onOpenLocalFile, onOpenTerminal, t, }: CodeStageProps): ReactNode;
