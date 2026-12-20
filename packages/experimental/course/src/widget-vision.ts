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

const ALLOWED_SNAPSHOT_MEDIA_TYPES = new Set<string>(['image/png', 'image/jpeg', 'image/webp'])

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

function hasValidImageMagic(bytes: Buffer, mediaType: WidgetSnapshotMediaType): boolean {
  if (mediaType === 'image/png') {
    if (bytes.byteLength < PNG_MAGIC.length) return false
    return PNG_MAGIC.every((byte, idx) => bytes[idx] === byte)
  }
  if (mediaType === 'image/jpeg') {
    return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  // WebP: "RIFF" + 4-byte size + "WEBP"
  return bytes.byteLength >= 12
    && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
    && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
}

/**
 * Decode and validate an encoded widget snapshot image uploaded from the Client.
 * @param snapshot - base64-encoded PNG/JPEG/WebP snapshot payload.
 * @param maxBytes - maximum decoded byte length allowed.
 * @returns validated raw byte buffer and filename metadata.
 * @throws {CourseError} with code `COURSE_INVALID_INPUT` when format or size is invalid.
 */
export function decodeWidgetSnapshotImage(
  snapshot: WidgetSnapshotImage,
  maxBytes: number = WIDGET_SNAPSHOT_MAX_BYTES,
): DecodedWidgetSnapshot {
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
  const maxEncodedChars = Math.ceil(maxBytes / 3) * 4
  if (cleaned.length > maxEncodedChars) {
    throw new CourseError(
      `widget snapshot encoded payload exceeds limit (${maxBytes} bytes)`,
      'COURSE_INVALID_INPUT',
    )
  }
  if (cleaned.length === 0 || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    throw new CourseError('widget snapshot image must be valid base64 data', 'COURSE_INVALID_INPUT')
  }
  const bytes = Buffer.from(cleaned, 'base64')
  if (bytes.toString('base64') !== cleaned) {
    throw new CourseError('widget snapshot image must use canonical base64 encoding', 'COURSE_INVALID_INPUT')
  }
  if (bytes.byteLength > maxBytes) {
    throw new CourseError(
      `widget snapshot image size (${bytes.byteLength} bytes) exceeds limit (${maxBytes} bytes)`,
      'COURSE_INVALID_INPUT',
    )
  }
  if (!hasValidImageMagic(bytes, snapshot.mediaType)) {
    throw new CourseError(
      `widget snapshot bytes do not match declared media type "${snapshot.mediaType}"`,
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
 * @param maxBytes - maximum decoded snapshot byte size.
 * @returns durable attachment reference (when `ctx.attachments` is mounted) plus decoded byte count.
 */
export async function persistWidgetSnapshotAttachment(
  ctx: Context,
  snapshot: WidgetSnapshotImage,
  maxBytes: number = WIDGET_SNAPSHOT_MAX_BYTES,
): Promise<{
  readonly attachment: ImageAttachmentRef | null
  readonly byteLength: number
  readonly name: string
}> {
  const decoded = decodeWidgetSnapshotImage(snapshot, maxBytes)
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
