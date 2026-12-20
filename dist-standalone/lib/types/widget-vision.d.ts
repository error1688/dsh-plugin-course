/**
 * Host-only widget snapshot image decoder and optional `ctx.attachments`
 * vision-channel persister for interactive widgets (e.g. Whiteboard cropped PNG critique).
 * @module @deepseek-ai/dsh-course/widget-vision
 */
import { Buffer } from 'node:buffer';
import type { Context } from '@deepseek-ai/cordis';
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment';
import { type WidgetSnapshotImage, type WidgetSnapshotMediaType } from './widget-protocol.ts';
/** Decoded raster bytes and validated metadata ready for `ctx.attachments.saveImage`. */
export interface DecodedWidgetSnapshot {
    readonly bytes: Buffer;
    readonly mediaType: WidgetSnapshotMediaType;
    readonly name: string;
}
/**
 * Decode and validate an encoded widget snapshot image uploaded from the Client.
 * @param snapshot - base64-encoded PNG/JPEG/WebP snapshot payload.
 * @param maxBytes - maximum decoded byte length allowed.
 * @returns validated raw byte buffer and filename metadata.
 * @throws {CourseError} with code `COURSE_INVALID_INPUT` when format or size is invalid.
 */
export declare function decodeWidgetSnapshotImage(snapshot: WidgetSnapshotImage, maxBytes?: number): DecodedWidgetSnapshot;
/**
 * Persist a validated widget snapshot through Host `ctx.attachments` when available so
 * the vision-capable tutor model receives a durable `ImageBlock`.
 * @param ctx - Host Cordis context optionally providing `attachments`.
 * @param snapshot - Client-uploaded encoded snapshot payload.
 * @param maxBytes - maximum decoded snapshot byte size.
 * @returns durable attachment reference (when `ctx.attachments` is mounted) plus decoded byte count.
 */
export declare function persistWidgetSnapshotAttachment(ctx: Context, snapshot: WidgetSnapshotImage, maxBytes?: number): Promise<{
    readonly attachment: ImageAttachmentRef | null;
    readonly byteLength: number;
    readonly name: string;
}>;
