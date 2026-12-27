/**
 * Phase-scoped system prompt sections, Teaching Assistant Q&A prompt, and bundled
 * `interactive-course` skill registration for `@deepseek-ai/dsh-course`.
 * @module @deepseek-ai/dsh-course/prompts
 */
import type { Context } from '@deepseek-ai/cordis';
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session';
import type { CourseService } from './index.ts';
import type { CourseState } from './types.ts';
/** SystemPrompt section name for dynamic phase-scoped course instructions. */
export declare const COURSE_PROMPT_SECTION_NAME: 'course:phase-guidance';
/** SystemPrompt section name injected inside forked Q&A Teaching Assistant child sessions. */
export declare const COURSE_QA_TUTOR_SECTION_NAME: 'course:qa-tutor';
/** Bundled core skill name registered on `ctx.skills` for on-demand course guidance. */
export declare const COURSE_SKILL_NAME: 'interactive-course';
/** Bundled domain pedagogy skill names registered on `ctx.skills` alongside the core course skill. */
export declare const COURSE_PEDAGOGY_SKILL_NAMES: readonly ['pedagogy-languages', 'pedagogy-humanities', 'pedagogy-visual-design', 'pedagogy-coding-lab', 'pedagogy-stem', 'pedagogy-exam-coach', 'pedagogy-communication', 'pedagogy-life-craft'];
/** Complete list of bundled course skills shipped with `@deepseek-ai/dsh-course`. */
export declare const COURSE_BUNDLED_SKILL_NAMES: readonly ["interactive-course", "pedagogy-languages", "pedagogy-humanities", "pedagogy-visual-design", "pedagogy-coding-lab", "pedagogy-stem", "pedagogy-exam-coach", "pedagogy-communication", "pedagogy-life-craft"];
/** Parsed frontmatter + body of a bundled or custom course skill Markdown file. */
export interface ParsedCourseSkill {
    readonly name: string;
    readonly description: string;
    readonly whenToUse?: string | undefined;
    readonly content: string;
}
/** Loaded course skill entry pairing its source path, origin, and parsed definition. */
export interface LoadedCourseSkill {
    readonly path: string;
    readonly source: 'bundled' | 'custom';
    readonly skill: ParsedCourseSkill;
}
/** Options controlling bundled and custom pedagogy skill discovery. */
export interface RegisterCourseSkillsOptions {
    /** Optional directory containing user-authored Markdown pedagogy skills (`*.md`). */
    readonly customSkillsDir?: string | undefined;
}
/**
 * Resolve the absolute filesystem directory containing the packaged `skills/*.md` files.
 * Works identically from both source-plane `src/prompts.ts` and built `lib/index.js`.
 * @returns absolute path to the bundled `skills/` directory.
 */
export declare function resolveCourseSkillsDir(): string;
/**
 * Resolve the absolute filesystem path of the packaged `skills/interactive-course.md` file.
 * Works identically from both source-plane `src/prompts.ts` and built `lib/index.js`.
 * @returns absolute file path to `skills/interactive-course.md`.
 */
export declare function resolveCourseSkillPath(): string;
/**
 * Parse YAML frontmatter (`name`, `description`, optional `whenToUse`) and Markdown body
 * from a bundled course skill file.
 * @param raw - raw UTF-8 Markdown content starting with `---` frontmatter.
 * @returns parsed skill metadata and body content.
 * @throws {CourseError} if frontmatter or required metadata fields are missing.
 */
export declare function parseCourseSkillMarkdown(raw: string): ParsedCourseSkill;
/**
 * Load and parse the bundled `interactive-course` skill Markdown from disk.
 * @param skillPath - optional override path; defaults to {@link resolveCourseSkillPath}.
 * @returns resolved file path and parsed skill definition.
 */
export declare function loadCourseSkillMarkdown(skillPath?: string): {
    readonly path: string;
    readonly skill: ParsedCourseSkill;
};
/**
 * Load all bundled course skills (`interactive-course` + 8 domain pedagogy skills)
 * and any user-authored `*.md` skills inside an optional `customSkillsDir`.
 * @param options - optional custom user pedagogy skill directory.
 * @returns ordered list of loaded skill entries.
 * @throws {CourseError} if an explicitly configured `customSkillsDir` does not exist or is not a directory.
 */
export declare function loadAllCourseSkills(options?: RegisterCourseSkillsOptions): readonly LoadedCourseSkill[];
/**
 * Render concise phase-scoped course instructions for the current Session state.
 * Returns `''` in `IDLE` and for forked side/subagent sessions so normal non-course
 * chats incur zero system-prompt and KV-cache overhead.
 * @param state - current projected {@link CourseState} of the Session.
 * @param sessionOrigin - Session header origin (`'side'` / `'subagent'` suppress main-course guidance).
 * @param learnerMemoryContext - optional Personal Learning Brain context wrapped as untrusted learner data.
 * @returns phase guidance text, or empty string when inactive.
 */
export declare function renderCoursePhasePrompt(state: CourseState, sessionOrigin?: SessionHeader['origin'], learnerMemoryContext?: string): string;
/**
 * Build the scoped Teaching Assistant system prompt injected into a forked Q&A side Session.
 * @param serializedContext - structured stage anchor context captured when raising a hand.
 * @returns concise tutor guidance keeping the side session focused on the circled anchor.
 */
export declare function buildCourseQaTutorPrompt(serializedContext: string): string;
/**
 * Register the dynamic phase-scoped course prompt section on `ctx.systemPrompt`.
 * Produces zero text while a Session is `IDLE` (no KV-cache overhead for normal chats).
 * @param ctx - plugin context providing `systemPrompt`.
 * @param service - authoritative {@link CourseService} instance.
 * @returns Cordis effect disposer removing the prompt section.
 */
export declare function registerCoursePrompts(ctx: Context, service: CourseService): () => void;
/**
 * Register the Teaching Assistant tutor prompt section scoped to one forked Q&A child agent.
 * @param agentCtx - child agent Cordis context providing `systemPrompt`.
 * @param qaSessionId - child Q&A SessionId used as an extra guard against cross-session leakage.
 * @param serializedContext - serialized circled anchor context captured on raise-hand.
 * @returns Cordis effect disposer removing the tutor section.
 */
export declare function registerCourseQaTutorPrompt(agentCtx: Context, qaSessionId: SessionId, serializedContext: string): () => void;
/**
 * Register all bundled course skills (`interactive-course` + 8 domain pedagogy skills)
 * plus any custom user Markdown pedagogy skills configured via `customSkillsDir`.
 * @param ctx - plugin context providing `skills`.
 * @param options - optional custom pedagogy skill directory.
 * @returns composite Cordis effect disposer removing every registered skill.
 */
export declare function registerCourseSkills(ctx: Context, options?: RegisterCourseSkillsOptions): () => void;
/**
 * Register the bundled course skills on `ctx.skills` (or one specific skill file when `skillPath` is supplied).
 * @param ctx - plugin context providing `skills`.
 * @param skillPath - optional override path to a single skill Markdown file.
 * @returns Cordis effect disposer removing the registered skill(s).
 */
export declare function registerCourseSkill(ctx: Context, skillPath?: string): () => void;
