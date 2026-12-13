/**
 * Host-only widget snapshot image decoder and optional `ctx.attachments`
 * vision-channel persister for interactive widgets (e.g. Whiteboard cropped PNG critique).
 * @module @deepseek-ai/dsh-course/widget-vision
 */

import { Buffer } from 'node:buffer'
import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-attachment'
import { CourseError } from './errors.ts'
import {
  WIDGET_SNAPSHOT_MAX_BYTES,
  type WidgetSnapshotImage,
  type WidgetSnapshotMediaType,
} from './widget-protocol.ts'

/** Decoded raster bytes and validated metadata ready for `ctx.attachments.saveImage`. */
export interface DecodedWidgetSnapshot {
  readonly bytes: Buffer
  readonly mediaType: WidgetSnapshotMediaType
  readonly name: string
}

/**
 * Decode and validate an encoded widget snapshot image uploaded from the Client.
 * @param snapshot - base64-encoded PNG/JPEG/WebP snapshot payload.
 * @returns validated raw byte buffer and filename metadata.
 * @throws {CourseError} with code `COURSE_INVALID_INPUT` when format or size is invalid.
 */
const ALLOWED_SNAPSHOT_MEDIA_TYPES = new Set<string>(['image/png', 'image/jpeg', 'image/webp'])

export function decodeWidgetSnapshotImage(snapshot: WidgetSnapshotImage): DecodedWidgetSnapshot {
  const rawMediaType: string = snapshot.mediaType
  if (!ALLOWED_SNAPSHOT_MEDIA_TYPES.has(rawMediaType)) {
    throw new CourseError(
      `unsupported widget snapshot media type "${rawMediaType}"`,
      'COURSE_INVALID_INPUT',
    )
  }
  const cleaned = snapshot.dataBase64
    .replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '')
    .replace(/\s+/g, '')
  if (cleaned.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    throw new CourseError('widget snapshot image must be valid base64 data', 'COURSE_INVALID_INPUT')
  }
  const bytes = Buffer.from(cleaned, 'base64')
  if (bytes.byteLength === 0 || bytes.byteLength > WIDGET_SNAPSHOT_MAX_BYTES) {
    throw new CourseError(
      `widget snapshot image size (${bytes.byteLength} bytes) exceeds limit (${WIDGET_SNAPSHOT_MAX_BYTES} bytes)`,
      'COURSE_INVALID_INPUT',
    )
  }
  const ext = snapshot.mediaType === 'image/jpeg' ? 'jpg' : snapshot.mediaType === 'image/webp' ? 'webp' : 'png'
  return {
    bytes,
    mediaType: snapshot.mediaType,
    name: snapshot.name?.trim() || `whiteboard-snapshot.${ext}`,
  }
}

/**
 * Persist a validated widget snapshot through Host `ctx.attachments` when available so
 * the vision-capable tutor model receives a durable `ImageBlock`.
 * @param ctx - Host Cordis context optionally providing `attachments`.
 * @param snapshot - Client-uploaded encoded snapshot payload.
 * @returns durable attachment reference (when `ctx.attachments` is mounted) plus decoded byte count.
 */
export async function persistWidgetSnapshotAttachment(
  ctx: Context,
  snapshot: WidgetSnapshotImage,
): Promise<{
  readonly attachment: ImageAttachmentRef | null
  readonly byteLength: number
  readonly name: string
}> {
  const decoded = decodeWidgetSnapshotImage(snapshot)
  const attachments = ctx.get('attachments')
  if (attachments === undefined) {
    return {
      attachment: null,
      byteLength: decoded.bytes.byteLength,
      name: decoded.name,
    }
  }
  const ref = await attachments.saveImage({
    data: decoded.bytes,
    mediaType: decoded.mediaType,
    name: decoded.name,
  })
  return {
    attachment: ref,
    byteLength: decoded.bytes.byteLength,
    name: decoded.name,
  }
}
