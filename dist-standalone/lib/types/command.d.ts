/**
 * Host `/course [topic]` slash command registration (`ctx.commands`):
 * supports opening the interactive stage on bare `/course`, or launching a
 * lesson on any topic with optional composer attachments (PDFs, images, files).
 * Returns `sourceEventSeq` when a course starts so client `conversation.chat.commandview`
 * renders localized copy in the UI locale instead of Host script-regex guessing.
 * @module @deepseek-ai/dsh-course/command
 */
import type { Context } from '@deepseek-ai/cordis';
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types';
import type { CourseService } from './index.ts';
/** Stable plugin-namespaced identity for the Host `/course` command definition. */
export declare const COURSE_COMMAND_DEFINITION_ID: CommandDefinitionId;
/**
 * Register the Host `/course [topic]` slash command on `ctx.commands`.
 * Accepts optional composer attachments (`input.attachments: true`) so learners
 * can drop PDFs, slides, homework photos, or code files straight into `/course`.
 * @param ctx - Host plugin context providing `commands`.
 * @param service - authoritative {@link CourseService} instance.
 * @returns Cordis effect disposer removing the `/course` command.
 */
export declare function registerCourseCommand(ctx: Context, service: CourseService): () => void;
