/**
 * Sandboxed Host LuaLaTeX + TikZ + PGFPlots compiler and toolchain probe.
 * Converts validated TikZ bodies to tight-cropped vector SVG and compiles
 * self-contained LaTeX handouts to PDF without invoking a shell.
 * @module @deepseek-ai/dsh-course/latex-compiler
 */
import type { CourseLatexStatus } from './types.ts';
import { type TikzAllowedLibrary } from './widget-protocol.ts';
/** Options for wrapping a TikZ body inside a standalone LuaLaTeX source file. */
export interface BuildStandaloneTikzTexOptions {
    readonly tikzCode: string;
    readonly libraries?: readonly string[] | undefined;
    readonly usePgfplots?: boolean | undefined;
    readonly borderPt?: number | undefined;
    readonly includeCtex?: boolean | undefined;
}
/** Result of sanitizing a compiled SVG document. */
export interface SanitizedSvgResult {
    readonly svg: string;
    readonly width?: number | undefined;
    readonly height?: number | undefined;
    readonly dataUrl: string;
}
/** Captured subprocess result from a {@link LatexCommandRunner}. */
export interface LatexCommandExecutionResult {
    readonly exitCode: number | null;
    readonly stdout: string;
    readonly stderr: string;
    readonly timedOut: boolean;
    readonly aborted: boolean;
    readonly errorCode?: string | undefined;
    readonly errorMessage?: string | undefined;
}
/** Invocation options passed to a {@link LatexCommandRunner}. */
export interface LatexCommandRunnerOptions {
    readonly cwd?: string | undefined;
    readonly env?: NodeJS.ProcessEnv | undefined;
    readonly timeoutMs: number;
    readonly maxBufferBytes: number;
    readonly signal?: AbortSignal | undefined;
}
/** Injectable non-shell command runner used by {@link CourseLatexCompiler}. */
export type LatexCommandRunner = (command: string, args: readonly string[], options: LatexCommandRunnerOptions) => Promise<LatexCommandExecutionResult>;
/** Configuration options for constructing a {@link CourseLatexCompiler}. */
export interface CourseLatexCompilerOptions {
    readonly enabled: boolean;
    readonly timeoutMs: number;
    readonly maxTikzBytes: number;
    readonly maxLatexOutputBytes: number;
    readonly runner?: LatexCommandRunner | undefined;
    readonly tempDirBase?: string | undefined;
}
/** Input payload for compiling one TikZ/PGFPlots diagram to SVG. */
export interface CompileTikzInput {
    readonly tikzCode: string;
    readonly libraries?: readonly string[] | undefined;
    readonly usePgfplots?: boolean | undefined;
    readonly borderPt?: number | undefined;
    readonly includeCtex?: boolean | undefined;
}
/** Output artifact returned by {@link CourseLatexCompiler.compileTikzToSvg}. */
export interface CompileTikzResult {
    readonly svg: string;
    readonly dataUrl: string;
    readonly width?: number | undefined;
    readonly height?: number | undefined;
    readonly texSource: string;
    readonly usedCtex: boolean;
    readonly usedPgfplots: boolean;
    readonly byteLength: number;
}
/** Options for {@link CourseLatexCompiler.compileLatexDocumentToPdf}. */
export interface CompileLatexPdfOptions {
    readonly signal?: AbortSignal | undefined;
    readonly requireCtex?: boolean | undefined;
}
/** Output artifact returned by {@link CourseLatexCompiler.compileLatexDocumentToPdf}. */
export interface CompileLatexPdfResult {
    readonly pdfBase64: string;
    readonly byteLength: number;
    readonly usedCtex: boolean;
    readonly warnings: readonly string[];
}
/**
 * Detect whether text contains CJK ideographs, kana, Hangul, or CJK punctuation.
 * @param text - input string to inspect.
 * @returns `true` when CJK typesetting support (such as `ctex`) is needed.
 */
export declare function containsCjkText(text: string): boolean;
/**
 * Validate a TikZ/PGFPlots snippet for size limits and disallowed TeX/LuaTeX escape primitives.
 * Comments starting with unescaped `%` are ignored during primitive scanning.
 * @param source - raw TikZ body or `tikzpicture` environment.
 * @param maxBytes - maximum allowed UTF-8 byte length.
 * @returns trimmed TikZ source when valid.
 * @throws {CourseError} with `COURSE_INVALID_INPUT` for empty/oversized input or `COURSE_LATEX_COMPILE_ERROR` for forbidden primitives.
 */
