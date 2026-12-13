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
export declare function decodeWidgetSnapshotImage(snapshot: WidgetSnapshotImage): DecodedWidgetSnapshot;
/**
 * Persist a validated widget snapshot through Host `ctx.attachments` when available so
 * the vision-capable tutor model receives a durable `ImageBlock`.
 * @param ctx - Host Cordis context optionally providing `attachments`.
 * @param snapshot - Client-uploaded encoded snapshot payload.
 * @returns durable attachment reference (when `ctx.attachments` is mounted) plus decoded byte count.
 */
export declare function persistWidgetSnapshotAttachment(ctx: Context, snapshot: WidgetSnapshotImage): Promise<{
    readonly attachment: ImageAttachmentRef | null;
    readonly byteLength: number;
    readonly name: string;
}>;
