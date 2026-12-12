import { Service } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";
import { HarnessError, createUserMessage } from "@deepseek-ai/dsh-llm";
import { appendPluginRecord, pluginRecordOf } from "@deepseek-ai/dsh-session-store";
import { z as z$1 } from "zod";
import { SessionId, SessionSeq, buildForkSeed } from "@deepseek-ai/dsh-session";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { brandString } from "@deepseek-ai/dsh-brand";
import { installModelSelection } from "@deepseek-ai/dsh-agent";
import { SpeechSynthesisError } from "@deepseek-ai/dsh-text-to-speech";
import { Remote, RemoteError, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { ToolContextUnavailableError, defineTool } from "@deepseek-ai/dsh-tools";
//#region lib/types/projection.js
/**
* Session projection for `@deepseek-ai/dsh-course`, folding committed
* `plugin:course/state` records into the authoritative per-Session view.
* @module @deepseek-ai/dsh-course/projection
*/
/** Plugin record type written to the Session log after every committed transition. */
const COURSE_STATE_RECORD = "plugin:course/state";
const sessionIdSchema = z$1.string().min(1).transform((value) => SessionId(value));
const coursePhaseSchema = z$1.enum([
	"IDLE",
	"PLANNING",
	"TEACHING",
	"PAUSED_QA",
	"CHECKPOINT"
]);
const coursePaneSchema = z$1.enum([
	"math",
	"code",
	"sim"
]);
const simParamValueSchema$1 = z$1.union([
	z$1.number(),
	z$1.boolean(),
	z$1.string()
]);
const verifiedArtifactSchema = z$1.object({
	kind: coursePaneSchema,
	label: z$1.string(),
	summary: z$1.string().optional()
}).strict();
const courseOutlineSchema = z$1.object({
	courseId: z$1.string(),
	title: z$1.string(),
	topic: z$1.string(),
	targetLevel: z$1.string().optional(),
	beatsCount: z$1.number().int().positive(),
	verifiedArtifacts: z$1.array(verifiedArtifactSchema)
}).strict();
const mathStepSchema = z$1.object({
	stepId: z$1.string(),
	beatId: z$1.string(),
	latex: z$1.string(),
	label: z$1.string().optional(),
	displayMode: z$1.boolean(),
	derivedFrom: z$1.array(z$1.string())
}).strict();
const mathBoardStateSchema = z$1.object({
	steps: z$1.array(mathStepSchema),
	highlightedStepId: z$1.string().nullable()
}).strict();
const codeRunOutputSchema = z$1.object({
	command: z$1.string().optional(),
	stdout: z$1.string(),
	stderr: z$1.string(),
	exit_code: z$1.number().int()
}).strict();
const codeFileStateSchema = z$1.object({
	filePath: z$1.string(),
	language: z$1.string(),
	content: z$1.string(),
	revision: z$1.number().int().nonnegative(),
	highlightLines: z$1.array(z$1.number().int().positive()),
	lastAnnotations: z$1.array(z$1.object({
		line: z$1.number().int().positive(),
		text: z$1.string()
	}).strict()),
	runOutput: codeRunOutputSchema.nullable()
}).strict();
const codeStageStateSchema = z$1.object({
	activeFilePath: z$1.string().nullable(),
	files: z$1.record(z$1.string(), codeFileStateSchema)
}).strict();
const simControlSchema = z$1.discriminatedUnion("kind", [
	z$1.object({
		kind: z$1.literal("slider"),
		name: z$1.string(),
		label: z$1.string(),
		unit: z$1.string().optional(),
		min: z$1.number(),
		max: z$1.number(),
		step: z$1.number(),
		default_value: z$1.number()
	}).strict(),
	z$1.object({
		kind: z$1.literal("toggle"),
		name: z$1.string(),
		label: z$1.string(),
		default_value: z$1.boolean()
	}).strict(),
	z$1.object({
		kind: z$1.literal("select"),
		name: z$1.string(),
		label: z$1.string(),
		options: z$1.array(z$1.string()),
		default_value: z$1.string()
	}).strict()
]);
const simStageStateSchema = z$1.object({
	simId: z$1.string(),
	beatId: z$1.string(),
	title: z$1.string(),
	renderer: z$1.enum(["canvas", "svg"]),
	htmlBundle: z$1.string(),
	controls: z$1.array(simControlSchema),
	params: z$1.record(z$1.string(), simParamValueSchema$1),
	autoPlay: z$1.boolean(),
	aspectRatio: z$1.enum([
		"16:9",
		"4:3",
		"1:1"
	]),
	mountRevision: z$1.number().int().positive()
}).strict();
const beatSyncTargetSchema = z$1.object({
	pane: coursePaneSchema,
	mathStepId: z$1.string().optional(),
	codeLines: z$1.array(z$1.number().int().positive()).optional(),
	simId: z$1.string().optional()
}).strict();
const beatEntrySchema = z$1.object({
	beatId: z$1.string(),
	beatSeq: z$1.number().int().positive(),
	spokenScript: z$1.string(),
	syncTarget: beatSyncTargetSchema.optional(),
	speechRate: z$1.number(),
	pauseAfterMs: z$1.number().int().nonnegative(),
	prefetchHint: z$1.string().optional()
}).strict();
const courseBeatFrameSchema = z$1.object({
	beatSeq: z$1.number().int().positive(),
	beatId: z$1.string(),
	spokenScript: z$1.string(),
	speechRate: z$1.number(),
	pauseAfterMs: z$1.number().int().nonnegative(),
	activePane: coursePaneSchema,
	mathStepIds: z$1.array(z$1.string()),
	highlightedMathStepId: z$1.string().nullable(),
	codeActiveFilePath: z$1.string().nullable(),
	codeFileRevisions: z$1.record(z$1.string(), z$1.number().int().nonnegative()),
	codeHighlightLines: z$1.array(z$1.number().int().positive()),
	simId: z$1.string().nullable(),
	simMountRevision: z$1.number().int().positive().nullable(),
	simParams: z$1.record(z$1.string(), simParamValueSchema$1),
	syncTarget: beatSyncTargetSchema.optional()
}).strict();
const checkpointOptionSchema = z$1.object({
	id: z$1.string(),
	label: z$1.string()
}).strict();
const checkpointAnchorSchema = z$1.object({
	pane: coursePaneSchema,
	refId: z$1.string().optional()
}).strict();
const activeCheckpointSchema = z$1.object({
	checkpointId: z$1.string(),
	beatId: z$1.string(),
	kind: z$1.enum([
		"single_choice",
		"short_answer",
		"predict_sim"
	]),
	question: z$1.string(),
	spokenPrompt: z$1.string().optional(),
	options: z$1.array(checkpointOptionSchema).optional(),
	anchor: checkpointAnchorSchema.optional(),
	allowSkip: z$1.boolean()
}).strict();
const settledCheckpointSchema = z$1.object({
	checkpointId: z$1.string(),
	beatId: z$1.string(),
	status: z$1.enum(["submitted", "skipped"]),
	answer: z$1.string().optional(),
	elapsedMs: z$1.number().nonnegative().optional(),
	skipReason: z$1.string().optional()
}).strict();
const qaAnchorSchema = z$1.object({
	pane: coursePaneSchema,
	refId: z$1.string().optional(),
	excerpt: z$1.string().optional(),
	lines: z$1.array(z$1.number().int().positive()).optional()
}).strict();
const resumeCursorSchema = z$1.object({
	returnState: z$1.enum(["TEACHING", "CHECKPOINT"]),
	beatId: z$1.string().nullable(),
	activePane: coursePaneSchema,
	mathStepId: z$1.string().nullable(),
	codeFilePath: z$1.string().nullable(),
	codeRevision: z$1.number().int().nonnegative().nullable(),
	simParams: z$1.record(z$1.string(), simParamValueSchema$1),
	audioOffsetMs: z$1.number().nonnegative()
}).strict();
const qaAnswerStatusSchema = z$1.enum([
	"idle",
	"streaming",
	"completed",
	"error"
]);
const activeQaStateSchema = z$1.object({
	qaSessionId: sessionIdSchema,
	anchor: qaAnchorSchema,
	question: z$1.string().optional(),
	serializedContext: z$1.string().optional(),
	answerStatus: qaAnswerStatusSchema.default("idle"),
	answerText: z$1.string().optional(),
	resumeCursor: resumeCursorSchema
}).strict();
const courseStateBaseFields = {
	phase: coursePhaseSchema,
	planningTopic: z$1.string().nullable(),
	planningGoal: z$1.string().nullable(),
	planningTargetLevel: z$1.string().nullable(),
	planningBeatsCount: z$1.number().int().positive().nullable().optional(),
	outline: courseOutlineSchema.nullable(),
	activePane: coursePaneSchema,
	math: mathBoardStateSchema,
	beats: z$1.array(beatEntrySchema),
	beatFrames: z$1.array(courseBeatFrameSchema).default([]),
	activeCheckpoint: activeCheckpointSchema.nullable(),
	settledCheckpoints: z$1.array(settledCheckpointSchema),
	activeQa: activeQaStateSchema.nullable(),
	lastSummary: z$1.string().nullable(),
	unspokenVisualCount: z$1.number().int().nonnegative().optional()
};
/** Zod schema validating persisted and projected `CourseState` values. */
const courseStateSchema = z$1.object({
	...courseStateBaseFields,
	code: codeStageStateSchema,
	sim: simStageStateSchema.nullable()
}).strict();
const courseEventTypeSchema = z$1.enum([
	"START_PLANNING",
	"COMMIT_OUTLINE",
	"STAGE_MUTATION",
	"SPEAK_BEAT",
	"ENTER_CHECKPOINT",
	"SUBMIT_CHECKPOINT",
	"SKIP_CHECKPOINT",
	"RAISE_HAND",
	"UPDATE_QA_STATUS",
	"RESUME_FROM_QA",
	"COMPLETE_COURSE",
	"ABORT_COURSE"
]);
const compactCodeFileStateSchema = z$1.object({
	filePath: z$1.string(),
	language: z$1.string(),
	content: z$1.string().nullable(),
	revision: z$1.number().int().nonnegative(),
	highlightLines: z$1.array(z$1.number().int().positive()),
	lastAnnotations: z$1.array(z$1.object({
		line: z$1.number().int().positive(),
		text: z$1.string()
	}).strict()),
	runOutput: codeRunOutputSchema.nullable()
}).strict();
const compactCodeStageStateSchema = z$1.object({
	activeFilePath: z$1.string().nullable(),
	files: z$1.record(z$1.string(), compactCodeFileStateSchema)
}).strict();
const compactSimStageStateSchema = z$1.object({
	simId: z$1.string(),
	beatId: z$1.string(),
	title: z$1.string(),
	renderer: z$1.enum(["canvas", "svg"]),
	htmlBundle: z$1.string().nullable(),
	controls: z$1.array(simControlSchema),
	params: z$1.record(z$1.string(), simParamValueSchema$1),
	autoPlay: z$1.boolean(),
	aspectRatio: z$1.enum([
		"16:9",
		"4:3",
		"1:1"
	]),
	mountRevision: z$1.number().int().positive()
}).strict();
const compactCourseStateSchema = z$1.object({
	...courseStateBaseFields,
	code: compactCodeStageStateSchema,
	sim: compactSimStageStateSchema.nullable()
}).strict();
/** Zod schema validating one committed `plugin:course/state` record payload (v1 full or v2 deduplicated). */
const courseRecordSchema = z$1.discriminatedUnion("version", [z$1.object({
	version: z$1.literal(1),
	eventType: courseEventTypeSchema,
	state: courseStateSchema
}).strict(), z$1.object({
	version: z$1.literal(2),
	eventType: courseEventTypeSchema,
	state: compactCourseStateSchema
}).strict()]);
/**
* Deduplicate unchanged heavy fields (`sim.htmlBundle` and unchanged `code.files[*].content`)
* against the prior committed state before appending a `plugin:course/state` v2 record.
* @param previous - previously committed course state, or `null` for the first record.
* @param next - new post-transition course state.
* @returns compact course state safe to re-hydrate in {@link createCourseProjection}.
*/
function compactCourseStateForRecord(previous, next) {
	const compactFiles = {};
	for (const [path, file] of Object.entries(next.code.files)) {
		const prevFile = previous?.code.files[path];
		compactFiles[path] = prevFile !== void 0 && prevFile.revision === file.revision && prevFile.content === file.content ? {
			...file,
			content: null
		} : file;
	}
	let compactSim = null;
	if (next.sim !== null) {
		const prevSim = previous?.sim ?? null;
		compactSim = prevSim !== null && prevSim.simId === next.sim.simId && prevSim.mountRevision === next.sim.mountRevision && prevSim.htmlBundle === next.sim.htmlBundle ? {
			...next.sim,
			htmlBundle: null
		} : next.sim;
	}
	return {
		...next,
		code: {
			activeFilePath: next.code.activeFilePath,
			files: compactFiles
		},
		sim: compactSim
	};
}
function hydrateCompactCourseState(previous, compact) {
	const files = {};
	for (const [path, file] of Object.entries(compact.code.files)) {
		if (file.content !== null) {
			files[path] = {
				...file,
				content: file.content
			};
			continue;
		}
		const prevFile = previous?.code.files[path];
		if (prevFile === void 0 || prevFile.revision !== file.revision) return null;
		files[path] = {
			...file,
			content: prevFile.content
		};
	}
	let sim = null;
	if (compact.sim !== null) if (compact.sim.htmlBundle !== null) sim = {
		...compact.sim,
		htmlBundle: compact.sim.htmlBundle
	};
	else {
		const prevSim = previous?.sim ?? null;
		if (prevSim === null || prevSim.simId !== compact.sim.simId || prevSim.mountRevision !== compact.sim.mountRevision) return null;
		sim = {
			...compact.sim,
			htmlBundle: prevSim.htmlBundle
		};
	}
	return {
		...compact,
		code: {
			activeFilePath: compact.code.activeFilePath,
			files
		},
		sim
	};
}
/**
* Create the `course` Session projection definition registered on `ctx.sessionProjections`.
* A forked child session clears live QA/checkpoint locks at its inherited cut so Q&A branches
* remain read-only snapshots of the parent stage without inheriting the parent's pause lock.
* @returns complete projection definition with client wire view excluded from Session summaries.
*/
function createCourseProjection() {
	return {
		key: "course",
		stateVersion: 1,
		stateSchema: courseStateSchema.nullable(),
		wire: {
			viewSchema: courseStateSchema.nullable(),
			view: (state) => state,
			summary: false
		},
		init: (_header) => null,
		apply: (state, event) => {
			if (event.type === "session/end-seed" && event.data.inherited === true) {
				if (state === null) return null;
				return {
					...state,
					phase: "IDLE",
					activeCheckpoint: null,
					activeQa: null
				};
			}
			const record = pluginRecordOf(event);
			if (record?.type !== "plugin:course/state") return state;
			const parsed = courseRecordSchema.safeParse(record.data);
			if (!parsed.success) return state;
			if (parsed.data.version === 1) return parsed.data.state;
			return hydrateCompactCourseState(state, parsed.data.state) ?? state;
		}
	};
}
//#endregion
//#region lib/types/assert-never.js
/**
* Local exhaustiveness guard for closed discriminated unions without pulling in
* the full `@deepseek-ai/dsh-util-values` package into the client bundle.
* @module @deepseek-ai/dsh-course/assert-never
*/
/**
* Throw at runtime if an exhaustively narrowed discriminated union receives an unexpected value.
* @param value - statically unreachable discriminant value.
* @param label - optional union name included in the error message.
* @returns never returns; always throws.
*/
function assertNever(value, label) {
	if (label !== void 0 && label.length > 0) throw new Error(`Unexpected ${label}: ${String(value)}`);
	throw new Error(`Unexpected value: ${String(value)}`);
}
//#endregion
//#region lib/types/errors.js
/**
* Structured error definitions for `@deepseek-ai/dsh-course`.
* @module @deepseek-ai/dsh-course/errors
*/
/** Typed failure owned by `@deepseek-ai/dsh-course`. */
var CourseError = class extends HarnessError {
	code;
	/**
	* @param message - actionable description of the violated invariant.
	* @param code - stable course error code.
	* @param options - optional causal error chain.
	*/
	constructor(message, code, options) {
		super(message, code, options);
		this.name = "CourseError";
		this.code = code;
	}
};
//#endregion
//#region lib/types/validators.js
/**
* Pure runtime validators for spoken scripts, code patches, and simulation controls.
* @module @deepseek-ai/dsh-course/validators
*/
/** Patterns forbidden in pure spoken audio tracks (LaTeX commands, Markdown code, HTML tags). */
const FORBIDDEN_SPOKEN_PATTERNS$1 = [
	{
		pattern: /\$/,
		label: "LaTeX \"$\" delimiter"
	},
	{
		pattern: /\\[a-zA-Z]+/,
		label: "LaTeX backslash command"
	},
	{
		pattern: /```/,
		label: "Markdown fenced code block"
	},
	{
		pattern: /`[^`]*`/,
		label: "Markdown inline code"
	},
	{
		pattern: /\*\*|__/,
		label: "Markdown emphasis markers"
	},
	{
		pattern: /<\/?[a-zA-Z][^>]*>/,
		label: "HTML/XML tag"
	}
];
const UTF8_ENCODER = new TextEncoder();
/**
* Compute exact UTF-8 byte length of a string.
* @param value - text to measure.
* @returns UTF-8 byte count.
*/
function utf8ByteLength(value) {
	return UTF8_ENCODER.encode(value).byteLength;
}
/**
* Validate a non-empty trimmed string within an optional UTF-8 byte ceiling.
* @param value - candidate string.
* @param field - field name for diagnostics.
* @param maxBytes - optional UTF-8 byte ceiling.
* @param overflowCode - optional error code when `maxBytes` is exceeded.
* @returns trimmed string when valid.
*/
function requireNonEmptyString(value, field, maxBytes, overflowCode = "COURSE_INVALID_INPUT") {
	const trimmed = value.trim();
	if (trimmed.length === 0) throw new CourseError(`${field} must be a non-empty string`, "COURSE_INVALID_INPUT");
	if (maxBytes !== void 0 && utf8ByteLength(value) > maxBytes) throw new CourseError(`${field} exceeds maximum size of ${maxBytes} bytes`, overflowCode);
	return trimmed;
}
/**
* Enforce strict separation between visual LaTeX/code and pure spoken Chinese narration.
* @param script - candidate spoken script.
* @param maxChars - configured character ceiling.
* @param field - field name for diagnostics.
* @returns trimmed spoken script.
*/
function validateSpokenScript(script, maxChars, field = "spoken_script") {
	const trimmed = script.trim();
	if (trimmed.length === 0) throw new CourseError(`${field} must be a non-empty spoken narration`, "COURSE_INVALID_SPOKEN_SCRIPT");
	if (trimmed.length > maxChars) throw new CourseError(`${field} length ${trimmed.length} exceeds limit of ${maxChars} characters`, "COURSE_INVALID_SPOKEN_SCRIPT");
	for (const { pattern, label } of FORBIDDEN_SPOKEN_PATTERNS$1) if (pattern.test(trimmed)) throw new CourseError(`${field} must contain pure spoken narration without ${label}`, "COURSE_INVALID_SPOKEN_SCRIPT");
	return trimmed;
}
/** Soft advisory ceiling (chars) for a single `speak_beat.spoken_script`. */
const SPOKEN_SCRIPT_ADVISORY_MAX_CHARS = 250;
/** Soft advisory ceiling (bytes) for `stage_mount_sim.html_bundle`. */
const SIM_BUNDLE_ADVISORY_MAX_BYTES = 4096;
/** Consecutive visual stage mutations without `speak_beat` before emitting a pacing reminder. */
const CONSECUTIVE_VISUAL_ADVISORY_THRESHOLD = 2;
const CJK_CHARACTER_PATTERN = /[\u4e00-\u9fff]/;
const BARE_VARIABLE_OR_GREEK_PATTERN = /(?<!\w)([a-z]|omega|alpha|beta|gamma|delta|theta|lambda|sigma|phi|psi|pi|tau|rho|mu|nu|epsilon|eta|zeta)(?!\w)/gi;
const CJK_LABEL_PREFIX_PATTERN = /(?:选项|选择|方案|条件|问题|模型|工具|阶段|步骤|部分|版本|类型|模式|级别|编号|第|图|表|类)\s*$/;
const CJK_NOUN_SUFFIX_PATTERN = /^\s*(?:语言|站|端|盘|区|项|类|级|型|组|版|段|套|卷|题)/;
/**
* Collect non-blocking quality advisories for an already-valid `speak_beat.spoken_script`.
* Flags overly long beats (> {@link SPOKEN_SCRIPT_ADVISORY_MAX_CHARS} chars) and bare ASCII
* variable/Greek tokens embedded inside CJK narration (while ignoring ordinary CJK+letter
* phrases such as "选项 A", "C 语言", "B 站", or "第 N 项") so the model self-corrects on later beats.
* @param spokenScript - trimmed, hard-validated spoken script.
* @returns zero or more actionable advisory strings (never throws).
*/
function collectSpokenScriptAdvisories(spokenScript) {
	const advisories = [];
	if (spokenScript.length > 250) advisories.push(`spoken_script is ${spokenScript.length} chars (> 250); aim for 60-150 chars per beat for crisp audio pacing.`);
	if (CJK_CHARACTER_PATTERN.test(spokenScript)) {
		const seen = /* @__PURE__ */ new Set();
		for (const match of spokenScript.matchAll(BARE_VARIABLE_OR_GREEK_PATTERN)) {
			const token = match[1];
			if (token === void 0) continue;
			if (token.length === 1 && token >= "A" && token <= "Z") {
				const idx = match.index;
				const before = spokenScript.slice(Math.max(0, idx - 4), idx);
				const after = spokenScript.slice(idx + 1, idx + 4);
				if (CJK_LABEL_PREFIX_PATTERN.test(before) || CJK_NOUN_SUFFIX_PATTERN.test(after)) continue;
			}
			seen.add(token);
		}
		if (seen.size > 0) {
			const samples = [...seen].slice(0, 6).join(", ");
			advisories.push(`spoken_script contains bare ASCII variable/Greek token(s) (${samples}); pronounce variables and Greek letters naturally for clear TTS.`);
		}
	}
	return advisories;
}
/**
* Collect non-blocking size advisories when `stage_mount_sim.html_bundle` exceeds 4 KB.
* @param bundleBytes - UTF-8 byte length of the mounted `html_bundle`.
* @returns zero or one advisory string (never throws).
*/
function collectSimBundleAdvisories(bundleBytes) {
	if (bundleBytes <= 4096) return [];
	return [`html_bundle is ${bundleBytes} bytes (> ${SIM_BUNDLE_ADVISORY_MAX_BYTES} bytes); keep interactive simulations compact (<= 4 KB) to avoid output truncation.`];
}
/**
* Collect a non-blocking pacing reminder when consecutive visual stage actions occur without `speak_beat`.
* @param consecutiveVisualCount - number of visual mutations since the last `speak_beat`.
* @returns zero or one advisory string (never throws).
*/
function collectConsecutiveVisualAdvisories(consecutiveVisualCount) {
	if (consecutiveVisualCount < 2) return [];
	return [`${consecutiveVisualCount} consecutive visual stage actions without speak_beat; alternate 1 visual action + 1 speak_beat instead of batching silent visual updates.`];
}
/**
* Split a code buffer into lines, treating an empty string as zero lines.
* @param content - raw code buffer.
* @returns ordered array of lines without line terminators.
*/
function splitCodeLines(content) {
	if (content.length === 0) return [];
	return content.split("\n");
}
/**
* Apply ordered, non-overlapping 1-based line hunks to an existing code buffer.
* @param currentContent - current code text before patching.
* @param hunks - non-empty list of 1-based line-range edits.
* @returns updated content, line count, affected 1-based lines, and anchored annotations.
*/
function applyCodeHunks(currentContent, hunks) {
	if (hunks.length === 0) throw new CourseError("hunks must be a non-empty array when mode is \"hunks\"", "COURSE_INVALID_INPUT");
	const sourceLines = splitCodeLines(currentContent);
	const sorted = [...hunks].sort((left, right) => left.start_line - right.start_line);
	let previousEndExclusive = 1;
	for (let index = 0; index < sorted.length; index++) {
		const hunk = sorted[index];
		if (hunk === void 0) continue;
		if (!Number.isInteger(hunk.start_line) || hunk.start_line < 1) throw new CourseError(`hunks[${index}].start_line must be an integer >= 1`, "COURSE_PATCH_CONFLICT");
		if (!Number.isInteger(hunk.delete_count) || hunk.delete_count < 0) throw new CourseError(`hunks[${index}].delete_count must be an integer >= 0`, "COURSE_PATCH_CONFLICT");
		if (hunk.start_line > sourceLines.length + 1) throw new CourseError(`hunks[${index}].start_line (${hunk.start_line}) exceeds file length + 1 (${sourceLines.length + 1})`, "COURSE_PATCH_CONFLICT");
		const endExclusive = hunk.start_line + hunk.delete_count;
		if (endExclusive - 1 > sourceLines.length) throw new CourseError(`hunks[${index}] deletes past end of file (start_line=${hunk.start_line}, delete_count=${hunk.delete_count}, line_count=${sourceLines.length})`, "COURSE_PATCH_CONFLICT");
		if (index > 0 && sorted[index - 1]?.start_line === hunk.start_line) throw new CourseError(`hunks[${index}] duplicates start_line ${hunk.start_line}`, "COURSE_PATCH_CONFLICT");
		if (hunk.start_line < previousEndExclusive) throw new CourseError(`hunks[${index}] overlaps a previous hunk at line ${hunk.start_line}`, "COURSE_PATCH_CONFLICT");
		previousEndExclusive = endExclusive;
	}
	const nextLines = [];
	const changedLines = [];
	const annotations = [];
	let sourceCursor = 1;
	for (const hunk of sorted) {
		while (sourceCursor < hunk.start_line) {
			const preserved = sourceLines[sourceCursor - 1];
			if (preserved !== void 0) nextLines.push(preserved);
			sourceCursor += 1;
		}
		const targetStartLine = nextLines.length + 1;
		for (const inserted of hunk.insert_lines) {
			nextLines.push(inserted);
			changedLines.push(nextLines.length);
		}
		if (hunk.insert_lines.length === 0 && hunk.delete_count > 0) changedLines.push(Math.min(targetStartLine, Math.max(1, nextLines.length)));
		if (hunk.annotation !== void 0 && hunk.annotation.trim().length > 0) annotations.push({
			line: targetStartLine,
			text: hunk.annotation.trim()
		});
		sourceCursor += hunk.delete_count;
	}
	while (sourceCursor <= sourceLines.length) {
		const trailing = sourceLines[sourceCursor - 1];
		if (trailing !== void 0) nextLines.push(trailing);
		sourceCursor += 1;
	}
	return {
		content: nextLines.join("\n"),
		lineCount: nextLines.length,
		changedLines: [...new Set(changedLines)].sort((left, right) => left - right),
		annotations
	};
}
/**
* Validate simulation parameter controls and build initial parameter defaults.
* @param controls - declared controls from `stage_mount_sim`.
* @returns unique control names and validated initial parameter values.
*/
function validateSimControls(controls) {
	const seen = /* @__PURE__ */ new Set();
	const controlNames = [];
	const initialParams = {};
	for (let index = 0; index < controls.length; index++) {
		const control = controls[index];
		if (control === void 0) continue;
		const name = requireNonEmptyString(control.name, `controls[${index}].name`);
		requireNonEmptyString(control.label, `controls[${index}].label`);
		if (seen.has(name)) throw new CourseError(`duplicate simulation control name "${name}"`, "COURSE_INVALID_INPUT");
		seen.add(name);
		controlNames.push(name);
		switch (control.kind) {
			case "slider":
				if (!Number.isFinite(control.min) || !Number.isFinite(control.max) || !Number.isFinite(control.step) || !Number.isFinite(control.default_value)) throw new CourseError(`slider control "${name}" numeric fields must be finite`, "COURSE_INVALID_INPUT");
				if (control.min >= control.max) throw new CourseError(`slider control "${name}" requires min < max`, "COURSE_INVALID_INPUT");
				if (control.step <= 0) throw new CourseError(`slider control "${name}" requires step > 0`, "COURSE_INVALID_INPUT");
				if (control.default_value < control.min || control.default_value > control.max) throw new CourseError(`slider control "${name}" default_value (${control.default_value}) must fall within [${control.min}, ${control.max}]`, "COURSE_INVALID_INPUT");
				initialParams[name] = control.default_value;
				break;
			case "toggle":
				initialParams[name] = control.default_value;
				break;
			case "select":
				if (control.options.length === 0) throw new CourseError(`select control "${name}" must provide at least one option`, "COURSE_INVALID_INPUT");
				if (!control.options.includes(control.default_value)) throw new CourseError(`select control "${name}" default_value "${control.default_value}" must appear in options`, "COURSE_INVALID_INPUT");
				initialParams[name] = control.default_value;
				break;
			/* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all SimControl variants */
			default: assertNever(control, "SimControl");
		}
	}
	return {
		controlNames,
		initialParams
	};
}
//#endregion
//#region lib/types/state-machine.js
/**
* Explicit deterministic state machine for `CourseService`.
* @module @deepseek-ai/dsh-course/state-machine
*/
/** Default configuration ceilings for course payloads when no override is configured. */
const DEFAULT_COURSE_CONFIG = {
	maxLatexBytes: 8 * 1024,
	maxCodeBytes: 256 * 1024,
	maxSimBundleBytes: 256 * 1024,
	maxSpokenScriptChars: 600
};
/**
* Authoritative transition table mapping `(currentPhase, eventType)` to allowed target phase(s).
* Any pair absent from this table is an illegal transition and fails loud with `COURSE_INVALID_TRANSITION`.
*/
const COURSE_TRANSITIONS = {
	IDLE: { START_PLANNING: ["PLANNING"] },
	PLANNING: {
		COMMIT_OUTLINE: ["TEACHING"],
		ABORT_COURSE: ["IDLE"]
	},
	TEACHING: {
		STAGE_MUTATION: ["TEACHING"],
		SPEAK_BEAT: ["TEACHING"],
		ENTER_CHECKPOINT: ["CHECKPOINT"],
		RAISE_HAND: ["PAUSED_QA"],
		COMPLETE_COURSE: ["IDLE"],
		ABORT_COURSE: ["IDLE"]
	},
	CHECKPOINT: {
		SUBMIT_CHECKPOINT: ["TEACHING"],
		SKIP_CHECKPOINT: ["TEACHING"],
		RAISE_HAND: ["PAUSED_QA"],
		ABORT_COURSE: ["IDLE"]
	},
	PAUSED_QA: {
		UPDATE_QA_STATUS: ["PAUSED_QA"],
		RESUME_FROM_QA: ["TEACHING", "CHECKPOINT"],
		ABORT_COURSE: ["IDLE"]
	}
};
/**
* Check whether an event type is admitted from the given course phase.
* @param phase - current course phase.
* @param eventType - incoming state-machine event discriminant.
* @returns whether `(phase, eventType)` appears in {@link COURSE_TRANSITIONS}.
*/
function canTransition(phase, eventType) {
	const targets = COURSE_TRANSITIONS[phase][eventType];
	return targets !== void 0 && targets.length > 0;
}
/**
* Construct the initial empty `IDLE` course state.
* @param lastSummary - optional summary preserved after a completed course.
* @returns fresh immutable `CourseState` in `IDLE`.
*/
function createInitialCourseState(lastSummary = null) {
	return {
		phase: "IDLE",
		planningTopic: null,
		planningGoal: null,
		planningTargetLevel: null,
		planningBeatsCount: null,
		outline: null,
		activePane: "math",
		math: {
			steps: [],
			highlightedStepId: null
		},
		code: {
			activeFilePath: null,
			files: {}
		},
		sim: null,
		beats: [],
		beatFrames: [],
		activeCheckpoint: null,
		settledCheckpoints: [],
		activeQa: null,
		lastSummary
	};
}
/** Throw a diagnostic `COURSE_INVALID_TRANSITION` error listing allowed events for the current phase. */
function rejectTransition(phase, eventType) {
	throw new CourseError(`illegal course transition: event "${eventType}" is not allowed in phase "${phase}" (allowed: ${Object.keys(COURSE_TRANSITIONS[phase]).join(", ") || "(none)"})`, "COURSE_INVALID_TRANSITION");
}
/** Normalize finite numbers so negative zero never enters durable JSON logs. */
function normalizeZero(value) {
	return value === 0 ? 0 : value;
}
/** Validate 1-based positive integer line arrays (optional upper bound). */
function normalizePositiveLines(lines, field, maxLine) {
	if (lines === void 0) return [];
	const normalized = [];
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index];
		if (line === void 0 || !Number.isInteger(line) || line < 1) throw new CourseError(`${field}[${index}] must be an integer >= 1`, "COURSE_INVALID_INPUT");
		if (maxLine !== void 0 && line > maxLine) throw new CourseError(`${field}[${index}] (${line}) exceeds file line count (${maxLine})`, "COURSE_INVALID_INPUT");
		normalized.push(line);
	}
	return [...new Set(normalized)].sort((left, right) => left - right);
}
/** Apply one visual stage mutation inside `TEACHING`. */
function applyStageMutation(state, event, config) {
	switch (event.tool) {
		case "math_append_step": {
			const payload = event.payload;
			const beatId = requireNonEmptyString(payload.beatId, "beat_id");
			const stepId = requireNonEmptyString(payload.stepId, "step_id");
			const latex = requireNonEmptyString(payload.latex, "latex", config.maxLatexBytes);
			const baseSteps = payload.clearBoard === true ? [] : state.math.steps;
			if (baseSteps.some((step) => step.stepId === stepId)) throw new CourseError(`math step "${stepId}" already exists on the current Math Board`, "COURSE_INVALID_INPUT");
			const existingIds = new Set(baseSteps.map((step) => step.stepId));
			const derivedFrom = [];
			for (const ref of payload.derivedFrom ?? []) {
				const normalizedRef = requireNonEmptyString(ref, "derived_from[]");
				if (!existingIds.has(normalizedRef)) throw new CourseError(`derived_from references unknown math step "${normalizedRef}"`, "COURSE_INVALID_INPUT");
				derivedFrom.push(normalizedRef);
			}
			const step = {
				stepId,
				beatId,
				latex,
				...payload.label === void 0 ? {} : { label: payload.label.trim() },
				displayMode: payload.displayMode ?? true,
				derivedFrom
			};
			const nextSteps = [...baseSteps, step];
			const highlightedStepId = payload.highlight ?? true ? stepId : payload.clearBoard === true ? null : state.math.highlightedStepId;
			return { state: {
				...state,
				activePane: "math",
				math: {
					steps: nextSteps,
					highlightedStepId
				}
			} };
		}
		case "code_apply_patch": {
			const payload = event.payload;
			requireNonEmptyString(payload.beatId, "beat_id");
			const filePath = requireNonEmptyString(payload.filePath, "file_path");
			const language = requireNonEmptyString(payload.language, "language");
			const existing = state.code.files[filePath];
			const currentRevision = existing?.revision ?? 0;
			if (payload.baseRevision !== void 0 && payload.baseRevision !== currentRevision) throw new CourseError(`code patch revision conflict on "${filePath}": expected base_revision ${currentRevision}, got ${payload.baseRevision}`, "COURSE_PATCH_CONFLICT");
			let nextContent;
			let changedLines;
			let lastAnnotations;
			if (payload.mode === "replace") {
				if (payload.fullContent === void 0) throw new CourseError("full_content is required when mode is \"replace\"", "COURSE_INVALID_INPUT");
				nextContent = payload.fullContent;
				changedLines = splitCodeLines(nextContent).map((_, index) => index + 1);
				lastAnnotations = [];
			} else {
				if (payload.hunks === void 0) throw new CourseError("hunks is required when mode is \"hunks\"", "COURSE_INVALID_INPUT");
				const applied = applyCodeHunks(existing?.content ?? "", payload.hunks);
				nextContent = applied.content;
				changedLines = applied.changedLines;
				lastAnnotations = applied.annotations;
			}
			if (utf8ByteLength(nextContent) > config.maxCodeBytes) throw new CourseError(`code buffer "${filePath}" exceeds maximum size of ${config.maxCodeBytes} bytes`, "COURSE_INVALID_INPUT");
			const lineCount = splitCodeLines(nextContent).length;
			const highlightLines = normalizePositiveLines(payload.highlightLines, "highlight_lines", lineCount);
			const nextFile = {
				filePath,
				language,
				content: nextContent,
				revision: currentRevision + 1,
				highlightLines,
				lastAnnotations,
				runOutput: payload.runOutput ?? existing?.runOutput ?? null
			};
			return {
				state: {
					...state,
					activePane: "code",
					code: {
						activeFilePath: filePath,
						files: {
							...state.code.files,
							[filePath]: nextFile
						}
					}
				},
				changedLines
			};
		}
		case "stage_mount_sim": {
			const payload = event.payload;
			const beatId = requireNonEmptyString(payload.beatId, "beat_id");
			const simId = requireNonEmptyString(payload.simId, "sim_id");
			const title = requireNonEmptyString(payload.title, "title");
			requireNonEmptyString(payload.htmlBundle, "html_bundle", config.maxSimBundleBytes, "COURSE_SIM_LIMIT_EXCEEDED");
			const bundleBytes = utf8ByteLength(payload.htmlBundle);
			const { initialParams } = validateSimControls(payload.controls);
			const nextSim = {
				simId,
				beatId,
				title,
				renderer: payload.renderer,
				htmlBundle: payload.htmlBundle,
				controls: payload.controls,
				params: initialParams,
				autoPlay: payload.autoPlay ?? true,
				aspectRatio: payload.aspectRatio ?? "16:9",
				mountRevision: (state.sim?.mountRevision ?? 0) + 1
			};
			return {
				state: {
					...state,
					activePane: "sim",
					sim: nextSim
				},
				bundleBytes
			};
		}
		/* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all StageMutationEvent tools */
		default: return assertNever(event, "StageMutationEvent");
	}
}
/**
* Execute one deterministic transition on the course state machine.
* Enforces {@link COURSE_TRANSITIONS} and every domain guard before returning the next state.
* @param state - current immutable course state.
* @param event - triggering event.
* @param config - configured size and script limits.
* @returns next immutable state and transition metadata.
* @throws {CourseError} on illegal transitions or guard violations.
*/
function transitionCourseState(state, event, config = DEFAULT_COURSE_CONFIG) {
	if (!canTransition(state.phase, event.type)) rejectTransition(state.phase, event.type);
	const previousPhase = state.phase;
	switch (event.type) {
		case "START_PLANNING": {
			const topic = requireNonEmptyString(event.topic, "topic");
			if (event.plannedBeatsCount !== void 0 && (!Number.isInteger(event.plannedBeatsCount) || event.plannedBeatsCount < 1)) throw new CourseError("planned_beats_count must be an integer >= 1", "COURSE_INVALID_INPUT");
			const next = {
				...createInitialCourseState(state.lastSummary),
				phase: "PLANNING",
				planningTopic: topic,
				planningGoal: event.outlineGoal?.trim() || null,
				planningTargetLevel: event.targetLevel?.trim() || null,
				planningBeatsCount: event.plannedBeatsCount ?? null
			};
			return {
				state: next,
				previousPhase,
				nextPhase: next.phase,
				eventType: event.type
			};
		}
		case "COMMIT_OUTLINE": {
			const courseId = requireNonEmptyString(event.courseId, "courseId");
			const title = requireNonEmptyString(event.title, "title");
			if (!Number.isInteger(event.beatsCount) || event.beatsCount < 1) throw new CourseError("beatsCount must be an integer >= 1", "COURSE_INVALID_INPUT");
			const next = {
				...createInitialCourseState(state.lastSummary),
				phase: "TEACHING",
				outline: {
					courseId,
					title,
					topic: state.planningTopic ?? title,
					...state.planningTargetLevel === null ? {} : { targetLevel: state.planningTargetLevel },
					beatsCount: event.beatsCount,
					verifiedArtifacts: event.verifiedArtifacts ?? []
				}
			};
			return {
				state: next,
				previousPhase,
				nextPhase: next.phase,
				eventType: event.type
			};
		}
		case "STAGE_MUTATION": {
			const applied = applyStageMutation(state, event, config);
			const nextState = {
				...applied.state,
				unspokenVisualCount: (state.unspokenVisualCount ?? 0) + 1
			};
			return {
				state: nextState,
				previousPhase,
				nextPhase: nextState.phase,
				eventType: event.type,
				...applied.changedLines === void 0 ? {} : { changedLines: applied.changedLines },
				...applied.bundleBytes === void 0 ? {} : { bundleBytes: applied.bundleBytes }
			};
		}
		case "SPEAK_BEAT": {
			const beatId = requireNonEmptyString(event.beatId, "beat_id");
			const spokenScript = validateSpokenScript(event.spokenScript, config.maxSpokenScriptChars);
			const speechRate = event.speechRate ?? 1;
			if (!Number.isFinite(speechRate) || speechRate < .7 || speechRate > 1.5) throw new CourseError("speech_rate must be a finite number in [0.7, 1.5]", "COURSE_INVALID_INPUT");
			const pauseAfterMs = normalizeZero(event.pauseAfterMs ?? 300);
			if (!Number.isInteger(pauseAfterMs) || pauseAfterMs < 0 || pauseAfterMs > 3e3) throw new CourseError("pause_after_ms must be an integer in [0, 3000]", "COURSE_INVALID_INPUT");
			const normalizedSyncTarget = event.syncTarget === void 0 ? void 0 : {
				pane: event.syncTarget.pane,
				...event.syncTarget.mathStepId === void 0 ? {} : { mathStepId: event.syncTarget.mathStepId },
				...event.syncTarget.codeLines === void 0 ? {} : { codeLines: normalizePositiveLines(event.syncTarget.codeLines, "sync_target.code_lines") },
				...event.syncTarget.simId === void 0 ? {} : { simId: event.syncTarget.simId }
			};
			const nextBeat = {
				beatId,
				beatSeq: state.beats.length + 1,
				spokenScript,
				...normalizedSyncTarget === void 0 ? {} : { syncTarget: normalizedSyncTarget },
				speechRate: normalizeZero(speechRate),
				pauseAfterMs,
				...event.prefetchHint === void 0 ? {} : { prefetchHint: event.prefetchHint }
			};
			const activePane = event.syncTarget?.pane ?? state.activePane;
			const codeFileRevisions = {};
			for (const [path, file] of Object.entries(state.code.files)) codeFileRevisions[path] = file.revision;
			const activeCodeFile = state.code.activeFilePath === null ? void 0 : state.code.files[state.code.activeFilePath];
			const nextFrame = {
				beatSeq: nextBeat.beatSeq,
				beatId: nextBeat.beatId,
				spokenScript: nextBeat.spokenScript,
				speechRate: nextBeat.speechRate,
				pauseAfterMs: nextBeat.pauseAfterMs,
				activePane,
				mathStepIds: state.math.steps.map((step) => step.stepId),
				highlightedMathStepId: normalizedSyncTarget?.mathStepId ?? state.math.highlightedStepId,
				codeActiveFilePath: state.code.activeFilePath,
				codeFileRevisions,
				codeHighlightLines: normalizedSyncTarget?.codeLines ?? activeCodeFile?.highlightLines ?? [],
				simId: state.sim?.simId ?? null,
				simMountRevision: state.sim?.mountRevision ?? null,
				simParams: state.sim === null ? {} : { ...state.sim.params },
				...normalizedSyncTarget === void 0 ? {} : { syncTarget: normalizedSyncTarget }
			};
			const next = {
				...state,
				activePane,
				beats: [...state.beats, nextBeat],
				beatFrames: [...state.beatFrames, nextFrame],
				unspokenVisualCount: 0
			};
			return {
				state: next,
				previousPhase,
				nextPhase: next.phase,
				eventType: event.type
			};
		}
		case "ENTER_CHECKPOINT": {
			if (state.activeCheckpoint !== null) throw new CourseError(`cannot open checkpoint "${event.checkpointId}" while checkpoint "${state.activeCheckpoint.checkpointId}" is still active`, "COURSE_INVALID_TRANSITION");
			const checkpointId = requireNonEmptyString(event.checkpointId, "checkpoint_id");
			const beatId = requireNonEmptyString(event.beatId, "beat_id");
			const question = requireNonEmptyString(event.question, "question");
			const spokenPrompt = event.spokenPrompt === void 0 ? void 0 : validateSpokenScript(event.spokenPrompt, config.maxSpokenScriptChars, "spoken_prompt");
			let validatedOptions;
			if (event.kind === "single_choice") {
				if (event.options === void 0 || event.options.length < 2) throw new CourseError("single_choice checkpoint requires at least 2 options", "COURSE_INVALID_INPUT");
				const seenOptionIds = /* @__PURE__ */ new Set();
				validatedOptions = event.options.map((option, index) => {
					const id = requireNonEmptyString(option.id, `options[${index}].id`);
					const label = requireNonEmptyString(option.label, `options[${index}].label`);
					if (seenOptionIds.has(id)) throw new CourseError(`duplicate checkpoint option id "${id}"`, "COURSE_INVALID_INPUT");
					seenOptionIds.add(id);
					return {
						id,
						label
					};
				});
			}
			const activeCheckpoint = {
				checkpointId,
				beatId,
				kind: event.kind,
				question,
				...spokenPrompt === void 0 ? {} : { spokenPrompt },
				...validatedOptions === void 0 ? {} : { options: validatedOptions },
				...event.anchor === void 0 ? {} : { anchor: event.anchor },
				allowSkip: event.allowSkip ?? true
			};
			const next = {
				...state,
				phase: "CHECKPOINT",
				activeCheckpoint,
				unspokenVisualCount: 0
			};
			return {
				state: next,
				previousPhase,
				nextPhase: next.phase,
				eventType: event.type
			};
		}
		case "SUBMIT_CHECKPOINT": {
			const current = state.activeCheckpoint;
			if (current === null || current.checkpointId !== event.checkpointId) throw new CourseError(`checkpoint "${event.checkpointId}" does not match active checkpoint "${current?.checkpointId ?? "none"}"`, "COURSE_INVALID_TRANSITION");
			const answer = requireNonEmptyString(event.answer, "answer");
			const elapsedMs = normalizeZero(event.elapsedMs);
			if (!Number.isFinite(elapsedMs) || elapsedMs < 0) throw new CourseError("elapsedMs must be a non-negative finite number", "COURSE_INVALID_INPUT");
			if (current.kind === "single_choice" && current.options !== void 0) {
				if (!current.options.some((option) => option.id === answer)) throw new CourseError(`answer "${answer}" is not a declared option of checkpoint "${current.checkpointId}"`, "COURSE_INVALID_INPUT");
			}
			const next = {
				...state,
				phase: "TEACHING",
				activeCheckpoint: null,
				settledCheckpoints: [...state.settledCheckpoints, {
					checkpointId: current.checkpointId,
					beatId: current.beatId,
					status: "submitted",
					answer,
					elapsedMs
				}]
			};
			return {
				state: next,
				previousPhase,
				nextPhase: next.phase,
				eventType: event.type
			};
		}
		case "SKIP_CHECKPOINT": {
			const current = state.activeCheckpoint;
			if (current === null || current.checkpointId !== event.checkpointId) throw new CourseError(`checkpoint "${event.checkpointId}" does not match active checkpoint "${current?.checkpointId ?? "none"}"`, "COURSE_INVALID_TRANSITION");
			if (!current.allowSkip) throw new CourseError(`checkpoint "${current.checkpointId}" does not allow skipping`, "COURSE_INVALID_TRANSITION");
			const next = {
				...state,
				phase: "TEACHING",
				activeCheckpoint: null,
				settledCheckpoints: [...state.settledCheckpoints, {
					checkpointId: current.checkpointId,
					beatId: current.beatId,
					status: "skipped",
					...event.reason === void 0 ? {} : { skipReason: event.reason }
				}]
			};
			return {
				state: next,
				previousPhase,
				nextPhase: next.phase,
				eventType: event.type
			};
		}
		case "RAISE_HAND": {
			if (state.phase !== "TEACHING" && state.phase !== "CHECKPOINT") rejectTransition(state.phase, event.type);
			const audioOffsetMs = normalizeZero(event.audioOffsetMs);
			if (!Number.isFinite(audioOffsetMs) || audioOffsetMs < 0) throw new CourseError("audioOffsetMs must be a non-negative finite number", "COURSE_INVALID_INPUT");
			const normalizedAnchor = {
				pane: event.anchor.pane,
				...event.anchor.refId === void 0 ? {} : { refId: event.anchor.refId },
				...event.anchor.excerpt === void 0 ? {} : { excerpt: event.anchor.excerpt },
				...event.anchor.lines === void 0 ? {} : { lines: normalizePositiveLines(event.anchor.lines, "anchor.lines") }
			};
			const activeFile = state.code.activeFilePath === null ? void 0 : state.code.files[state.code.activeFilePath];
			const resumeCursor = {
				returnState: state.phase,
				beatId: state.beats.at(-1)?.beatId ?? null,
				activePane: state.activePane,
				mathStepId: state.math.highlightedStepId,
				codeFilePath: state.code.activeFilePath,
				codeRevision: activeFile?.revision ?? null,
				simParams: event.simParamsSnapshot !== void 0 ? { ...event.simParamsSnapshot } : state.sim === null ? {} : { ...state.sim.params },
				audioOffsetMs
			};
			const next = {
				...state,
				phase: "PAUSED_QA",
				activeQa: {
					qaSessionId: event.qaSessionId,
					anchor: normalizedAnchor,
					...event.question === void 0 ? {} : { question: event.question },
					...event.serializedContext === void 0 ? {} : { serializedContext: event.serializedContext },
					answerStatus: event.answerStatus ?? "streaming",
					resumeCursor
				}
			};
			return {
				state: next,
				previousPhase,
				nextPhase: next.phase,
				eventType: event.type
			};
		}
		case "UPDATE_QA_STATUS": {
			const currentQa = state.activeQa;
			if (currentQa === null || currentQa.qaSessionId !== event.qaSessionId) throw new CourseError(`qaSessionId "${event.qaSessionId}" does not match active QA session "${currentQa?.qaSessionId ?? "none"}"`, "COURSE_INVALID_TRANSITION");
			const next = {
				...state,
				activeQa: {
					...currentQa,
					answerStatus: event.answerStatus,
					...event.answerText === void 0 ? {} : { answerText: event.answerText }
				}
			};
			return {
				state: next,
				previousPhase,
				nextPhase: next.phase,
				eventType: event.type
			};
		}
		case "RESUME_FROM_QA": {
			const currentQa = state.activeQa;
			if (currentQa === null || currentQa.qaSessionId !== event.qaSessionId) throw new CourseError(`qaSessionId "${event.qaSessionId}" does not match active QA session "${currentQa?.qaSessionId ?? "none"}"`, "COURSE_INVALID_TRANSITION");
			const cursor = currentQa.resumeCursor;
			const targetPhase = cursor.returnState;
			const next = {
				...state,
				phase: targetPhase,
				activePane: cursor.activePane,
				math: {
					...state.math,
					highlightedStepId: cursor.mathStepId
				},
				code: {
					...state.code,
					activeFilePath: cursor.codeFilePath
				},
				sim: state.sim === null ? null : {
					...state.sim,
					params: { ...cursor.simParams }
				},
				activeQa: null
			};
			return {
				state: next,
				previousPhase,
				nextPhase: next.phase,
				eventType: event.type
			};
		}
		case "COMPLETE_COURSE": {
			if (state.activeCheckpoint !== null) throw new CourseError(`cannot complete course while checkpoint "${state.activeCheckpoint.checkpointId}" is unsettled`, "COURSE_INVALID_TRANSITION");
			const next = createInitialCourseState(event.summary?.trim() || null);
			return {
				state: next,
				previousPhase,
				nextPhase: next.phase,
				eventType: event.type
			};
		}
		case "ABORT_COURSE": {
			requireNonEmptyString(event.reason, "reason");
			const next = createInitialCourseState(state.lastSummary);
			return {
				state: next,
				previousPhase,
				nextPhase: next.phase,
				eventType: event.type
			};
		}
		/* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all CourseEvent variants */
		default: return assertNever(event, "CourseEvent");
	}
}
//#endregion
//#region lib/types/prompts.js
/**
* Phase-scoped system prompt sections, Teaching Assistant Q&A prompt, and bundled
* `interactive-course` skill registration for `@deepseek-ai/dsh-course`.
* @module @deepseek-ai/dsh-course/prompts
*/
/** SystemPrompt section name for dynamic phase-scoped course instructions. */
const COURSE_PROMPT_SECTION_NAME = "course:phase-guidance";
/** SystemPrompt section name injected inside forked Q&A Teaching Assistant child sessions. */
const COURSE_QA_TUTOR_SECTION_NAME = "course:qa-tutor";
/** Bundled skill name registered on `ctx.skills` for on-demand course guidance. */
const COURSE_SKILL_NAME = "interactive-course";
/**
* Resolve the absolute filesystem path of the packaged `skills/interactive-course.md` file.
* Works identically from both source-plane `src/prompts.ts` and built `lib/index.js`.
* @returns absolute file path to `skills/interactive-course.md`.
*/
function resolveCourseSkillPath() {
	return fileURLToPath(new URL("../skills/interactive-course.md", import.meta.url));
}
/**
* Parse YAML frontmatter (`name`, `description`, optional `whenToUse`) and Markdown body
* from a bundled course skill file.
* @param raw - raw UTF-8 Markdown content starting with `---` frontmatter.
* @returns parsed skill metadata and body content.
* @throws {CourseError} if frontmatter or required metadata fields are missing.
*/
function parseCourseSkillMarkdown(raw) {
	const normalized = raw.replace(/\r\n/g, "\n");
	const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(normalized);
	if (match === null) throw new CourseError("course skill markdown is missing YAML frontmatter", "COURSE_INVALID_INPUT");
	const frontmatterText = match[1] ?? "";
	const body = (match[2] ?? "").trim();
	const fields = {};
	for (const line of frontmatterText.split("\n")) {
		const trimmed = line.trim();
		if (trimmed.length === 0 || trimmed.startsWith("#")) continue;
		const sep = trimmed.indexOf(":");
		if (sep <= 0) continue;
		const key = trimmed.slice(0, sep).trim();
		fields[key] = trimmed.slice(sep + 1).trim().replace(/^["']|["']$/g, "");
	}
	const name = fields["name"]?.trim() ?? "";
	const description = fields["description"]?.trim() ?? "";
	const whenToUse = fields["whenToUse"]?.trim();
	if (name.length === 0 || description.length === 0 || body.length === 0) throw new CourseError("course skill markdown requires non-empty name, description, and body", "COURSE_INVALID_INPUT");
	return {
		name,
		description,
		...whenToUse === void 0 || whenToUse.length === 0 ? {} : { whenToUse },
		content: body
	};
}
/**
* Load and parse the bundled `interactive-course` skill Markdown from disk.
* @param skillPath - optional override path; defaults to {@link resolveCourseSkillPath}.
* @returns resolved file path and parsed skill definition.
*/
function loadCourseSkillMarkdown(skillPath = resolveCourseSkillPath()) {
	return {
		path: skillPath,
		skill: parseCourseSkillMarkdown(readFileSync(skillPath, "utf8"))
	};
}
/**
* Render concise phase-scoped course instructions for the current Session state.
* Returns `''` in `IDLE` and for forked side/subagent sessions so normal non-course
* chats incur zero system-prompt and KV-cache overhead.
* @param state - current projected {@link CourseState} of the Session.
* @param sessionOrigin - Session header origin (`'side'` / `'subagent'` suppress main-course guidance).
* @returns phase guidance text, or empty string when inactive.
*/
function renderCoursePhasePrompt(state, sessionOrigin) {
	if (sessionOrigin === "side" || sessionOrigin === "subagent") return "";
	switch (state.phase) {
		case "IDLE": return "";
		case "PLANNING": {
			const details = [];
			if (state.planningTopic !== null) details.push(`Topic: ${state.planningTopic}`);
			if (state.planningGoal !== null) details.push(`Goal: ${state.planningGoal}`);
			if (state.planningTargetLevel !== null) details.push(`Level: ${state.planningTargetLevel}`);
			if (state.planningBeatsCount !== null && state.planningBeatsCount !== void 0) details.push(`Planned beats: ${state.planningBeatsCount}`);
			return [
				`[Course Phase: PLANNING${details.length > 0 ? ` (${details.join("; ")})` : ""}]`,
				"Teaching stage tools are locked until you verify every artifact and call `course_commit_outline`.",
				"Before calling `course_commit_outline`:",
				"1. Use `bash` / Python to verify mathematical derivations and numeric values (if no shell tool is available, verify analytically and do not stall).",
				"2. Run all example code snippets to confirm they execute without error.",
				"3. Ensure any interactive simulation HTML is self-contained (zero external URLs), compact (<= 4 KB / 4096 bytes), and implements the `dsh-course-sim/v1` handshake (`HOST_INIT` -> `SIM_INIT_ACK`).",
				"4. Call `course_commit_outline` with the lesson title, beat count, and `verified_artifacts` to enter TEACHING."
			].join("\n");
		}
		case "TEACHING": {
			const outline = state.outline;
			return [
				`[Course Phase: TEACHING${outline === null ? "" : ` (${outline.title}; beat ${state.beats.length}/${outline.beatsCount})`}]`,
				"Follow these strict beat-pacing and narration rules:",
				"- Strictly alternate 1 visual stage action (`math_append_step`, `code_apply_patch`, or `stage_mount_sim`) -> 1 `speak_beat` sharing the same `beat_id`. NEVER call 2+ consecutive `math_append_step` or visual tools silently before speaking one long narration.",
				"- Emit 1 to 3 beats per turn; keep each `speak_beat.spoken_script` concise (~60-150 CJK characters or ~35-70 English words).",
				"- Insert `checkpoint_prompt` at key conceptual turns to check learner understanding.",
				"- `speak_beat.spoken_script` MUST be pure natural spoken language matching the learner's language: NEVER include `$`, LaTeX commands (`\\frac`, `\\sqrt`), backticks, Markdown (`**`, `#`, code fences), HTML tags, or bare ASCII variable/Greek tokens inside CJK text (`omega`, `k`, `m`, `x`, `t`). Pronounce variables and Greek letters naturally in the learner's language (e.g. ω -> \"欧米伽\"/\"角频率\" or \"omega\", k -> \"劲度系数\" or \"spring stiffness\", m -> \"质量\" or \"mass\").",
				"- Any `stage_mount_sim.html_bundle` MUST be self-contained, compact (<= 4 KB / 4096 bytes), and use `window.DshSim` (or implement `dsh-course-sim/v1` with `SIM_INIT_ACK`).",
				"- When the lesson is finished, call `course_complete` with a concise `summary`."
			].join("\n");
		}
		case "CHECKPOINT": {
			const cp = state.activeCheckpoint;
			return ["[Course Phase: CHECKPOINT]", `Waiting for the learner to submit or skip ${cp === null ? "active checkpoint" : `checkpoint "${cp.checkpointId}"`}. Do not call course stage or lifecycle tools until the checkpoint is settled.`].join("\n");
		}
		case "PAUSED_QA": return ["[Course Phase: PAUSED_QA]", "The main lesson is paused while the learner asks a question in a forked Q&A side session. Wait until the learner returns to class before continuing."].join("\n");
		/* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all CoursePhase variants */
		default: return assertNever(state.phase, "CoursePhase");
	}
}
/**
* Build the scoped Teaching Assistant system prompt injected into a forked Q&A side Session.
* @param serializedContext - structured stage anchor context captured when raising a hand.
* @returns concise tutor guidance keeping the side session focused on the circled anchor.
*/
function buildCourseQaTutorPrompt(serializedContext) {
	const focusPreview = serializedContext.trim();
	return [
		"[Course Q&A Teaching Assistant]",
		"You are answering a learner who paused an interactive lesson to ask about a specific circled item on the Course Stage.",
		"- Focus directly on the circled anchor and the learner's question; go straight to the core insight in 150-300 Chinese characters unless the learner explicitly asks for a full derivation.",
		"- Write crisp plain paragraphs (math notation allowed); avoid multi-level headings (`##`/`###`), horizontal dividers (`---`), or long essay outlines.",
		"- NEVER call main-course lifecycle or stage tools (`course_start_planning`, `course_commit_outline`, `course_complete`, `math_append_step`, `code_apply_patch`, `stage_mount_sim`, `speak_beat`, `checkpoint_prompt`).",
		...focusPreview.length === 0 ? [] : [
			"",
			"Captured stage context:",
			focusPreview
		]
	].join("\n");
}
/**
* Register the dynamic phase-scoped course prompt section on `ctx.systemPrompt`.
* Produces zero text while a Session is `IDLE` (no KV-cache overhead for normal chats).
* @param ctx - plugin context providing `systemPrompt`.
* @param service - authoritative {@link CourseService} instance.
* @returns Cordis effect disposer removing the prompt section.
*/
function registerCoursePrompts(ctx, service) {
	const order = ctx.systemPrompt.getSectionOrder("PLAN_POLICY") + 20;
	return ctx.systemPrompt.section({
		name: COURSE_PROMPT_SECTION_NAME,
		order,
		interpolate: false,
		retirement: "Interactive course mode is no longer active; course-phase instructions no longer apply.",
		text: (context) => {
			if (context.agent === void 0) return "";
			const session = context.agent.session;
			return renderCoursePhasePrompt(service.getState(session), session.header.origin);
		}
	});
}
/**
* Register the Teaching Assistant tutor prompt section scoped to one forked Q&A child agent.
* @param agentCtx - child agent Cordis context providing `systemPrompt`.
* @param qaSessionId - child Q&A SessionId used as an extra guard against cross-session leakage.
* @param serializedContext - serialized circled anchor context captured on raise-hand.
* @returns Cordis effect disposer removing the tutor section.
*/
function registerCourseQaTutorPrompt(agentCtx, qaSessionId, serializedContext) {
	const systemPrompt = agentCtx.get("systemPrompt");
	if (systemPrompt === void 0) return () => {};
	const order = systemPrompt.getSectionOrder("PLAN_POLICY") + 25;
	const promptText = buildCourseQaTutorPrompt(serializedContext);
	return systemPrompt.section({
		name: COURSE_QA_TUTOR_SECTION_NAME,
		order,
		interpolate: false,
		text: (context) => {
			if (context.agent?.session.id !== qaSessionId) return "";
			return promptText;
		}
	});
}
/**
* Register the bundled `interactive-course` skill (`skills/interactive-course.md`) on `ctx.skills`.
* @param ctx - plugin context providing `skills`.
* @param skillPath - optional override path to the skill Markdown file.
* @returns Cordis effect disposer removing the registered skill.
*/
function registerCourseSkill(ctx, skillPath) {
	const { path, skill } = loadCourseSkillMarkdown(skillPath);
	return ctx.skills.register({
		name: skill.name,
		description: skill.description,
		...skill.whenToUse === void 0 ? {} : { whenToUse: skill.whenToUse },
		content: skill.content,
		source: "bundled",
		path,
		provider: "dsh-course",
		invocation: {
			modelInvocable: true,
			userInvocable: true
		}
	});
}
//#endregion
//#region lib/types/qa-context.js
/**
* Pure Q&A circled-anchor context serializer shared by Host (`qa-fork.ts`) and
* Client (`QaOverlay.tsx`), plus deterministic Mock answer streaming chunks.
* Zero Node/DOM/Cordis dependencies.
* @module @deepseek-ai/dsh-course/qa-context
*/
/**
* Serialize one circled stage anchor (`math` step, `code` line range, or `sim` parameter snapshot)
* into a self-contained prompt block and UI summary.
* @param stage - current three-in-one stage snapshot at the moment the learner raised a hand.
* @param anchor - circled stage anchor.
* @param customQuestion - optional explicit learner question.
* @returns structured {@link SerializedQaContext}.
*/
function serializeQaAnchorContext(stage, anchor, customQuestion) {
	const beatLine = stage.beatId !== null ? `当前节拍：${stage.beatId}` : "当前节拍：未开始";
	const narrationLine = stage.spokenScript ? `当前讲稿：${stage.spokenScript}` : void 0;
	switch (anchor.pane) {
		case "math": {
			const targetId = anchor.refId ?? stage.highlightedMathStepId;
			const step = targetId !== null ? stage.mathSteps.find((item) => item.stepId === targetId) : stage.mathSteps.at(-1);
			const stepId = step?.stepId ?? targetId ?? "unknown-step";
			const label = step?.label ?? anchor.excerpt ?? stepId;
			const latex = step?.latex ?? anchor.excerpt ?? "";
			const derived = step && step.derivedFrom.length > 0 ? `推导来源：${step.derivedFrom.join(", ")}` : void 0;
			const defaultQuestion = customQuestion?.trim() || `请详细解释公式步骤「${label}」是如何推导出来的？`;
			const lines = [
				"[举手答疑上下文 · Math Board 公式步骤]",
				beatLine,
				`步骤 ID：${stepId}`,
				`步骤标题：${label}`,
				`LaTeX：${latex}`,
				...derived ? [derived] : [],
				...narrationLine ? [narrationLine] : [],
				`学生问题：${defaultQuestion}`
			];
			return {
				pane: "math",
				title: `公式步骤 ${stepId} · ${label}`,
				summary: latex.length > 0 ? `${label} (${latex})` : label,
				defaultQuestion,
				promptBlock: lines.join("\n")
			};
		}
		case "code": {
			const filePath = anchor.refId ?? stage.activeCodeFile ?? "unknown-file";
			const file = stage.codeFiles[filePath];
			const rawLines = file ? file.content.replace(/\r\n/g, "\n").split("\n") : [];
			const requestedLines = anchor.lines && anchor.lines.length > 0 ? [...new Set(anchor.lines)].sort((a, b) => a - b) : file?.highlightLines && file.highlightLines.length > 0 ? [...file.highlightLines] : [];
			const rangeLabel = requestedLines.length > 0 ? requestedLines.length === 1 ? `L${requestedLines[0]}` : `L${requestedLines[0]}-L${requestedLines[requestedLines.length - 1]}` : "整段代码";
			const snippetLines = [];
			if (rawLines.length > 0 && requestedLines.length > 0) {
				const firstLine = requestedLines[0] ?? 1;
				const lastLine = requestedLines[requestedLines.length - 1] ?? firstLine;
				const minLine = Math.max(1, firstLine - 1);
				const maxLine = Math.min(rawLines.length, lastLine + 1);
				for (let ln = minLine; ln <= maxLine; ln += 1) {
					const marker = requestedLines.includes(ln) ? ">" : " ";
					snippetLines.push(`${marker} ${ln} | ${rawLines[ln - 1] ?? ""}`);
				}
			} else if (anchor.excerpt) snippetLines.push(`> ${anchor.excerpt}`);
			const defaultQuestion = customQuestion?.trim() || `请解释 ${filePath}（${rangeLabel}）这一段代码的作用和实现细节。`;
			const outputLine = file?.runOutput ? `最近运行输出（exit=${file.runOutput.exit_code}）：${file.runOutput.stdout.trim() || file.runOutput.stderr.trim()}` : void 0;
			const lines = [
				"[举手答疑上下文 · Code Stage 代码选区]",
				beatLine,
				`文件：${filePath}（language=${file?.language ?? "text"}，revision=r${file?.revision ?? 0}）`,
				`行范围：${rangeLabel}`,
				...snippetLines.length > 0 ? ["代码片段：", ...snippetLines] : [],
				...outputLine ? [outputLine] : [],
				...narrationLine ? [narrationLine] : [],
				`学生问题：${defaultQuestion}`
			];
			return {
				pane: "code",
				title: `${filePath} · ${rangeLabel}`,
				summary: anchor.excerpt ? `${filePath} (${rangeLabel}): ${anchor.excerpt}` : `${filePath} (${rangeLabel})`,
				defaultQuestion,
				promptBlock: lines.join("\n")
			};
		}
		case "sim": {
			const sim = stage.sim;
			const simId = anchor.refId ?? sim?.simId ?? "unknown-sim";
			const simTitle = sim?.title ?? anchor.excerpt ?? simId;
			const paramEntries = Object.entries(stage.simParams);
			const paramText = paramEntries.length > 0 ? paramEntries.map(([key, val]) => {
				const ctrl = sim?.controls.find((c) => c.name === key);
				const unit = ctrl?.kind === "slider" && ctrl.unit ? ctrl.unit : "";
				return `${ctrl?.label ?? key}(${key})=${String(val)}${unit}`;
			}).join("，") : "默认参数";
			const defaultQuestion = customQuestion?.trim() || `在当前仿真参数（${paramText}）下，为什么会出现画面中的物理现象？`;
			const lines = [
				"[举手答疑上下文 · Interactive Sim 仿真快照]",
				beatLine,
				`仿真：${simTitle}（simId=${simId}，renderer=${sim?.renderer ?? "canvas"}）`,
				`参数快照：${paramText}`,
				...anchor.excerpt ? [`实时读数 / 摘要：${anchor.excerpt}`] : [],
				...narrationLine ? [narrationLine] : [],
				`学生问题：${defaultQuestion}`
			];
			return {
				pane: "sim",
				title: `${simTitle} · 参数快照`,
				summary: `${simTitle} | ${paramText}`,
				defaultQuestion,
				promptBlock: lines.join("\n")
			};
		}
		/* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all CoursePane variants */
		default: return assertNever(anchor.pane);
	}
}
/**
* Build deterministic Mock Q&A streaming answer chunks for standalone harness /
* offline demo testing without calling an external LLM API.
* @param context - serialized circled context.
* @param question - learner's question text.
* @returns ordered text chunks streamed into the QA overlay.
*/
function buildMockQaAnswerChunks(context, question) {
	const header = `针对你的问题「${question.trim() || context.defaultQuestion}」，结合你圈选的 ${context.title}：\n\n`;
	switch (context.pane) {
		case "math": return [
			header,
			"1. 物理直觉：当摆角较小（通常小于 15°）时，泰勒展开 sin θ = θ - θ³/6 + … 的高阶项可以忽略，切向回复力近似与位移成正比。\n",
			"2. 关键推论：线性化后的方程与弹簧振子完全同构，因此角频率 ω₀ = √(g/L) 与固有周期 T = 2π√(L/g) 只取决于摆长 L 和重力加速度 g，与摆球质量无关。\n",
			"3. 回到课堂后，我们会在代码与仿真中直接对比大摆角下的非线性周期偏差。"
		];
		case "code": return [
			header,
			"1. 数值方法：这段循环采用欧拉-克罗默（半隐式欧拉）法——先用当前角度更新角速度 omega，再用更新后的角速度推进下一时刻摆角 theta。\n",
			"2. 为什么不用显式欧拉：半隐式更新具有辛保结构特性，长期迭代时总机械能只在真值附近微幅振荡而不会指数发散。\n",
			"3. 过零点测周期：通过检测 theta 从正变负的相邻时刻差乘以 2，即可直接读出非线性单摆的真实数值周期。"
		];
		case "sim": return [
			header,
			"1. 参数影响：增大摆长 L 会降低角频率 ω₀ = √(g/L)，周期按 √L 增长；例如摆长从 1m 增至 2.4m 时，周期从约 2.01s 增至约 3.11s。\n",
			"2. 阻尼与初角：阻尼系数控制速度成比例的能量耗散速率；当初始摆角超过 40° 后，sin θ < θ 使回复力弱于线性近似，实际摆动周期会略大于小角公式值。\n",
			"3. 你可以点「回到课堂」继续主课，本次答疑记录保留在独立子会话中，不会打乱主课时间线。"
		];
		/* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all CoursePane variants */
		default: return assertNever(context.pane);
	}
}
//#endregion
//#region lib/types/qa-fork.js
/**
* Host-side Q&A Session Fork orchestration using verified DSH Session/Agent APIs:
* - `buildForkSeed` (`@deepseek-ai/dsh-session`)
* - `ReadonlySessionData.fork` (`@deepseek-ai/dsh-session-data`)
* - `ctx.agents.createFromData` (`@deepseek-ai/dsh-agent`)
*
* Keeps forked Q&A messages isolated in the side child Session (`origin: 'side'`,
* `parentSession: mainSession.id`) and clears any inherited main-course inbox items
* before injecting the serialized circled context as the child's first question.
* @module @deepseek-ai/dsh-course/qa-fork
*/
/**
* Resolve the latest contiguous event `SessionSeq` boundary safe to fork from
* (bounded by `persistedEventCount` when storage persistence tracks a watermark).
* @param events - source session events with contiguous seqs starting at 0.
* @param persistedEventCount - optional persisted event watermark.
* @returns inclusive fork boundary seq, or `undefined` if no events exist.
*/
function selectCourseForkBoundary(events, persistedEventCount) {
	if (events.length === 0) return void 0;
	const boundaryIdx = (persistedEventCount !== void 0 && persistedEventCount > 0 ? Math.min(events.length, persistedEventCount) : events.length) - 1;
	if (boundaryIdx < 0) return void 0;
	const event = events[boundaryIdx];
	if (event === void 0 || event.seq !== boundaryIdx) return void 0;
	return SessionSeq(boundaryIdx);
}
/**
* Construct a forked Q&A seed event list over `[0..boundary]` using the
* repository's canonical `buildForkSeed` (adds `session/end-seed { inherited: true }`
* and closes any open turn/step cleanly with `kind: 'forked'`).
* @param events - source main-course events.
* @param boundary - inclusive event seq boundary.
* @returns detached fork seed event array.
*/
function buildCourseQaForkSeed(events, boundary) {
	if (boundary < 0 || boundary >= events.length || events[boundary]?.seq !== boundary) throw new CourseError(`invalid fork boundary ${boundary} for event log of length ${events.length}`, "COURSE_FORK_FAILED");
	return buildForkSeed(events, boundary);
}
/**
* Serialize a Host `CourseState` and circled `QaAnchor` into the structured
* context block injected as the forked Q&A child session's first user question.
* @param state - main-course state at the raise-hand instant.
* @param anchor - circled stage anchor.
* @param question - optional explicit learner question.
* @param simParamsSnapshot - optional live client slider parameter snapshot.
* @returns structured {@link SerializedQaContext}.
*/
function serializeHostQaContext(state, anchor, question, simParamsSnapshot) {
	const latestBeat = state.beats.at(-1);
	return serializeQaAnchorContext({
		mathSteps: state.math.steps,
		highlightedMathStepId: state.math.highlightedStepId,
		codeFiles: state.code.files,
		activeCodeFile: state.code.activeFilePath,
		sim: state.sim,
		simParams: simParamsSnapshot ?? state.sim?.params ?? {},
		beatId: latestBeat?.beatId ?? null,
		spokenScript: latestBeat?.spokenScript
	}, anchor, question);
}
/**
* Fork an isolated side Q&A child Session from `mainSession` via the verified
* `ReadonlySessionData.fork(...)` + `ctx.agents.createFromData(...)` path,
* clear any inherited main-course inbox items in `setup`, and enqueue the
* serialized circled context as the child Session's opening user question.
* Main-course timeline events are never polluted by Q&A child messages.
* @param ctx - Host Cordis context providing `agents`.
* @param mainSession - live main-course Session being paused for Q&A.
* @param options - stage state, circled anchor, optional question, and optional explicit child id.
* @returns forked child handle, id, boundary, and serialized context.
* @throws {CourseError} with code `'COURSE_FORK_FAILED'` when forking or agent creation fails.
*/
async function forkCourseQaSession(ctx, mainSession, options) {
	if (mainSession.header.origin === "side" || mainSession.header.origin === "subagent") throw new CourseError(`cannot fork a course Q&A session from a ${mainSession.header.origin} session`, "COURSE_FORK_FAILED");
	const agents = ctx.get("agents");
	if (agents === void 0) throw new CourseError("cannot fork Q&A child session: ctx.agents service is unavailable", "COURSE_FORK_FAILED");
	const sourceView = mainSession.readonlyView();
	const boundary = selectCourseForkBoundary(await mainSession.readEvents(), sourceView.persistedEventCount);
	if (boundary === void 0) throw new CourseError(`cannot fork Q&A child session: main session "${mainSession.id}" has no committed events`, "COURSE_FORK_FAILED");
	const childId = options.qaSessionId ?? brandString(`course-qa-${randomUUID()}`);
	const serialized = serializeHostQaContext(options.state, options.anchor, options.question, options.simParamsSnapshot);
	let childData;
	try {
		childData = await sourceView.fork(childId, {
			at: boundary,
			meta: {
				...mainSession.header.cwd === void 0 ? {} : { cwd: mainSession.header.cwd },
				origin: "side",
				parentSession: mainSession.id
			}
		});
	} catch (error) {
		throw new CourseError(`failed to fork session "${mainSession.id}" at seq ${boundary}: ${error instanceof Error ? error.message : String(error)}`, "COURSE_FORK_FAILED", { cause: error });
	}
	const inheritedRoute = agents.get(mainSession.id)?.model.current() ?? mainSession.requestHeader()?.config;
	let handle;
	try {
		handle = await agents.createFromData(childData, {
			mode: "create",
			...inheritedRoute === void 0 ? {} : { agentOptions: {
				provider: inheritedRoute.provider,
				model: inheritedRoute.model
			} },
			...options.signal === void 0 ? {} : { signal: options.signal },
			setup(agentCtx, agent) {
				agent.inbox.clear();
				installModelSelection(agentCtx);
				if (agentCtx.get("systemPrompt") !== void 0) registerCourseQaTutorPrompt(agentCtx, childId, serialized.promptBlock);
			}
		});
	} catch (error) {
		throw new CourseError(`failed to start forked Q&A agent "${childId}": ${error instanceof Error ? error.message : String(error)}`, "COURSE_FORK_FAILED", { cause: error });
	}
	handle.agent.followup(createUserMessage({
		content: [{
			type: "text",
			text: serialized.promptBlock
		}],
		source: {
			kind: "course",
			reason: "qa-question"
		}
	}));
	return {
		qaSessionId: childId,
		handle,
		boundary,
		serialized
	};
}
//#endregion
//#region lib/types/tts-types.js
/**
* Shared pluggable TTS backend contracts, pure spoken-script validation,
* and duration estimation (zero Node/DOM deps).
* @module @deepseek-ai/dsh-course/tts-types
*/
const DEFAULT_MAX_SPOKEN_CHARS = 600;
const LATEX_COMMAND_NAMES = [
	"frac",
	"sum",
	"int",
	"sqrt",
	"alpha",
	"beta",
	"gamma",
	"delta",
	"theta",
	"omega",
	"pi",
	"lambda",
	"sigma",
	"ddot",
	"dot",
	"sin",
	"cos",
	"tan",
	"log",
	"ln",
	"lim",
	"text",
	"left",
	"right",
	"quad",
	"qquad",
	"cdot",
	"times",
	"pm",
	"neq",
	"leq",
	"geq",
	"infty",
	"partial",
	"nabla",
	"vec",
	"hat",
	"bar",
	"mathbf",
	"mathrm",
	"begin",
	"end"
].join("|");
const FORBIDDEN_SPOKEN_PATTERNS = [
	{
		pattern: /\$/,
		label: "LaTeX dollar delimiter ($)"
	},
	{
		pattern: new RegExp(`\\\\(?:${LATEX_COMMAND_NAMES})\\b`),
		label: "LaTeX command sequence"
	},
	{
		pattern: /```/,
		label: "Markdown code fence (```)"
	},
	{
		pattern: /`[^`]+`/,
		label: "inline code backticks"
	},
	{
		pattern: /\*\*[^*]+\*\*/,
		label: "Markdown bold syntax (**)"
	},
	{
		pattern: /^\s*#{1,6}\s/m,
		label: "Markdown heading syntax (#)"
	},
	{
		pattern: /<\/?[a-zA-Z][^>]*>/,
		label: "HTML tag markup"
	}
];
/**
* Validate that a `speak_beat` script is pure natural-language narration free of
* LaTeX commands, Markdown code fences/formatting, and HTML tags.
* @param raw - candidate spoken script.
* @param maxChars - maximum allowed character length (default 600).
* @returns validated trimmed text or a concrete rejection reason.
*/
function checkPureSpokenScript(raw, maxChars = DEFAULT_MAX_SPOKEN_CHARS) {
	const trimmed = raw.trim();
	if (trimmed.length === 0) return {
		ok: false,
		reason: "spoken_script must not be empty"
	};
	if (trimmed.length > maxChars) return {
		ok: false,
		reason: `spoken_script exceeds ${maxChars} characters (got ${trimmed.length})`
	};
	for (const { pattern, label } of FORBIDDEN_SPOKEN_PATTERNS) if (pattern.test(trimmed)) return {
		ok: false,
		reason: `spoken_script contains forbidden ${label}`
	};
	return {
		ok: true,
		text: trimmed
	};
}
/**
* Clamp a relative speech rate multiplier into the valid `[0.7, 1.5]` range.
* @param rate - requested relative speech rate, or `undefined`.
* @returns bounded finite rate defaulting to `1`.
*/
function clampSpeechRate(rate) {
	if (rate === void 0 || !Number.isFinite(rate)) return 1;
	return Math.max(.7, Math.min(1.5, rate));
}
/**
* Estimate spoken duration in milliseconds from character composition and speech rate
* (used by the silent timer fallback when browser audio is muted or unavailable).
* @param text - pure spoken narration text.
* @param speechRate - relative speed multiplier (`[0.7, 1.5]`).
* @returns estimated playback duration in milliseconds, clamped to `[800, 18000]`.
*/
function estimateSpokenDurationMs(text, speechRate = 1) {
	const rate = clampSpeechRate(speechRate);
	const trimmed = text.trim();
	if (trimmed.length === 0) return 800;
	let cjkCount = 0;
	let otherCount = 0;
	for (const ch of trimmed) {
		const code = ch.codePointAt(0) ?? 0;
		if (code >= 19968 && code <= 40959 || code >= 13312 && code <= 19903) cjkCount += 1;
		else if (ch.trim().length > 0) otherCount += 1;
	}
	const rawSeconds = cjkCount / 4.2 + otherCount / 13 + .45;
	const adjustedMs = Math.round(rawSeconds * 1e3 / rate);
	return Math.max(800, Math.min(18e3, adjustedMs));
}
//#endregion
//#region lib/types/tts-host.js
/**
* Host-side TTS adapters backed by the repository's `@deepseek-ai/dsh-text-to-speech`
* (`ctx.textToSpeech`) service.
* @module @deepseek-ai/dsh-course/tts-host
*/
/** Concatenate arbitrary PCM chunks into one contiguous `Uint8Array`. */
function concatChunks(chunks) {
	let total = 0;
	for (const chunk of chunks) total += chunk.byteLength;
	const merged = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return merged;
}
/** Audio duration per streamed 16-bit mono PCM frame, in milliseconds (matches `read-aloud`). */
const PCM_FRAME_MS = 200;
/** Bytes per sample for headerless 16-bit signed little-endian mono PCM (`pcm-s16le`). */
const PCM_SAMPLE_BYTES = 2;
/**
* Compute whole-sample byte size for one PCM frame at `sampleRate`.
* @param sampleRate - audio samples per second.
* @param frameMs - target frame duration in milliseconds (default {@link PCM_FRAME_MS}).
* @returns positive even byte count.
*/
function pcmFrameByteLength(sampleRate, frameMs = 200) {
	return Math.max(2, Math.round(sampleRate * frameMs / 1e3) * 2);
}
/**
* Re-cut an arbitrary 16-bit mono PCM byte stream into fixed-size whole-sample
* frames (plus one final shorter whole-sample frame; any trailing odd byte is dropped).
* Mirrors `packages/experimental/read-aloud/src/frames.ts`.
* @param audio - 16-bit PCM byte chunks in playback order.
* @param frameBytes - positive even byte size for each full frame.
* @returns async generator yielding whole-sample PCM frames.
*/
async function* pcmFrames(audio, frameBytes) {
	let pending = new Uint8Array(0);
	for await (const chunk of audio) {
		pending = pending.byteLength === 0 ? chunk : Buffer.concat([pending, chunk]);
		let offset = 0;
		for (; pending.byteLength - offset >= frameBytes; offset += frameBytes) yield pending.subarray(offset, offset + frameBytes);
		pending = pending.subarray(offset);
	}
	const whole = pending.byteLength - pending.byteLength % 2;
	if (whole > 0) yield pending.subarray(0, whole);
}
function selectedProviderOf(snapshot) {
	return snapshot.providers.find((provider) => provider.id === snapshot.selected);
}
/**
* Project a Host `ctx.textToSpeech` snapshot into the public wire {@link CourseTtsStatus}
* (`'ready' | 'sign-in-required' | 'unavailable'` plus voices and sample rate).
* @param snapshot - Host synthesis provider snapshot.
* @returns wire-safe TTS availability and voice metadata.
*/
function ttsStatusOfSnapshot(snapshot) {
	const provider = selectedProviderOf(snapshot);
	if (provider === void 0) return { state: "unavailable" };
	return {
		state: provider.availability.phase === "ready" ? "ready" : provider.availability.phase === "unavailable" ? "sign-in-required" : "unavailable",
		synthesis: {
			voices: [...provider.voices],
			voice: provider.voice,
			sampleRate: provider.audio.sampleRate
		}
	};
}
/**
* Follow Host `ctx.textToSpeech` availability and voice list, emitting the initial
* status followed only by distinct changes (mirrors `ReadAloudController.follow`).
* Yields `{ state: 'unavailable' }` when `ctx.textToSpeech` is unmounted.
* @param ctx - Host Cordis context.
* @param signal - observation cancellation signal.
* @returns deduplicated {@link CourseTtsStatus} stream.
*/
async function* followHostTtsStatus(ctx, signal) {
	signal.throwIfAborted();
	const tts = ctx.get("textToSpeech");
	if (tts === void 0) {
		yield { state: "unavailable" };
		return;
	}
	let lastKey;
	for await (const snapshot of tts.follow(signal)) {
		const status = ttsStatusOfSnapshot(snapshot);
		const key = JSON.stringify(status);
		if (key === lastKey) continue;
		lastKey = key;
		yield status;
	}
}
/**
* Synthesize one validated spoken beat script into 200ms base64-encoded 16-bit
* mono PCM frames via `ctx.textToSpeech`. Aborts upstream synthesis immediately
* when `signal` aborts.
* @param ctx - Host Cordis context.
* @param options - pure spoken script, optional provider voice, and frame size.
* @param signal - cancellation signal.
* @returns stream of {@link CourseBeatAudioFrame} frames carrying server `sampleRate`.
*/
async function* streamHostBeatPcmFrames(ctx, options, signal) {
	signal.throwIfAborted();
	const guard = checkPureSpokenScript(options.text, options.maxSpokenChars ?? 600);
	if (!guard.ok) throw new CourseError(guard.reason, "COURSE_INVALID_SPOKEN_SCRIPT");
	const tts = ctx.get("textToSpeech");
	if (tts === void 0) throw new SpeechSynthesisError("service-unavailable", "Host ctx.textToSpeech service is not mounted");
	const snapshot = tts.snapshot();
	const provider = selectedProviderOf(snapshot);
	if (provider === void 0) throw new SpeechSynthesisError("service-unavailable", `Speech synthesis provider is unavailable: ${snapshot.selected}`);
	if (options.voice !== void 0 && !provider.voices.includes(options.voice)) throw new CourseError(`Speech synthesis provider "${provider.id}" does not offer voice "${options.voice}"`, "COURSE_INVALID_INPUT");
	const sampleRate = provider.audio.sampleRate;
	const frameBytes = pcmFrameByteLength(sampleRate, options.frameMs ?? 200);
	const spec = tts.resolve(options.voice === void 0 ? { text: guard.text } : {
		text: guard.text,
		voice: options.voice
	});
	for await (const frame of pcmFrames(tts.synthesize(spec, signal), frameBytes)) {
		signal.throwIfAborted();
		yield {
			pcm: Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength).toString("base64"),
			sampleRate
		};
	}
}
/**
* Compute exact playback duration in milliseconds for headerless 16-bit mono PCM
* (`encoding: 'pcm-s16le'`, 2 bytes per sample).
* @param byteLength - PCM payload size in bytes.
* @param sampleRate - audio samples per second.
* @returns duration in milliseconds.
*/
function pcmS16LeDurationMs(byteLength, sampleRate) {
	if (byteLength <= 0 || sampleRate <= 0) return 0;
	const samples = byteLength / 2;
	return Math.round(samples / sampleRate * 1e3);
}
/**
* Create a Host-side {@link TtsBackend} wired directly to `ctx.textToSpeech`
* (`@deepseek-ai/dsh-text-to-speech`, verified `resolve()` + `synthesize()`).
* Looks up `ctx.get('textToSpeech')` dynamically so `CourseService` does not
* require `textToSpeech` to be mounted in minimal Host compositions.
* @param ctx - Host Cordis context.
* @param maxSpokenChars - maximum character count enforced by the spoken-script guard.
* @returns pluggable Host {@link TtsBackend}.
*/
function createHostTextToSpeechBackend(ctx, maxSpokenChars = 600) {
	return {
		kind: "host-text-to-speech",
		isAvailable() {
			const tts = ctx.get("textToSpeech");
			if (tts === void 0) return false;
			const snapshot = tts.snapshot();
			const selected = snapshot.providers.find((provider) => provider.id === snapshot.selected);
			return selected !== void 0 && selected.availability.phase === "ready";
		},
		async synthesize(request, signal) {
			signal.throwIfAborted();
			const guard = checkPureSpokenScript(request.text, maxSpokenChars);
			if (!guard.ok) throw new CourseError(guard.reason, "COURSE_INVALID_SPOKEN_SCRIPT");
			const tts = ctx.get("textToSpeech");
			if (tts === void 0) throw new SpeechSynthesisError("service-unavailable", "Host ctx.textToSpeech service is not mounted");
			const spec = tts.resolve(request.voice === void 0 ? { text: guard.text } : {
				text: guard.text,
				voice: request.voice
			});
			const chunks = [];
			for await (const chunk of tts.synthesize(spec, signal)) {
				signal.throwIfAborted();
				chunks.push(chunk);
			}
			const pcmBytes = concatChunks(chunks);
			const sampleRate = spec.provider.info.audio.sampleRate;
			return {
				kind: "pcm-s16le",
				sampleRate,
				pcmBytes,
				durationMs: pcmS16LeDurationMs(pcmBytes.byteLength, sampleRate),
				backend: "host-text-to-speech"
			};
		}
	};
}
//#endregion
//#region lib/types/remote.js
/**
* Host Typert Remote controller (`course` namespace) bridging browser Clients
* to `ctx.course` lifecycle mutations, isolated Q&A session forks, TTS status
* observation, and 200ms streamed 16-bit mono PCM beat synthesis.
* @module @deepseek-ai/dsh-course/remote
*/
var __runInitializers = function(thisArg, initializers, value) {
	var useValue = arguments.length > 2;
	for (var i = 0; i < initializers.length; i++) value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
	return useValue ? value : void 0;
};
var __esDecorate = function(ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
	function accept(f) {
		if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected");
		return f;
	}
	var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
	var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
	var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
	var _, done = false;
	for (var i = decorators.length - 1; i >= 0; i--) {
		var context = {};
		for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
		for (var p in contextIn.access) context.access[p] = contextIn.access[p];
		context.addInitializer = function(f) {
			if (done) throw new TypeError("Cannot add initializers after decoration has completed");
			extraInitializers.push(accept(f || null));
		};
		var result = (0, decorators[i])(kind === "accessor" ? {
			get: descriptor.get,
			set: descriptor.set
		} : descriptor[key], context);
		if (kind === "accessor") {
			if (result === void 0) continue;
			if (result === null || typeof result !== "object") throw new TypeError("Object expected");
			if (_ = accept(result.get)) descriptor.get = _;
			if (_ = accept(result.set)) descriptor.set = _;
			if (_ = accept(result.init)) initializers.unshift(_);
		} else if (_ = accept(result)) if (kind === "field") initializers.unshift(_);
		else descriptor[key] = _;
	}
	if (target) Object.defineProperty(target, contextIn.name, descriptor);
	done = true;
};
function transitionSummary(result) {
	return {
		previousPhase: result.previousPhase,
		nextPhase: result.nextPhase,
		eventType: result.eventType
	};
}
function synthesisFailure(error) {
	const reason = error instanceof Error ? error.message : String(error);
	return new RemoteError("course/synthesis-failed", reason, error instanceof SpeechSynthesisError ? {
		reason,
		code: error.code
	} : { reason });
}
function mapCourseFailure(error) {
	if (error instanceof RemoteError) throw error;
	if (error instanceof CourseError) switch (error.code) {
		case "COURSE_INVALID_TRANSITION":
		case "COURSE_TOOL_FORBIDDEN_IN_STATE": throw new RemoteError("course/invalid-transition", error.message, {
			code: error.code,
			reason: error.message
		});
		case "COURSE_FORK_FAILED": throw new RemoteError("course/fork-failed", error.message, { reason: error.message });
		default: throw new RemoteError("course/invalid-argument", error.message, {
			code: error.code,
			reason: error.message
		});
	}
	if (error instanceof SpeechSynthesisError) throw synthesisFailure(error);
	throw error;
}
/**
* Host Typert Remote controller for the `course` wire namespace.
* Exposes session-scoped course lifecycle controls, isolated Q&A raising/resuming,
* TTS status observation, and session-verified beat PCM streaming without allowing
* browser Clients to synthesize arbitrary unlogged text.
*/
let CourseRemoteController = (() => {
	let _classSuper = TypertRemoteService;
	let _instanceExtraInitializers = [];
	let _startCourse_decorators;
	let _abortCourse_decorators;
	let _submitCheckpoint_decorators;
	let _skipCheckpoint_decorators;
	let _raiseHand_decorators;
	let _resumeFromQa_decorators;
	let _followTtsStatus_decorators;
	let _synthesizeBeat_decorators;
	return class CourseRemoteController extends _classSuper {
		static {
			const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
			_startCourse_decorators = [Remote({ resources: { session: (request) => request.sessionId } })];
			_abortCourse_decorators = [Remote({ resources: { session: (request) => request.sessionId } })];
			_submitCheckpoint_decorators = [Remote({ resources: { session: (request) => request.sessionId } })];
			_skipCheckpoint_decorators = [Remote({ resources: { session: (request) => request.sessionId } })];
			_raiseHand_decorators = [Remote({ resources: { session: (request) => request.sessionId } })];
			_resumeFromQa_decorators = [Remote({ resources: { session: (request) => request.sessionId } })];
			_followTtsStatus_decorators = [Remote({ mode: "stream" })];
			_synthesizeBeat_decorators = [Remote({
				mode: "stream",
				resources: { session: (request) => request.sessionId }
			})];
			__esDecorate(this, null, _startCourse_decorators, {
				kind: "method",
				name: "startCourse",
				static: false,
				private: false,
				access: {
					has: (obj) => "startCourse" in obj,
					get: (obj) => obj.startCourse
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _abortCourse_decorators, {
				kind: "method",
				name: "abortCourse",
				static: false,
				private: false,
				access: {
					has: (obj) => "abortCourse" in obj,
					get: (obj) => obj.abortCourse
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _submitCheckpoint_decorators, {
				kind: "method",
				name: "submitCheckpoint",
				static: false,
				private: false,
				access: {
					has: (obj) => "submitCheckpoint" in obj,
					get: (obj) => obj.submitCheckpoint
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _skipCheckpoint_decorators, {
				kind: "method",
				name: "skipCheckpoint",
				static: false,
				private: false,
				access: {
					has: (obj) => "skipCheckpoint" in obj,
					get: (obj) => obj.skipCheckpoint
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _raiseHand_decorators, {
				kind: "method",
				name: "raiseHand",
				static: false,
				private: false,
				access: {
					has: (obj) => "raiseHand" in obj,
					get: (obj) => obj.raiseHand
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _resumeFromQa_decorators, {
				kind: "method",
				name: "resumeFromQa",
				static: false,
				private: false,
				access: {
					has: (obj) => "resumeFromQa" in obj,
					get: (obj) => obj.resumeFromQa
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _followTtsStatus_decorators, {
				kind: "method",
				name: "followTtsStatus",
				static: false,
				private: false,
				access: {
					has: (obj) => "followTtsStatus" in obj,
					get: (obj) => obj.followTtsStatus
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _synthesizeBeat_decorators, {
				kind: "method",
				name: "synthesizeBeat",
				static: false,
				private: false,
				access: {
					has: (obj) => "synthesizeBeat" in obj,
					get: (obj) => obj.synthesizeBeat
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			if (_metadata) Object.defineProperty(this, Symbol.metadata, {
				enumerable: true,
				configurable: true,
				writable: true,
				value: _metadata
			});
		}
		static inject = ["course", "sessions"];
		ownerCtx = __runInitializers(this, _instanceExtraInitializers);
		/** @param ctx - Host Cordis context carrying `course` and `sessions`. */
		constructor(ctx) {
			super(ctx, "courseRemote", { namespace: "course" });
			this.ownerCtx = ctx;
		}
		/**
		* Enter `PLANNING` from `IDLE` for a live Session.
		* @param request - target Session and course topic metadata.
		* @returns committed transition summary.
		*/
		startCourse(request) {
			return Promise.resolve().then(() => {
				const session = this.requireSession(request.sessionId);
				try {
					const result = this.requireCourse().startPlanning(session, {
						topic: request.topic,
						...request.outlineGoal === void 0 ? {} : { outlineGoal: request.outlineGoal },
						...request.targetLevel === void 0 ? {} : { targetLevel: request.targetLevel }
					});
					const agent = this.ctx.get("agents")?.get(session.id);
					if (agent !== void 0 && agent.status === "idle") agent.followup(createUserMessage({
						content: [{
							type: "text",
							text: `[Course requested] Prepare and teach an interactive course on: ${request.topic.trim()}`
						}],
						source: {
							kind: "course",
							reason: "course-start"
						}
					}));
					return transitionSummary(result);
				} catch (error) {
					mapCourseFailure(error);
				}
			});
		}
		/**
		* Abort an active course from `PLANNING`, `TEACHING`, `CHECKPOINT`, or `PAUSED_QA` back to `IDLE`.
		* @param request - target Session and abort reason.
		* @returns committed transition summary.
		*/
		abortCourse(request) {
			return Promise.resolve().then(() => {
				const session = this.requireSession(request.sessionId);
				try {
					return transitionSummary(this.requireCourse().abortCourse(session, request.reason));
				} catch (error) {
					mapCourseFailure(error);
				}
			});
		}
		/**
		* Submit a learner's answer to the active checkpoint and resume `TEACHING`.
		* @param request - target Session, checkpoint id, answer text, and elapsed time.
		* @returns committed transition summary.
		*/
		async submitCheckpoint(request) {
			const session = this.requireSession(request.sessionId);
			try {
				return transitionSummary(await this.requireCourse().submitCheckpoint(session, {
					checkpointId: request.checkpointId,
					answer: request.answer,
					elapsedMs: request.elapsedMs
				}));
			} catch (error) {
				mapCourseFailure(error);
			}
		}
		/**
		* Skip the active checkpoint (when `allowSkip` is true) and resume `TEACHING`.
		* @param request - target Session, checkpoint id, and optional skip reason.
		* @returns committed transition summary.
		*/
		async skipCheckpoint(request) {
			const session = this.requireSession(request.sessionId);
			try {
				return transitionSummary(await this.requireCourse().skipCheckpoint(session, {
					checkpointId: request.checkpointId,
					...request.reason === void 0 ? {} : { reason: request.reason }
				}));
			} catch (error) {
				mapCourseFailure(error);
			}
		}
		/**
		* Pause the main course into `PAUSED_QA`, fork an isolated Q&A side Session, and
		* enqueue the circled stage context as the child Session's opening question.
		* @param request - target Session, circled anchor, optional question, live sim params, and audio offset.
		* @param signal - Client cancellation signal.
		* @returns forked Q&A child Session id, committed phase, and serialized context.
		*/
		async raiseHand(request, signal) {
			signal.throwIfAborted();
			const session = this.requireSession(request.sessionId);
			try {
				const result = await this.requireCourse().raiseHand(session, {
					anchor: request.anchor,
					...request.question === void 0 ? {} : { question: request.question },
					...request.simParamsSnapshot === void 0 ? {} : { simParamsSnapshot: request.simParamsSnapshot },
					audioOffsetMs: request.audioOffsetMs,
					signal
				});
				const activeQa = result.state.activeQa;
				if (activeQa === null) throw new RemoteError("course/fork-failed", "raiseHand completed without active Q&A state", { reason: "missing-active-qa" });
				return {
					qaSessionId: activeQa.qaSessionId,
					phase: result.nextPhase,
					serializedContext: activeQa.serializedContext ?? ""
				};
			} catch (error) {
				mapCourseFailure(error);
			}
		}
		/**
		* Return from `PAUSED_QA` to the captured return phase (`TEACHING` or `CHECKPOINT`)
		* without writing Q&A child dialogue into the main course timeline.
		* @param request - target Session, active Q&A child Session id, and optional brief summary note.
		* @returns committed transition summary.
		*/
		async resumeFromQa(request) {
			const session = this.requireSession(request.sessionId);
			try {
				return transitionSummary(await this.requireCourse().resumeFromQa(session, {
					qaSessionId: request.qaSessionId,
					...request.summaryNote === void 0 ? {} : { summaryNote: request.summaryNote }
				}));
			} catch (error) {
				mapCourseFailure(error);
			}
		}
		/**
		* Stream Host speech-synthesis availability and voice metadata so the Client can
		* indicate cloud readiness, missing DeepSeek credentials, or local fallback mode.
		* @param signal - Client observation lifetime.
		* @returns current status followed by each distinct change.
		*/
		async *followTtsStatus(signal) {
			yield* followHostTtsStatus(this.ownerCtx, signal);
		}
		/**
		* Synthesize one committed course beat into 200ms frames of 16-bit mono PCM.
		* The Host verifies that `beatId` belongs to the target Session's committed course
		* beats so browser Clients cannot synthesize arbitrary unlogged text.
		* @param request - target Session id, committed `beatId`, and optional voice override.
		* @param signal - Client cancellation signal aborting upstream synthesis immediately.
		* @returns whole-sample PCM frames in playback order.
		*/
		async *synthesizeBeat(request, signal) {
			signal.throwIfAborted();
			const session = this.requireSession(request.sessionId);
			const beat = this.requireCourse().getState(session).beats.findLast((entry) => entry.beatId === request.beatId);
			if (beat === void 0) throw new RemoteError("course/beat-not-found", `Session "${request.sessionId}" has no committed course beat "${request.beatId}"`, {
				beatId: request.beatId,
				reason: "beat-not-found"
			});
			try {
				yield* streamHostBeatPcmFrames(this.ownerCtx, {
					text: beat.spokenScript,
					...request.voice === void 0 ? {} : { voice: request.voice }
				}, signal);
			} catch (error) {
				signal.throwIfAborted();
				if (error instanceof CourseError) mapCourseFailure(error);
				throw synthesisFailure(error);
			}
		}
		requireCourse() {
			const course = this.ctx.get("course");
			if (course === void 0) throw new RemoteError("course/invalid-transition", "course service is unavailable", {
				code: "COURSE_INVALID_TRANSITION",
				reason: "course-service-unavailable"
			});
			return course;
		}
		requireSession(sessionId) {
			const session = this.ctx.sessions.get(sessionId);
			if (session === void 0) throw new RemoteError("session/not-found", `session "${sessionId}" not found`, { sessionId });
			return session;
		}
	};
})();
//#endregion
//#region lib/types/sim-protocol.js
/**
* Shared `dsh-course-sim/v1` sandboxed iframe protocol: constants, Zod v4 schemas,
* four-layer Host message validator, and CSP + `window.DshSim` document wrapper.
* @module @deepseek-ai/dsh-course/sim-protocol
*/
/** Wire protocol identifier carried on every simulation message. */
const SIM_PROTOCOL = "dsh-course-sim/v1";
/** Required protocol markers verified on Host `stage_mount_sim.html_bundle` inputs. */
const SIM_HTML_REQUIRED_KEYWORDS = [SIM_PROTOCOL, "INIT_ACK"];
/**
* Verify that an HTML bundle passed to `stage_mount_sim` declares the
* `dsh-course-sim/v1` protocol and handles the `INIT_ACK` (`SIM_INIT_ACK`)
* handshake. Returns a self-correction error message when any keyword is absent.
* @param htmlBundle - raw `html_bundle` submitted by the model.
* @returns validation status with missing keywords and fix instructions on failure.
*/
function validateSimHtmlBundleProtocol(htmlBundle) {
	if (htmlBundle.includes("DshSim")) return { ok: true };
	const missing = SIM_HTML_REQUIRED_KEYWORDS.filter((keyword) => !htmlBundle.includes(keyword));
	if (missing.length === 0) return { ok: true };
	return {
		ok: false,
		missing,
		message: `stage_mount_sim rejected html_bundle: missing required ${SIM_PROTOCOL} handshake keyword(s): ${missing.map((token) => `"${token}"`).join(", ")}. Ensure the simulation bundle uses window.DshSim or implements the dsh-course-sim/v1 handshake (listening for HOST_INIT, binding ev.ports[0], and sending { protocol: "dsh-course-sim/v1", simId, nonce, seq, type: "SIM_INIT_ACK", appliedParams }) and retry stage_mount_sim with a compliant html_bundle.`
	};
}
[
	"default-src 'none'",
	"script-src 'unsafe-inline'",
	"style-src 'unsafe-inline'",
	"img-src data: blob:",
	"font-src data:",
	"connect-src 'none'",
	"object-src 'none'",
	"base-uri 'none'",
	"form-action 'none'"
].join("; ") + "";
const finiteNoNegZeroSchema = z$1.number().refine((value) => Number.isFinite(value) && !Object.is(value, -0), { message: "number must be finite and not -0" });
const simParamValueSchema = z$1.union([
	finiteNoNegZeroSchema,
	z$1.boolean(),
	z$1.string()
]);
const simParamMapSchema = z$1.record(z$1.string(), simParamValueSchema);
const simReadoutMapSchema = z$1.record(z$1.string(), z$1.union([finiteNoNegZeroSchema, z$1.string()]));
const baseEnvelopeShape = {
	protocol: z$1.literal(SIM_PROTOCOL),
	simId: z$1.string().min(1),
	nonce: z$1.string().min(1),
	seq: z$1.number().int().min(0)
};
z$1.discriminatedUnion("type", [
	z$1.object({
		...baseEnvelopeShape,
		type: z$1.literal("SIM_READY"),
		capabilities: z$1.object({
			renderer: z$1.enum(["canvas", "svg"]),
			supportsStep: z$1.boolean()
		})
	}),
	z$1.object({
		...baseEnvelopeShape,
		type: z$1.literal("SIM_INIT_ACK"),
		appliedParams: simParamMapSchema
	}),
	z$1.object({
		...baseEnvelopeShape,
		type: z$1.literal("PARAM_CHANGE"),
		params: simParamMapSchema,
		source: z$1.literal("canvas-interaction")
	}),
	z$1.object({
		...baseEnvelopeShape,
		type: z$1.literal("TELEMETRY_SNAPSHOT"),
		requestId: z$1.string().min(1).optional(),
		params: simParamMapSchema,
		readouts: simReadoutMapSchema
	}),
	z$1.object({
		...baseEnvelopeShape,
		type: z$1.literal("SIM_ERROR"),
		phase: z$1.enum(["boot", "runtime"]),
		message: z$1.string().min(1),
		fatal: z$1.boolean()
	}),
	z$1.object({
		...baseEnvelopeShape,
		type: z$1.literal("PONG"),
		sentAt: finiteNoNegZeroSchema
	})
]);
new TextEncoder();
//#endregion
//#region lib/types/tools.js
/**
* Registration of the course lifecycle and teaching tools on `ctx.tools`.
* All parameter and output schemas adhere strictly to `dsh-tools`'s enforced JSON Schema subset.
* @module @deepseek-ai/dsh-course/tools
*/
/** Lifecycle tool names gating `IDLE -> PLANNING -> TEACHING -> IDLE` transitions. */
const COURSE_LIFECYCLE_TOOL_NAMES = [
	"course_start_planning",
	"course_commit_outline",
	"course_complete"
];
/** Teaching-stage tool names unlocked exclusively during `TEACHING`. */
const COURSE_TEACHING_TOOL_NAMES = [
	"math_append_step",
	"code_apply_patch",
	"stage_mount_sim",
	"speak_beat",
	"checkpoint_prompt"
];
/** All tool names registered by `@deepseek-ai/dsh-course`. */
const COURSE_TOOL_NAMES = [...COURSE_LIFECYCLE_TOOL_NAMES, ...COURSE_TEACHING_TOOL_NAMES];
function requireSession(toolName, exec) {
	if (exec.agent === void 0) throw new ToolContextUnavailableError(`${toolName} requires an Agent-backed Session`);
	return exec.agent.session;
}
function assertAllowedPhase(toolName, service, session, expectedPhase) {
	if (session.header.origin === "side" || session.header.origin === "subagent") throw new CourseError(`tool "${toolName}" is forbidden inside a ${session.header.origin} session`, "COURSE_TOOL_FORBIDDEN_IN_STATE");
	const { phase } = service.getState(session);
	if (phase !== expectedPhase) throw new CourseError(`tool "${toolName}" is only allowed in phase "${expectedPhase}" (current phase: "${phase}")`, "COURSE_TOOL_FORBIDDEN_IN_STATE");
}
function formatAdvisorySuffix(advisories) {
	if (advisories === void 0 || advisories.length === 0) return "";
	return `\n[Advisory] ${advisories.join(" ")}`;
}
/**
* Register all course lifecycle and teaching tools on `ctx.tools` within one composite Cordis effect.
* Disposing the returned function or unloading the fiber removes every tool atomically.
* @param ctx - owning plugin context.
* @param service - authoritative {@link CourseService} instance.
* @returns disposer that unregisters all course tools.
*/
function registerCourseTools(ctx, service) {
	function visualAdvisoriesAfterMutation(state, extra = []) {
		return [...collectConsecutiveVisualAdvisories(state.unspokenVisualCount ?? 0), ...extra];
	}
	const courseStartPlanning = defineTool({
		name: "course_start_planning",
		host: "independent",
		description: "Enter course PLANNING phase from IDLE for a requested topic. Records the topic, learning goal, target level, and estimated beat count before verification.",
		parameters: {
			topic: {
				type: "string",
				required: true,
				description: "Topic of the interactive course to prepare."
			},
			outline_goal: {
				type: "string",
				description: "Concise learning objectives the learner should master by the end of the lesson."
			},
			target_level: {
				type: "string",
				description: "Target audience background or difficulty level (e.g. \"high-school\", \"undergraduate\")."
			},
			planned_beats_count: {
				type: "integer",
				description: "Estimated number of teaching beats (>= 1) planned for the lesson."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					ok: {
						type: "boolean",
						required: true
					},
					state: {
						type: "string",
						const: "PLANNING",
						required: true
					},
					topic: {
						type: "string",
						required: true
					},
					planned_beats_count: { type: "integer" }
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `Course planning started for "${value.topic}" (state: PLANNING${value.planned_beats_count === void 0 ? "" : `, planned beats: ${value.planned_beats_count}`}). Verify formulas, code, and simulation HTML before calling course_commit_outline.`
			}],
			presentationMeta: (_args, value) => ({
				courseTool: "course_start_planning",
				topic: value.topic,
				...value.planned_beats_count === void 0 ? {} : { plannedBeatsCount: value.planned_beats_count }
			})
		},
		isConcurrencySafe: () => false,
		execute(args, exec) {
			const session = requireSession("course_start_planning", exec);
			assertAllowedPhase("course_start_planning", service, session, "IDLE");
			const result = service.startPlanning(session, {
				topic: args.topic,
				...args.outline_goal === void 0 ? {} : { outlineGoal: args.outline_goal },
				...args.target_level === void 0 ? {} : { targetLevel: args.target_level },
				...args.planned_beats_count === void 0 ? {} : { plannedBeatsCount: args.planned_beats_count }
			});
			const plannedBeats = result.state.planningBeatsCount;
			return Promise.resolve({
				ok: true,
				state: "PLANNING",
				topic: result.state.planningTopic ?? args.topic.trim(),
				...plannedBeats === null || plannedBeats === void 0 ? {} : { planned_beats_count: plannedBeats }
			});
		},
		presentCall: (args) => ({
			card: "generic",
			title: `Start course planning: ${args.topic}`,
			kind: "other",
			rawInput: args.topic
		})
	});
	const courseCommitOutline = defineTool({
		name: "course_commit_outline",
		host: "independent",
		description: "Commit the verified lesson outline and artifacts during PLANNING, transitioning PLANNING -> TEACHING and unlocking the 5 teaching stage tools.",
		parameters: {
			course_id: {
				type: "string",
				description: "Optional stable course identifier; generated automatically when omitted."
			},
			title: {
				type: "string",
				required: true,
				description: "Lesson title displayed on the Course Stage header."
			},
			beats_count: {
				type: "integer",
				required: true,
				description: "Total planned number of teaching beats (>= 1)."
			},
			verified_artifacts: {
				type: "array",
				description: "List of math, code, or simulation artifacts verified during PLANNING.",
				items: {
					type: "object",
					additionalProperties: false,
					properties: {
						kind: {
							type: "string",
							required: true,
							enum: [
								"math",
								"code",
								"sim"
							],
							description: "Course stage pane for the verified artifact."
						},
						label: {
							type: "string",
							required: true,
							description: "Short artifact identifier or title."
						},
						summary: {
							type: "string",
							description: "Brief verification result (e.g. checked formula identity or script output)."
						}
					}
				}
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					ok: {
						type: "boolean",
						required: true
					},
					state: {
						type: "string",
						const: "TEACHING",
						required: true
					},
					course_id: {
						type: "string",
						required: true
					},
					title: {
						type: "string",
						required: true
					},
					beats_count: {
						type: "integer",
						required: true
					},
					verified_artifacts_count: {
						type: "integer",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `Course outline "${value.title}" committed (${value.beats_count} beats, ${value.verified_artifacts_count} verified artifacts). Teaching tools are now unlocked.`
			}],
			presentationMeta: (_args, value) => ({
				courseTool: "course_commit_outline",
				courseId: value.course_id,
				title: value.title,
				beatsCount: value.beats_count,
				verifiedArtifactsCount: value.verified_artifacts_count
			})
		},
		isConcurrencySafe: () => false,
		execute(args, exec) {
			const session = requireSession("course_commit_outline", exec);
			assertAllowedPhase("course_commit_outline", service, session, "PLANNING");
			const verifiedArtifacts = args.verified_artifacts?.map((artifact, index) => {
				const label = requireNonEmptyString(artifact.label, `verified_artifacts[${index}].label`);
				return {
					kind: artifact.kind,
					label,
					...artifact.summary === void 0 ? {} : { summary: artifact.summary.trim() }
				};
			});
			const courseId = args.course_id !== void 0 && args.course_id.trim().length > 0 ? args.course_id : `course-${randomUUID().slice(0, 8)}`;
			const outline = service.commitOutline(session, {
				courseId,
				title: args.title,
				beatsCount: args.beats_count,
				...verifiedArtifacts === void 0 ? {} : { verifiedArtifacts }
			}).state.outline;
			return Promise.resolve({
				ok: true,
				state: "TEACHING",
				course_id: outline?.courseId ?? courseId.trim(),
				title: outline?.title ?? args.title.trim(),
				beats_count: outline?.beatsCount ?? args.beats_count,
				verified_artifacts_count: outline?.verifiedArtifacts.length ?? 0
			});
		},
		presentCall: (args) => ({
			card: "generic",
			title: `Commit course outline: ${args.title}`,
			kind: "other",
			rawInput: `${args.title} (${args.beats_count} beats)`
		})
	});
	const courseComplete = defineTool({
		name: "course_complete",
		host: "independent",
		description: "Conclude the active interactive course during TEACHING with a summary, transitioning TEACHING -> IDLE.",
		parameters: { summary: {
			type: "string",
			required: true,
			description: "Concise recap of key concepts, takeaways, and next practice suggestions."
		} },
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					ok: {
						type: "boolean",
						required: true
					},
					state: {
						type: "string",
						const: "IDLE",
						required: true
					},
					summary: {
						type: "string",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `Course completed (state: IDLE). Summary: ${value.summary}`
			}],
			presentationMeta: (_args, value) => ({
				courseTool: "course_complete",
				summary: value.summary
			})
		},
		isConcurrencySafe: () => false,
		execute(args, exec) {
			const session = requireSession("course_complete", exec);
			assertAllowedPhase("course_complete", service, session, "TEACHING");
			const summary = requireNonEmptyString(args.summary, "summary");
			const result = service.completeCourse(session, summary);
			return Promise.resolve({
				ok: true,
				state: "IDLE",
				summary: result.state.lastSummary ?? summary
			});
		},
		presentCall: (args) => ({
			card: "generic",
			title: "Complete course",
			kind: "other",
			rawInput: args.summary
		})
	});
	const mathAppendStep = defineTool({
		name: "math_append_step",
		host: "independent",
		description: "Append one KaTeX derivation step to the Math Board during TEACHING. Keep latex strictly symbolic (no surrounding $ or $$ delimiters); put spoken explanation in speak_beat.",
		parameters: {
			beat_id: {
				type: "string",
				required: true,
				description: "Teaching beat identifier aligning this step with speak_beat."
			},
			step_id: {
				type: "string",
				required: true,
				description: "Unique step identifier on the current Math Board (e.g. \"step-1\")."
			},
			latex: {
				type: "string",
				required: true,
				description: "Rigorous LaTeX expression without outer $ or $$ delimiters."
			},
			label: {
				type: "string",
				description: "Short step title or derivation justification (e.g. \"Differentiate both sides\")."
			},
			display_mode: {
				type: "boolean",
				default: true,
				description: "True for centered display equation block; false for inline math."
			},
			highlight: {
				type: "boolean",
				default: true,
				description: "Whether to immediately focus and highlight this step."
			},
			derived_from: {
				type: "array",
				items: { type: "string" },
				description: "Optional list of earlier step_id values this step derives from."
			},
			clear_board: {
				type: "boolean",
				default: false,
				description: "Set true to clear existing Math Board steps before appending this step."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					ok: {
						type: "boolean",
						required: true
					},
					step_id: {
						type: "string",
						required: true
					},
					step_index: {
						type: "integer",
						required: true
					},
					total_steps: {
						type: "integer",
						required: true
					},
					advisories: {
						type: "array",
						items: { type: "string" }
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `Math step "${value.step_id}" appended (index ${value.step_index}, total ${value.total_steps}).${formatAdvisorySuffix(value.advisories)}`
			}],
			presentationMeta: (args, value) => ({
				courseTool: "math_append_step",
				beatId: args.beat_id,
				stepId: value.step_id,
				stepIndex: value.step_index,
				totalSteps: value.total_steps
			})
		},
		isConcurrencySafe: () => false,
		execute(args, exec) {
			const session = requireSession("math_append_step", exec);
			assertAllowedPhase("math_append_step", service, session, "TEACHING");
			const result = service.applyMathStep(session, {
				beatId: args.beat_id,
				stepId: args.step_id,
				latex: args.latex,
				...args.label === void 0 ? {} : { label: args.label },
				...args.display_mode === void 0 ? {} : { displayMode: args.display_mode },
				...args.highlight === void 0 ? {} : { highlight: args.highlight },
				...args.derived_from === void 0 ? {} : { derivedFrom: args.derived_from },
				...args.clear_board === void 0 ? {} : { clearBoard: args.clear_board }
			});
			const steps = result.state.math.steps;
			const advisories = visualAdvisoriesAfterMutation(result.state);
			return Promise.resolve({
				ok: true,
				step_id: args.step_id.trim(),
				step_index: steps.length - 1,
				total_steps: steps.length,
				...advisories.length === 0 ? {} : { advisories: [...advisories] }
			});
		},
		presentCall: (args) => ({
			card: "generic",
			title: args.label ? `Math step: ${args.label}` : `Math step: ${args.step_id}`,
			kind: "other",
			rawInput: args.latex
		})
	});
	const codeApplyPatch = defineTool({
		name: "code_apply_patch",
		host: "independent",
		description: "Initialize or incrementally patch a code buffer on the Code Stage during TEACHING, with optional 1-based line highlights and verified execution output.",
		parameters: {
			beat_id: {
				type: "string",
				required: true,
				description: "Teaching beat identifier."
			},
			file_path: {
				type: "string",
				required: true,
				description: "Logical file name or relative path on the Code Stage (e.g. \"main.py\")."
			},
			language: {
				type: "string",
				required: true,
				description: "Language identifier for Code Stage highlighting (e.g. \"python\", \"typescript\", \"cpp\")."
			},
			mode: {
				type: "string",
				required: true,
				enum: ["replace", "hunks"],
				description: "\"replace\" writes full_content; \"hunks\" applies non-overlapping 1-based line hunks."
			},
			base_revision: {
				type: "integer",
				description: "Optional optimistic concurrency revision; mismatches fail with COURSE_PATCH_CONFLICT."
			},
			full_content: {
				type: "string",
				description: "Complete file content, required when mode is \"replace\"."
			},
			hunks: {
				type: "array",
				description: "Ordered non-overlapping 1-based line edits, required when mode is \"hunks\".",
				items: {
					type: "object",
					additionalProperties: false,
					properties: {
						start_line: {
							type: "integer",
							required: true,
							description: "1-based start line (may equal line_count + 1 to append)."
						},
						delete_count: {
							type: "integer",
							required: true,
							description: "Number of existing lines deleted starting at start_line (>= 0)."
						},
						insert_lines: {
							type: "array",
							required: true,
							items: { type: "string" },
							description: "Lines inserted at start_line."
						},
						annotation: {
							type: "string",
							description: "Short teaching annotation anchored to this hunk."
						}
					}
				}
			},
			highlight_lines: {
				type: "array",
				items: { type: "integer" },
				description: "1-based line numbers to highlight for the current explanation."
			},
			run_output: {
				type: "object",
				additionalProperties: false,
				description: "Optional sandbox execution output to display beside the code.",
				properties: {
					command: {
						type: "string",
						description: "Executed command string."
					},
					stdout: {
						type: "string",
						required: true,
						description: "Captured standard output."
					},
					stderr: {
						type: "string",
						required: true,
						description: "Captured standard error."
					},
					exit_code: {
						type: "integer",
						required: true,
						description: "Process exit code (0 on success)."
					}
				}
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					ok: {
						type: "boolean",
						required: true
					},
					file_path: {
						type: "string",
						required: true
					},
					revision: {
						type: "integer",
						required: true
					},
					line_count: {
						type: "integer",
						required: true
					},
					changed_lines: {
						type: "array",
						required: true,
						items: { type: "integer" }
					},
					advisories: {
						type: "array",
						items: { type: "string" }
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `Code buffer "${value.file_path}" updated to rev ${value.revision} (${value.line_count} lines).${formatAdvisorySuffix(value.advisories)}`
			}],
			presentationMeta: (args, value) => ({
				courseTool: "code_apply_patch",
				beatId: args.beat_id,
				filePath: value.file_path,
				revision: value.revision,
				changedLines: value.changed_lines
			})
		},
		isConcurrencySafe: () => false,
		execute(args, exec) {
			const session = requireSession("code_apply_patch", exec);
			assertAllowedPhase("code_apply_patch", service, session, "TEACHING");
			const hunks = args.hunks?.map((hunk) => ({
				start_line: hunk.start_line,
				delete_count: hunk.delete_count,
				insert_lines: hunk.insert_lines,
				...hunk.annotation === void 0 ? {} : { annotation: hunk.annotation }
			}));
			const runOutput = args.run_output === void 0 ? void 0 : {
				...args.run_output.command === void 0 ? {} : { command: args.run_output.command },
				stdout: args.run_output.stdout,
				stderr: args.run_output.stderr,
				exit_code: args.run_output.exit_code
			};
			const result = service.applyCodePatch(session, {
				beatId: args.beat_id,
				filePath: args.file_path,
				language: args.language,
				mode: args.mode,
				...args.base_revision === void 0 ? {} : { baseRevision: args.base_revision },
				...args.full_content === void 0 ? {} : { fullContent: args.full_content },
				...hunks === void 0 ? {} : { hunks },
				...args.highlight_lines === void 0 ? {} : { highlightLines: args.highlight_lines },
				...runOutput === void 0 ? {} : { runOutput }
			});
			const normalizedPath = args.file_path.trim();
			const file = result.state.code.files[normalizedPath];
			const lineCount = file === void 0 || file.content.length === 0 ? 0 : file.content.split("\n").length;
			const advisories = visualAdvisoriesAfterMutation(result.state);
			return Promise.resolve({
				ok: true,
				file_path: normalizedPath,
				revision: file?.revision ?? 1,
				line_count: lineCount,
				changed_lines: [...result.changedLines ?? []],
				...advisories.length === 0 ? {} : { advisories: [...advisories] }
			});
		},
		presentCall: (args) => ({
			card: "generic",
			title: `Code ${args.mode}: ${args.file_path}`,
			kind: "edit",
			rawInput: args.file_path
		})
	});
	const stageMountSim = defineTool({
		name: "stage_mount_sim",
		host: "independent",
		description: "Mount a self-contained Canvas or SVG interactive simulation onto the Interactive Sim stage during TEACHING, along with bidirectional parameter controls synced over postMessage.",
		parameters: {
			beat_id: {
				type: "string",
				required: true,
				description: "Teaching beat identifier."
			},
			sim_id: {
				type: "string",
				required: true,
				description: "Simulation identifier; remounting the same sim_id recreates the sandboxed iframe."
			},
			title: {
				type: "string",
				required: true,
				description: "Simulation panel title."
			},
			renderer: {
				type: "string",
				required: true,
				enum: ["canvas", "svg"],
				description: "Primary rendering surface of the simulation."
			},
			html_bundle: {
				type: "string",
				required: true,
				description: "Self-contained HTML/JS/CSS simulation bundle (no external network requests)."
			},
			controls: {
				type: "array",
				required: true,
				description: "Host-rendered interactive parameter controls synchronized with the simulation.",
				items: { oneOf: [
					{
						type: "object",
						additionalProperties: false,
						properties: {
							kind: {
								type: "string",
								const: "slider",
								required: true
							},
							name: {
								type: "string",
								required: true,
								description: "Parameter key."
							},
							label: {
								type: "string",
								required: true,
								description: "Control label."
							},
							unit: {
								type: "string",
								description: "Optional physical unit."
							},
							min: {
								type: "number",
								required: true
							},
							max: {
								type: "number",
								required: true
							},
							step: {
								type: "number",
								required: true
							},
							default_value: {
								type: "number",
								required: true
							}
						}
					},
					{
						type: "object",
						additionalProperties: false,
						properties: {
							kind: {
								type: "string",
								const: "toggle",
								required: true
							},
							name: {
								type: "string",
								required: true
							},
							label: {
								type: "string",
								required: true
							},
							default_value: {
								type: "boolean",
								required: true
							}
						}
					},
					{
						type: "object",
						additionalProperties: false,
						properties: {
							kind: {
								type: "string",
								const: "select",
								required: true
							},
							name: {
								type: "string",
								required: true
							},
							label: {
								type: "string",
								required: true
							},
							options: {
								type: "array",
								required: true,
								items: { type: "string" }
							},
							default_value: {
								type: "string",
								required: true
							}
						}
					}
				] }
			},
			auto_play: {
				type: "boolean",
				default: true,
				description: "Whether to start animation immediately after iframe handshake."
			},
			aspect_ratio: {
				type: "string",
				enum: [
					"16:9",
					"4:3",
					"1:1"
				],
				default: "16:9",
				description: "Recommended simulation viewport aspect ratio."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					ok: {
						type: "boolean",
						required: true
					},
					sim_id: {
						type: "string",
						required: true
					},
					control_names: {
						type: "array",
						required: true,
						items: { type: "string" }
					},
					bundle_bytes: {
						type: "integer",
						required: true
					},
					advisories: {
						type: "array",
						items: { type: "string" }
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `Simulation "${value.sim_id}" mounted (${value.bundle_bytes} bytes, controls: ${value.control_names.join(", ") || "none"}).${formatAdvisorySuffix(value.advisories)}`
			}],
			presentationMeta: (args, value) => ({
				courseTool: "stage_mount_sim",
				beatId: args.beat_id,
				simId: value.sim_id,
				title: args.title,
				controlNames: value.control_names
			})
		},
		isConcurrencySafe: () => false,
		execute(args, exec) {
			const session = requireSession("stage_mount_sim", exec);
			assertAllowedPhase("stage_mount_sim", service, session, "TEACHING");
			const protocolCheck = validateSimHtmlBundleProtocol(args.html_bundle);
			if (!protocolCheck.ok) throw new CourseError(protocolCheck.message, "COURSE_INVALID_INPUT");
			const controls = args.controls.map((control) => {
				if (control.kind === "slider") return {
					kind: "slider",
					name: control.name,
					label: control.label,
					...control.unit === void 0 ? {} : { unit: control.unit },
					min: control.min,
					max: control.max,
					step: control.step,
					default_value: control.default_value
				};
				if (control.kind === "toggle") return {
					kind: "toggle",
					name: control.name,
					label: control.label,
					default_value: control.default_value
				};
				return {
					kind: "select",
					name: control.name,
					label: control.label,
					options: control.options,
					default_value: control.default_value
				};
			});
			const result = service.mountSim(session, {
				beatId: args.beat_id,
				simId: args.sim_id,
				title: args.title,
				renderer: args.renderer,
				htmlBundle: args.html_bundle,
				controls,
				...args.auto_play === void 0 ? {} : { autoPlay: args.auto_play },
				...args.aspect_ratio === void 0 ? {} : { aspectRatio: args.aspect_ratio }
			});
			const bundleBytes = result.bundleBytes ?? Buffer.byteLength(args.html_bundle, "utf8");
			const advisories = visualAdvisoriesAfterMutation(result.state, collectSimBundleAdvisories(bundleBytes));
			return Promise.resolve({
				ok: true,
				sim_id: args.sim_id.trim(),
				control_names: controls.map((control) => control.name.trim()),
				bundle_bytes: bundleBytes,
				...advisories.length === 0 ? {} : { advisories: [...advisories] }
			});
		},
		presentCall: (args) => ({
			card: "generic",
			title: `Mount simulation: ${args.title}`,
			kind: "other",
			rawInput: args.sim_id
		})
	});
	const speakBeat = defineTool({
		name: "speak_beat",
		host: "independent",
		description: "Emit the pure spoken Chinese narration for one teaching beat during TEACHING. spoken_script must contain natural spoken words only—no LaTeX ($ or \\commands), Markdown code, or HTML tags.",
		parameters: {
			beat_id: {
				type: "string",
				required: true,
				description: "Beat identifier matching visual stage updates in this beat."
			},
			spoken_script: {
				type: "string",
				required: true,
				description: "Pure spoken Chinese narration without LaTeX commands, Markdown syntax, or raw code tokens."
			},
			sync_target: {
				type: "object",
				additionalProperties: false,
				description: "Optional visual focus target synchronized when this beat plays.",
				properties: {
					pane: {
						type: "string",
						required: true,
						enum: [
							"math",
							"code",
							"sim"
						],
						description: "Stage pane to focus."
					},
					math_step_id: {
						type: "string",
						description: "Math step_id to highlight when pane is \"math\"."
					},
					code_lines: {
						type: "array",
						items: { type: "integer" },
						description: "1-based code lines to highlight when pane is \"code\"."
					},
					sim_id: {
						type: "string",
						description: "Simulation id to focus when pane is \"sim\"."
					}
				}
			},
			speech_rate: {
				type: "number",
				default: 1,
				description: "Relative speech rate multiplier (runtime range [0.7, 1.5])."
			},
			pause_after_ms: {
				type: "integer",
				default: 300,
				description: "Pause duration after this beat in milliseconds (runtime range [0, 3000])."
			},
			prefetch_hint: {
				type: "string",
				description: "Optional brief hint of the next beat for client prefetch display."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					ok: {
						type: "boolean",
						required: true
					},
					beat_id: {
						type: "string",
						required: true
					},
					beat_seq: {
						type: "integer",
						required: true
					},
					char_count: {
						type: "integer",
						required: true
					},
					advisories: {
						type: "array",
						items: { type: "string" }
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `Beat "${value.beat_id}" queued (#${value.beat_seq}, ${value.char_count} chars).${formatAdvisorySuffix(value.advisories)}`
			}],
			presentationMeta: (_args, value) => ({
				courseTool: "speak_beat",
				beatId: value.beat_id,
				beatSeq: value.beat_seq,
				charCount: value.char_count
			})
		},
		isConcurrencySafe: () => false,
		execute(args, exec) {
			const session = requireSession("speak_beat", exec);
			assertAllowedPhase("speak_beat", service, session, "TEACHING");
			const syncTarget = args.sync_target === void 0 ? void 0 : {
				pane: args.sync_target.pane,
				...args.sync_target.math_step_id === void 0 ? {} : { mathStepId: args.sync_target.math_step_id },
				...args.sync_target.code_lines === void 0 ? {} : { codeLines: args.sync_target.code_lines },
				...args.sync_target.sim_id === void 0 ? {} : { simId: args.sync_target.sim_id }
			};
			const result = service.speakBeat(session, {
				beatId: args.beat_id,
				spokenScript: args.spoken_script,
				...syncTarget === void 0 ? {} : { syncTarget },
				...args.speech_rate === void 0 ? {} : { speechRate: args.speech_rate },
				...args.pause_after_ms === void 0 ? {} : { pauseAfterMs: args.pause_after_ms },
				...args.prefetch_hint === void 0 ? {} : { prefetchHint: args.prefetch_hint }
			});
			const committed = result.state.beats.at(-1);
			const spokenText = committed?.spokenScript ?? args.spoken_script.trim();
			const advisories = collectSpokenScriptAdvisories(spokenText);
			return Promise.resolve({
				ok: true,
				beat_id: committed?.beatId ?? args.beat_id.trim(),
				beat_seq: committed?.beatSeq ?? result.state.beats.length,
				char_count: spokenText.length,
				...advisories.length === 0 ? {} : { advisories: [...advisories] }
			});
		},
		presentCall: (args) => ({
			card: "generic",
			title: `Speak beat: ${args.beat_id}`,
			kind: "other",
			rawInput: args.spoken_script
		})
	});
	const checkpointPrompt = defineTool({
		name: "checkpoint_prompt",
		host: "independent",
		description: "Open an interactive comprehension checkpoint during TEACHING. Transitions the course to CHECKPOINT and concludes the current turn until the student submits an answer or skips.",
		parameters: {
			beat_id: {
				type: "string",
				required: true,
				description: "Teaching beat identifier that triggered this checkpoint."
			},
			checkpoint_id: {
				type: "string",
				required: true,
				description: "Unique identifier for this checkpoint (e.g. \"cp-1\")."
			},
			kind: {
				type: "string",
				required: true,
				enum: [
					"single_choice",
					"short_answer",
					"predict_sim"
				],
				description: "Checkpoint interaction format."
			},
			question: {
				type: "string",
				required: true,
				description: "Prompt text shown to the student (Markdown and LaTeX allowed)."
			},
			spoken_prompt: {
				type: "string",
				description: "Optional pure spoken Chinese narration introducing the checkpoint."
			},
			options: {
				type: "array",
				description: "Selectable options, required (at least 2) when kind is \"single_choice\".",
				items: {
					type: "object",
					additionalProperties: false,
					properties: {
						id: {
							type: "string",
							required: true,
							description: "Option key (e.g. \"A\", \"B\")."
						},
						label: {
							type: "string",
							required: true,
							description: "Option display text."
						}
					}
				}
			},
			anchor: {
				type: "object",
				additionalProperties: false,
				description: "Optional stage anchor tied to this checkpoint.",
				properties: {
					pane: {
						type: "string",
						required: true,
						enum: [
							"math",
							"code",
							"sim"
						]
					},
					ref_id: {
						type: "string",
						description: "Referenced step_id, file_path, or sim_id."
					}
				}
			},
			allow_skip: {
				type: "boolean",
				default: true,
				description: "Whether the student may skip this checkpoint."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					ok: {
						type: "boolean",
						required: true
					},
					checkpoint_id: {
						type: "string",
						required: true
					},
					state: {
						type: "string",
						const: "CHECKPOINT",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `Checkpoint "${value.checkpoint_id}" opened; waiting for student response.`
			}],
			presentationMeta: (args, value) => ({
				courseTool: "checkpoint_prompt",
				beatId: args.beat_id,
				checkpointId: value.checkpoint_id,
				kind: args.kind
			})
		},
		isConcurrencySafe: () => false,
		execute(args, exec) {
			const session = requireSession("checkpoint_prompt", exec);
			assertAllowedPhase("checkpoint_prompt", service, session, "TEACHING");
			const anchor = args.anchor === void 0 ? void 0 : {
				pane: args.anchor.pane,
				...args.anchor.ref_id === void 0 ? {} : { refId: args.anchor.ref_id }
			};
			service.enterCheckpoint(session, {
				checkpointId: args.checkpoint_id,
				beatId: args.beat_id,
				kind: args.kind,
				question: args.question,
				...args.spoken_prompt === void 0 ? {} : { spokenPrompt: args.spoken_prompt },
				...args.options === void 0 ? {} : { options: args.options },
				...anchor === void 0 ? {} : { anchor },
				...args.allow_skip === void 0 ? {} : { allowSkip: args.allow_skip }
			});
			exec.concludeTurn();
			return Promise.resolve({
				ok: true,
				checkpoint_id: args.checkpoint_id.trim(),
				state: "CHECKPOINT"
			});
		},
		presentCall: (args) => ({
			card: "generic",
			title: `Checkpoint: ${args.checkpoint_id}`,
			kind: "other",
			rawInput: args.question
		})
	});
	return ctx.effect(function* () {
		yield ctx.tools.register(courseStartPlanning);
		yield ctx.tools.register(courseCommitOutline);
		yield ctx.tools.register(courseComplete);
		yield ctx.tools.register(mathAppendStep);
		yield ctx.tools.register(codeApplyPatch);
		yield ctx.tools.register(stageMountSim);
		yield ctx.tools.register(speakBeat);
		yield ctx.tools.register(checkpointPrompt);
	}, "course: tools");
}
//#endregion
//#region lib/types/index.js
/**
* Interactive course service (`ctx.course`): owns the per-Session explicit
* teaching state machine (`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT`),
* durable `plugin:course/state` records, Session projection, and five teaching tools.
* @module @deepseek-ai/dsh-course
*/
/**
* Cordis service (`ctx.course`) coordinating per-Session course state machines,
* durable `plugin:course/state` records, Session projections, and the five teaching tools.
*/
var CourseService = class extends Service {
	static inject = [
		"sessions",
		"sessionProjections",
		"tools"
	];
	static Config = z.object({
		maxLatexBytes: z.number().step(1).min(256).default(DEFAULT_COURSE_CONFIG.maxLatexBytes).description("Maximum UTF-8 byte length of a single Math Board LaTeX step."),
		maxCodeBytes: z.number().step(1).min(1024).default(DEFAULT_COURSE_CONFIG.maxCodeBytes).description("Maximum UTF-8 byte length of a single Code Stage file buffer."),
		maxSimBundleBytes: z.number().step(1).min(1024).default(DEFAULT_COURSE_CONFIG.maxSimBundleBytes).description("Maximum UTF-8 byte length of an Interactive Sim HTML bundle."),
		maxSpokenScriptChars: z.number().step(1).min(32).default(DEFAULT_COURSE_CONFIG.maxSpokenScriptChars).description("Maximum character count of a single spoken beat narration.")
	});
	projectionHandle;
	ownerCtx;
	sessionLocks = /* @__PURE__ */ new WeakMap();
	qaInterruptedSessions = /* @__PURE__ */ new WeakSet();
	config;
	/** Host TTS backend backed by optional `ctx.textToSpeech`. */
	ttsBackend;
	/**
	* @param ctx - owning Cordis context.
	* @param config - validated plugin limits; defaults to {@link DEFAULT_COURSE_CONFIG}.
	*/
	constructor(ctx, config = {}) {
		super(ctx, "course");
		this.ownerCtx = ctx;
		this.config = {
			maxLatexBytes: config.maxLatexBytes ?? DEFAULT_COURSE_CONFIG.maxLatexBytes,
			maxCodeBytes: config.maxCodeBytes ?? DEFAULT_COURSE_CONFIG.maxCodeBytes,
			maxSimBundleBytes: config.maxSimBundleBytes ?? DEFAULT_COURSE_CONFIG.maxSimBundleBytes,
			maxSpokenScriptChars: config.maxSpokenScriptChars ?? DEFAULT_COURSE_CONFIG.maxSpokenScriptChars
		};
		this.ttsBackend = createHostTextToSpeechBackend(ctx, this.config.maxSpokenScriptChars);
	}
	async [Service.init]() {
		this.projectionHandle = await this.ctx.sessionProjections.register(createCourseProjection());
		this.ctx.fiber.assertActive();
		registerCourseTools(this.ctx, this);
		this.ctx.inject(["systemPrompt"], (scope) => {
			registerCoursePrompts(scope, this);
		});
		this.ctx.inject(["skills"], (scope) => {
			registerCourseSkill(scope);
		});
		new CourseRemoteController(this.ownerCtx);
	}
	/**
	* Read the current projected course state of one Session.
	* Returns a fresh `IDLE` state before the Session has any course records.
	* @param session - live Session whose log is projected.
	* @returns immutable current {@link CourseState}.
	*/
	getState(session) {
		return this.projectionHandle?.stateOf(session) ?? createInitialCourseState();
	}
	/**
	* Execute one explicit state-machine transition and commit the resulting state
	* to the Session log as a `plugin:course/state` record.
	* @param session - target Session.
	* @param event - state-machine event to apply.
	* @returns transition result with previous/next phases and committed state.
	*/
	dispatch(session, event) {
		const projected = this.projectionHandle?.stateOf(session) ?? null;
		const result = transitionCourseState(projected ?? createInitialCourseState(), event, this.config);
		appendPluginRecord(session, COURSE_STATE_RECORD, {
			version: 2,
			eventType: event.type,
			state: compactCourseStateForRecord(projected, result.state)
		});
		return result;
	}
	/**
	* Enter `PLANNING` from `IDLE` for a new course topic.
	* @param session - target Session.
	* @param input - topic and optional planning goal/target level.
	* @returns committed transition result.
	*/
	startPlanning(session, input) {
		return this.dispatch(session, {
			type: "START_PLANNING",
			topic: input.topic,
			...input.outlineGoal === void 0 ? {} : { outlineGoal: input.outlineGoal },
			...input.targetLevel === void 0 ? {} : { targetLevel: input.targetLevel },
			...input.plannedBeatsCount === void 0 ? {} : { plannedBeatsCount: input.plannedBeatsCount }
		});
	}
	/**
	* Commit a verified outline and transition `PLANNING -> TEACHING`.
	* @param session - target Session.
	* @param input - verified course outline metadata.
	* @returns committed transition result.
	*/
	commitOutline(session, input) {
		return this.dispatch(session, {
			type: "COMMIT_OUTLINE",
			courseId: input.courseId,
			title: input.title,
			beatsCount: input.beatsCount,
			...input.verifiedArtifacts === void 0 ? {} : { verifiedArtifacts: input.verifiedArtifacts }
		});
	}
	/**
	* Append a KaTeX derivation step during `TEACHING`.
	* @param session - target Session.
	* @param payload - step parameters.
	* @returns committed transition result.
	*/
	applyMathStep(session, payload) {
		return this.dispatch(session, {
			type: "STAGE_MUTATION",
			tool: "math_append_step",
			payload
		});
	}
	/**
	* Apply a full replace or incremental hunk patch to the Code Stage during `TEACHING`.
	* @param session - target Session.
	* @param payload - code patch parameters.
	* @returns committed transition result including affected line numbers.
	*/
	applyCodePatch(session, payload) {
		return this.dispatch(session, {
			type: "STAGE_MUTATION",
			tool: "code_apply_patch",
			payload
		});
	}
	/**
	* Mount a sandboxed Canvas/SVG simulation on the Interactive Sim pane during `TEACHING`.
	* @param session - target Session.
	* @param payload - simulation bundle and control definitions.
	* @returns committed transition result including UTF-8 bundle size.
	*/
	mountSim(session, payload) {
		return this.dispatch(session, {
			type: "STAGE_MUTATION",
			tool: "stage_mount_sim",
			payload
		});
	}
	/**
	* Queue one pure spoken Chinese narration beat during `TEACHING`.
	* @param session - target Session.
	* @param input - beat text, sync target, and pacing fields.
	* @returns committed transition result.
	*/
	speakBeat(session, input) {
		return this.dispatch(session, {
			type: "SPEAK_BEAT",
			beatId: input.beatId,
			spokenScript: input.spokenScript,
			...input.syncTarget === void 0 ? {} : { syncTarget: input.syncTarget },
			...input.speechRate === void 0 ? {} : { speechRate: input.speechRate },
			...input.pauseAfterMs === void 0 ? {} : { pauseAfterMs: input.pauseAfterMs },
			...input.prefetchHint === void 0 ? {} : { prefetchHint: input.prefetchHint }
		});
	}
	/**
	* Open an interactive checkpoint and transition `TEACHING -> CHECKPOINT`.
	* @param session - target Session.
	* @param input - checkpoint question and metadata.
	* @returns committed transition result.
	*/
	enterCheckpoint(session, input) {
		return this.dispatch(session, {
			type: "ENTER_CHECKPOINT",
			checkpointId: input.checkpointId,
			beatId: input.beatId,
			kind: input.kind,
			question: input.question,
			...input.spokenPrompt === void 0 ? {} : { spokenPrompt: input.spokenPrompt },
			...input.options === void 0 ? {} : { options: input.options },
			...input.anchor === void 0 ? {} : { anchor: input.anchor },
			...input.allowSkip === void 0 ? {} : { allowSkip: input.allowSkip }
		});
	}
	/**
	* Record a student's checkpoint answer, return to `TEACHING`, and wake the live Agent if present.
	* Serialized per Session to prevent duplicate submissions.
	* @param session - target Session.
	* @param input - checkpoint id, student answer, and elapsed time.
	* @returns committed transition result.
	*/
	submitCheckpoint(session, input) {
		return this.runSerialized(session, () => {
			const result = this.dispatch(session, {
				type: "SUBMIT_CHECKPOINT",
				checkpointId: input.checkpointId,
				answer: input.answer,
				elapsedMs: input.elapsedMs
			});
			const agent = this.ctx.get("agents")?.get(session.id);
			if (agent !== void 0) agent.followup(createUserMessage({
				content: [{
					type: "text",
					text: `[Course Checkpoint "${input.checkpointId}" submitted] Student answer: ${input.answer.trim()}`
				}],
				source: {
					kind: "course",
					reason: "checkpoint-answer"
				}
			}));
			return result;
		});
	}
	/**
	* Skip an active checkpoint (when `allowSkip` is true), return to `TEACHING`, and wake the live Agent if present.
	* @param session - target Session.
	* @param input - checkpoint id and optional skip reason.
	* @returns committed transition result.
	*/
	skipCheckpoint(session, input) {
		return this.runSerialized(session, () => {
			const result = this.dispatch(session, {
				type: "SKIP_CHECKPOINT",
				checkpointId: input.checkpointId,
				...input.reason === void 0 ? {} : { reason: input.reason }
			});
			const agent = this.ctx.get("agents")?.get(session.id);
			if (agent !== void 0) {
				const suffix = input.reason === void 0 ? "" : ` (${input.reason})`;
				agent.followup(createUserMessage({
					content: [{
						type: "text",
						text: `[Course Checkpoint "${input.checkpointId}" skipped]${suffix} Continue to the next teaching beat.`
					}],
					source: {
						kind: "course",
						reason: "checkpoint-skip"
					}
				}));
			}
			return result;
		});
	}
	/**
	* Pause teaching (`TEACHING | CHECKPOINT -> PAUSED_QA`), freeze a running main Agent while preserving
	* its inbox, optionally fork a side Q&A child Session via `ReadonlySessionData.fork` +
	* `ctx.agents.createFromData` seeded with the circled stage context, and persist the immutable resume cursor.
	* @param session - main course Session.
	* @param input - stage anchor, playback offset, optional question, and optional explicit child id.
	* @returns committed transition result (with `state.activeQa.qaSessionId` naming the forked child).
	*/
	raiseHand(session, input) {
		return this.runSerialized(session, async () => {
			const current = this.getState(session);
			if (!canTransition(current.phase, "RAISE_HAND")) throw new CourseError(`illegal course state transition: phase "${current.phase}" does not accept event "RAISE_HAND"`, "COURSE_INVALID_TRANSITION");
			const serialized = serializeHostQaContext(current, input.anchor, input.question, input.simParamsSnapshot);
			const shouldFork = input.forkSession === true || input.qaSessionId === void 0;
			let forkedHandle;
			let resolvedQaSessionId;
			if (shouldFork) {
				const forked = await forkCourseQaSession(this.ctx, session, {
					...input.qaSessionId === void 0 ? {} : { qaSessionId: input.qaSessionId },
					state: current,
					anchor: input.anchor,
					question: input.question ?? serialized.defaultQuestion,
					...input.simParamsSnapshot === void 0 ? {} : { simParamsSnapshot: input.simParamsSnapshot },
					...input.signal === void 0 ? {} : { signal: input.signal }
				});
				forkedHandle = forked.handle;
				resolvedQaSessionId = forked.qaSessionId;
			} else resolvedQaSessionId = input.qaSessionId;
			try {
				if (input.signal?.aborted) {
					if (input.signal.reason instanceof Error) throw input.signal.reason;
					throw new Error("raiseHand aborted");
				}
				const result = this.dispatch(session, {
					type: "RAISE_HAND",
					qaSessionId: resolvedQaSessionId,
					anchor: input.anchor,
					question: input.question ?? serialized.defaultQuestion,
					serializedContext: serialized.promptBlock,
					answerStatus: "streaming",
					...input.simParamsSnapshot === void 0 ? {} : { simParamsSnapshot: input.simParamsSnapshot },
					audioOffsetMs: input.audioOffsetMs
				});
				const agent = this.ctx.get("agents")?.get(session.id);
				if (agent !== void 0 && agent.status === "running") {
					agent.cancel({
						kind: "hook",
						reason: "course-paused-qa"
					}, { keepInbox: true });
					this.qaInterruptedSessions.add(session);
				}
				return result;
			} catch (error) {
				if (forkedHandle !== void 0) try {
					await forkedHandle.dispose();
				} catch (disposeError) {
					this.ctx.logger.warn(`course: failed to dispose orphaned Q&A handle "${resolvedQaSessionId}": ${String(disposeError)}`);
				}
				throw error;
			}
		});
	}
	/**
	* Update the projected answer-stream status (`idle | streaming | completed | error`) of an active
	* Q&A side session without writing Q&A dialogue into the main course timeline.
	* @param session - main course Session currently in `PAUSED_QA`.
	* @param input - active Q&A session id, new stream status, and optional answer preview text.
	* @returns committed transition result.
	*/
	updateQaAnswerStatus(session, input) {
		return this.runSerialized(session, () => this.dispatch(session, {
			type: "UPDATE_QA_STATUS",
			qaSessionId: input.qaSessionId,
			answerStatus: input.answerStatus,
			...input.answerText === void 0 ? {} : { answerText: input.answerText }
		}));
	}
	/**
	* Return from `PAUSED_QA` to the captured `returnState` (`TEACHING` or `CHECKPOINT`).
	* Optionally injects a brief Q&A summary into the main Agent without abruptly interrupting playback.
	* @param session - main course Session.
	* @param input - active Q&A session id and optional summary note.
	* @returns committed transition result.
	*/
	resumeFromQa(session, input) {
		return this.runSerialized(session, () => {
			const result = this.dispatch(session, {
				type: "RESUME_FROM_QA",
				qaSessionId: input.qaSessionId,
				...input.summaryNote === void 0 ? {} : { summaryNote: input.summaryNote }
			});
			const wasInterrupted = this.qaInterruptedSessions.delete(session);
			const note = input.summaryNote?.trim();
			const agent = this.ctx.get("agents")?.get(session.id);
			if (agent !== void 0 && result.nextPhase === "TEACHING") {
				if (wasInterrupted) {
					let text = "[Course QA resolved] Learner returned to class. Continue teaching from the paused beat.";
					if (note !== void 0 && note.length > 0) text = `[Course QA resolved] ${note} Continue teaching from the paused beat.`;
					agent.followup(createUserMessage({
						content: [{
							type: "text",
							text
						}],
						source: {
							kind: "course",
							reason: "qa-resume"
						}
					}));
				} else if (note !== void 0 && note.length > 0) agent.inject(createUserMessage({
					content: [{
						type: "text",
						text: `[Course QA resolved] ${note}`
					}],
					source: {
						kind: "course",
						reason: "qa-resume"
					}
				}));
			}
			return result;
		});
	}
	/**
	* Complete the active course and transition `TEACHING -> IDLE`.
	* @param session - target Session.
	* @param summary - optional final course summary.
	* @returns committed transition result.
	*/
	completeCourse(session, summary) {
		const result = this.dispatch(session, {
			type: "COMPLETE_COURSE",
			...summary === void 0 ? {} : { summary }
		});
		this.qaInterruptedSessions.delete(session);
		return result;
	}
	/**
	* Abort the active course from `PLANNING`, `TEACHING`, `CHECKPOINT`, or `PAUSED_QA` back to `IDLE`.
	* @param session - target Session.
	* @param reason - non-empty reason for aborting.
	* @returns committed transition result.
	*/
	abortCourse(session, reason) {
		const result = this.dispatch(session, {
			type: "ABORT_COURSE",
			reason
		});
		this.qaInterruptedSessions.delete(session);
		return result;
	}
	/**
	* Synthesize one pure spoken beat through Host `ctx.textToSpeech`.
	* @param request - beat id, pure spoken text, rate, and optional voice.
	* @param signal - cancellation signal.
	* @returns prepared PCM audio artifact from `ctx.textToSpeech`.
	*/
	synthesizeBeatAudio(request, signal) {
		return this.ttsBackend.synthesize(request, signal);
	}
	/** Serialize asynchronous Session mutations so concurrent UI clicks cannot race. */
	async runSerialized(session, operation) {
		const previous = this.sessionLocks.get(session) ?? Promise.resolve();
		const gate = Promise.withResolvers();
		const tail = previous.then(() => gate.promise);
		this.sessionLocks.set(session, tail);
		await previous;
		try {
			return await operation();
		} finally {
			gate.resolve();
			if (this.sessionLocks.get(session) === tail) this.sessionLocks.delete(session);
		}
	}
};
//#endregion
export { CONSECUTIVE_VISUAL_ADVISORY_THRESHOLD, COURSE_LIFECYCLE_TOOL_NAMES, COURSE_PROMPT_SECTION_NAME, COURSE_QA_TUTOR_SECTION_NAME, COURSE_SKILL_NAME, COURSE_STATE_RECORD, COURSE_TEACHING_TOOL_NAMES, COURSE_TOOL_NAMES, COURSE_TRANSITIONS, CourseError, CourseRemoteController, CourseService, CourseService as default, DEFAULT_COURSE_CONFIG, PCM_FRAME_MS, PCM_SAMPLE_BYTES, SIM_BUNDLE_ADVISORY_MAX_BYTES, SIM_HTML_REQUIRED_KEYWORDS, SPOKEN_SCRIPT_ADVISORY_MAX_CHARS, applyCodeHunks, buildCourseQaForkSeed, buildCourseQaTutorPrompt, buildMockQaAnswerChunks, canTransition, checkPureSpokenScript, clampSpeechRate, collectConsecutiveVisualAdvisories, collectSimBundleAdvisories, collectSpokenScriptAdvisories, courseRecordSchema, courseStateSchema, createCourseProjection, createHostTextToSpeechBackend, createInitialCourseState, estimateSpokenDurationMs, followHostTtsStatus, forkCourseQaSession, loadCourseSkillMarkdown, parseCourseSkillMarkdown, pcmFrameByteLength, pcmFrames, pcmS16LeDurationMs, registerCoursePrompts, registerCourseQaTutorPrompt, registerCourseSkill, registerCourseTools, renderCoursePhasePrompt, requireNonEmptyString, resolveCourseSkillPath, selectCourseForkBoundary, serializeHostQaContext, serializeQaAnchorContext, splitCodeLines, streamHostBeatPcmFrames, transitionCourseState, ttsStatusOfSnapshot, utf8ByteLength, validateSimControls, validateSimHtmlBundleProtocol, validateSpokenScript };