export declare function validateTikzSource(source: string, maxBytes: number): string;
/**
 * Validate and deduplicate requested TikZ libraries against {@link TIKZ_ALLOWED_LIBRARIES}.
 * @param libraries - optional list of requested TikZ library names.
 * @returns deduplicated allowlisted libraries preserving caller order.
 * @throws {CourseError} with `COURSE_INVALID_INPUT` when any library is empty or unsupported.
 */
export declare function normalizeTikzLibraries(libraries: readonly string[] | undefined): readonly TikzAllowedLibrary[];
/**
 * Wrap a TikZ/PGFPlots body inside a tight-cropped LuaLaTeX `article` document.
 * Uses `amsmath` before `txfonts` (without `amssymb`) and avoids `standalone.cls`
 * so compilation succeeds under LuaHBTeX without `luatex85.sty`.
 * @param options - TikZ body, libraries, PGFPlots toggle, border width, and `ctex` toggle.
 * @returns complete standalone `.tex` source targeting LuaLaTeX.
 */
export declare function buildStandaloneTikzTex(options: BuildStandaloneTikzTexOptions): string;
/**
 * Sanitize compiled SVG output by stripping comments, active elements, event handlers,
 * `javascript:` URLs, external `href`/`xlink:href` references, and SVG 1.2
 * `<pageSet>`/`<page>` wrappers (keeping the first non-empty page) while preserving
 * internal fragment refs (`#glyph-...`, `#clip-...`).
 * @param rawSvg - raw SVG string emitted by `pdftocairo` or `dvisvgm`.
 * @param maxBytes - maximum allowed UTF-8 byte length.
 * @returns sanitized SVG markup, parsed dimensions when present, and base64 data URL.
 * @throws {CourseError} with `COURSE_LATEX_COMPILE_ERROR` when oversized or missing `<svg>...</svg>`.
 */
export declare function sanitizeCompiledSvg(rawSvg: string, maxBytes: number): SanitizedSvgResult;
/**
 * Extract a concise, actionable LaTeX error summary with nearby source line context.
 * @param logOutput - stdout, stderr, or `.log` contents produced by `lualatex`.
 * @returns compact single-paragraph diagnostic truncated to a safe prompt budget.
 */
export declare function extractLatexErrorSummary(logOutput: string): string;
/**
 * Instance-scoped LuaLaTeX + TikZ/PGFPlots compiler with coalesced toolchain probing
 * and isolated temporary directory cleanup.
 */
export declare class CourseLatexCompiler {
    private readonly enabled;
    private readonly timeoutMs;
    private readonly maxTikzBytes;
    private readonly maxLatexOutputBytes;
    private readonly runner;
    private readonly tempDirBase;
    private cachedStatus;
    private inFlightProbe;
    /**
     * @param options - compiler enablement, timeout, size limits, and optional test runner.
     */
    constructor(options: CourseLatexCompilerOptions);
    /**
     * Probe local `lualatex`, TeX packages, and SVG converters, caching the result per instance.
     * @param signal - optional cancellation signal checked before starting or awaiting the probe.
     * @returns detected toolchain availability and missing components.
     */
    probe(signal?: AbortSignal): Promise<CourseLatexStatus>;
    private runProbe;
    private runLualatex;
    /**
     * Validate and compile a TikZ/PGFPlots diagram to a sanitized, tight-cropped vector SVG.
     * @param input - TikZ body, optional allowlisted libraries, PGFPlots flag, border width, and `ctex` option.
     * @param signal - optional abort signal forwarded to subprocess execution.
     * @returns sanitized SVG, data URL, dimensions, generated `.tex` source, and compilation metadata.
     */
    compileTikzToSvg(input: CompileTikzInput, signal?: AbortSignal): Promise<CompileTikzResult>;
    /**
     * Validate and compile a self-contained LaTeX document to a base64-encoded PDF handout.
     * Runs a second pass automatically when cross-references or tables of contents require it.
     * @param texSource - complete LaTeX document source.
     * @param options - optional abort signal and `ctex` requirement flag.
     * @returns base64 PDF payload, byte count, `ctex` usage flag, and extracted warnings.
     */
    compileLatexDocumentToPdf(texSource: string, options?: CompileLatexPdfOptions): Promise<CompileLatexPdfResult>;
}
