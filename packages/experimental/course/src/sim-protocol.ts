/**
 * Shared `dsh-course-sim/v1` sandboxed iframe protocol: constants, Zod v4 schemas,
 * four-layer Host message validator, and CSP + `window.DshSim` document wrapper.
 * @module @deepseek-ai/dsh-course/sim-protocol
 */

import { z } from 'zod'
import { assertNever } from './assert-never.ts'
import type { SimControl, SimParamValue, SimReferenceImage, SimRenderer } from './types.ts'

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/

/**
 * Parse a canonical `"x,y"` coordinate string used by `xy_pad` controls.
 * @param raw - raw string value.
 * @returns parsed finite coordinate pair, or `null` when malformed.
 */
export function parseXyPadValue(raw: string): { readonly x: number; readonly y: number } | null {
  const parts = raw.split(',')
  if (parts.length !== 2) return null
  const x = Number(parts[0]?.trim())
  const y = Number(parts[1]?.trim())
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y }
}

/**
 * Validate a strict `#rrggbb` hex color string.
 * @param value - candidate color string.
 * @returns whether `value` matches `#rrggbb`.
 */
export function isValidHexColor(value: string): boolean {
  return HEX_COLOR_PATTERN.test(value)
}

/** Wire protocol identifier carried on every simulation message. */
export const SIM_PROTOCOL = 'dsh-course-sim/v1' as const

/** Required protocol markers verified on Host `stage_mount_sim.html_bundle` inputs. */
export const SIM_HTML_REQUIRED_KEYWORDS = [SIM_PROTOCOL, 'INIT_ACK'] as const

/** Result returned by {@link validateSimHtmlBundleProtocol}. */
export type SimHtmlProtocolCheckResult =
  | { readonly ok: true }
  | {
    readonly ok: false
    readonly missing: readonly string[]
    readonly message: string
  }

/**
 * Verify that an HTML bundle passed to `stage_mount_sim` declares the
 * `dsh-course-sim/v1` protocol and handles the `INIT_ACK` (`SIM_INIT_ACK`)
 * handshake. Returns a self-correction error message when any keyword is absent.
 * @param htmlBundle - raw `html_bundle` submitted by the model.
 * @returns validation status with missing keywords and fix instructions on failure.
 */
export function validateSimHtmlBundleProtocol(htmlBundle: string): SimHtmlProtocolCheckResult {
  if (htmlBundle.includes('DshSim')) {
    return { ok: true }
  }
  const missing = SIM_HTML_REQUIRED_KEYWORDS.filter(keyword => !htmlBundle.includes(keyword))
  if (missing.length === 0) {
    return { ok: true }
  }
  const missingList = missing.map(token => `"${token}"`).join(', ')
  return {
    ok: false,
    missing,
    message:
      `stage_mount_sim rejected html_bundle: missing required ${SIM_PROTOCOL} handshake keyword(s): ${missingList}. `
      + 'Ensure the simulation bundle uses window.DshSim or implements the dsh-course-sim/v1 handshake '
      + '(listening for HOST_INIT, binding ev.ports[0], and sending { protocol: "dsh-course-sim/v1", simId, nonce, seq, type: "SIM_INIT_ACK", appliedParams }) '
      + 'and retry stage_mount_sim with a compliant html_bundle.',
  }
}

/** Handshake deadline (ms) for `SIM_READY` and `SIM_INIT_ACK`. */
export const SIM_HANDSHAKE_TIMEOUT_MS = 3000

/** Maximum serialized UTF-8 byte size for a single incoming iframe message (64 KiB). */
export const SIM_MAX_MESSAGE_BYTES = 65_536

/** Allowed iframe sandbox tokens — `allow-same-origin` is strictly forbidden. */
export const SIM_SANDBOX_FLAGS = 'allow-scripts' as const

/** Strict CSP injected into every sandboxed simulation document head. */
export const SIM_CSP_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ') + ';'

const finiteNoNegZeroSchema = z.number().refine(
  value => Number.isFinite(value) && !Object.is(value, -0),
  { message: 'number must be finite and not -0' },
)

const simParamValueSchema: z.ZodType<SimParamValue> = z.union([
  finiteNoNegZeroSchema,
  z.boolean(),
  z.string(),
])

const simParamMapSchema = z.record(z.string(), simParamValueSchema)

const simReadoutMapSchema = z.record(
  z.string(),
  z.union([finiteNoNegZeroSchema, z.string()]),
)

const baseEnvelopeShape = {
  protocol: z.literal(SIM_PROTOCOL),
  simId: z.string().min(1),
  nonce: z.string().min(1),
  seq: z.number().int().min(0),
}

/** Zod schema for `iframe -> Host` messages. */
export const incomingSimMessageSchema = z.discriminatedUnion('type', [
  z.object({
    ...baseEnvelopeShape,
    type: z.literal('SIM_READY'),
    capabilities: z.object({
      renderer: z.enum(['canvas', 'svg', 'html', 'webgl', 'audio']),
      supportsStep: z.boolean(),
    }),
  }),
  z.object({
    ...baseEnvelopeShape,
    type: z.literal('SIM_INIT_ACK'),
    appliedParams: simParamMapSchema,
  }),
  z.object({
    ...baseEnvelopeShape,
    type: z.literal('PARAM_CHANGE'),
    params: simParamMapSchema,
    source: z.literal('canvas-interaction'),
  }),
  z.object({
    ...baseEnvelopeShape,
    type: z.literal('TELEMETRY_SNAPSHOT'),
    requestId: z.string().min(1).optional(),
    params: simParamMapSchema,
    readouts: simReadoutMapSchema,
  }),
  z.object({
    ...baseEnvelopeShape,
    type: z.literal('SIM_ERROR'),
    phase: z.enum(['boot', 'runtime']),
    message: z.string().min(1),
    fatal: z.boolean(),
  }),
  z.object({
    ...baseEnvelopeShape,
    type: z.literal('PONG'),
    sentAt: finiteNoNegZeroSchema,
  }),
])

/** Validated `iframe -> Host` protocol message. */
export type IncomingSimMessage = z.infer<typeof incomingSimMessageSchema>

/** Theme token snapshot pushed from Host into the sandboxed iframe. */
export interface SimThemePayload {
  readonly mode: 'light' | 'dark'
  readonly tokens: Readonly<Record<string, string>>
}

/** `Host -> iframe` protocol messages. */
export type OutgoingSimMessage =
  | {
    readonly protocol: typeof SIM_PROTOCOL
    readonly simId: string
    readonly nonce: string
    readonly seq: number
    readonly type: 'HOST_INIT'
    readonly initialParams: Readonly<Record<string, SimParamValue>>
    readonly theme: SimThemePayload
    readonly locale: string
    readonly autoPlay: boolean
    readonly referenceImages?: readonly SimReferenceImage[] | undefined
  }
  | {
    readonly protocol: typeof SIM_PROTOCOL
    readonly simId: string
    readonly nonce: string
    readonly seq: number
    readonly type: 'PARAM_SET'
    readonly params: Readonly<Record<string, SimParamValue>>
    readonly source: 'user-slider' | 'agent-tool' | 'reset'
  }
  | {
    readonly protocol: typeof SIM_PROTOCOL
    readonly simId: string
    readonly nonce: string
    readonly seq: number
    readonly type: 'SIM_CONTROL'
    readonly action: 'play' | 'pause' | 'reset' | 'step'
  }
  | {
    readonly protocol: typeof SIM_PROTOCOL
    readonly simId: string
    readonly nonce: string
    readonly seq: number
    readonly type: 'THEME_UPDATE'
    readonly mode: 'light' | 'dark'
    readonly tokens: Readonly<Record<string, string>>
  }
  | {
    readonly protocol: typeof SIM_PROTOCOL
    readonly simId: string
    readonly nonce: string
    readonly seq: number
    readonly type: 'SNAPSHOT_REQUEST'
    readonly requestId: string
  }
  | {
    readonly protocol: typeof SIM_PROTOCOL
    readonly simId: string
    readonly nonce: string
    readonly seq: number
    readonly type: 'PING'
    readonly sentAt: number
  }

/** Machine-readable reason why an incoming simulation message was rejected. */
export type SimValidationRejectReason =
  | 'SOURCE_MISMATCH'
  | 'INVALID_ORIGIN'
  | 'MESSAGE_TOO_LARGE'
  | 'INVALID_SCHEMA'
  | 'SIM_ID_MISMATCH'
  | 'NONCE_MISMATCH'
  | 'STALE_SEQ'
  | 'INVALID_PARAM'

/** Minimal event input accepted by {@link validateIncomingSimMessage}. */
export interface RawSimMessageEvent {
  readonly data: unknown
  readonly origin?: string | undefined
  readonly source?: unknown
}

/** Host-side verification context for one active simulation mount. */
export interface SimValidationContext {
  /** Whether the message arrived on global `window` (handshake) or private `MessagePort`. */
  readonly channel: 'window' | 'port'
  /** Expected `iframe.contentWindow` reference (required when `channel === 'window'`). */
  readonly expectedSource?: unknown
  readonly activeSimId: string
  readonly mountNonce: string
  /** Highest `seq` previously accepted from this mount (`-1` before first message). */
  readonly lastReceivedSeq: number
  /** Whitelisted parameter controls declared by `stage_mount_sim`. */
  readonly controls: readonly SimControl[]
}

/** Result returned by {@link validateIncomingSimMessage}. */
export type SimMessageValidationResult =
  | { readonly ok: true; readonly message: IncomingSimMessage }
  | { readonly ok: false; readonly reason: SimValidationRejectReason; readonly detail: string }

const utf8Encoder = new TextEncoder()

/**
 * Validate a parameter key/value map against declared simulation controls.
 * @param params - candidate parameter overrides.
 * @param controls - declared control definitions acting as the whitelist.
 * @returns normalized parameter map or rejection detail.
 */
export function validateSimParamMap(
  params: Readonly<Record<string, SimParamValue>>,
  controls: readonly SimControl[],
): { readonly ok: true; readonly params: Record<string, SimParamValue> } | { readonly ok: false; readonly detail: string } {
  const byName = new Map<string, SimControl>()
  for (const control of controls) byName.set(control.name, control)

  const validated: Record<string, SimParamValue> = {}
  for (const [key, value] of Object.entries(params)) {
    const control = byName.get(key)
    if (control === undefined) {
      return { ok: false, detail: `unknown simulation parameter "${key}"` }
    }
    switch (control.kind) {
      case 'slider': {
        if (typeof value !== 'number' || !Number.isFinite(value) || Object.is(value, -0)) {
          return { ok: false, detail: `slider "${key}" requires a finite non-negative-zero number` }
        }
        if (value < control.min || value > control.max) {
          return {
            ok: false,
            detail: `slider "${key}" value ${value} out of bounds [${control.min}, ${control.max}]`,
          }
        }
        validated[key] = value
        break
      }
      case 'toggle': {
        if (typeof value !== 'boolean') {
          return { ok: false, detail: `toggle "${key}" requires a boolean` }
        }
        validated[key] = value
        break
      }
      case 'select': {
        if (typeof value !== 'string' || !control.options.includes(value)) {
          return { ok: false, detail: `select "${key}" value "${String(value)}" is not in allowed options` }
        }
        validated[key] = value
        break
      }
      case 'button': {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
          return { ok: false, detail: `button "${key}" requires a non-negative integer trigger counter` }
        }
        validated[key] = value
        break
      }
      case 'preset': {
        if (typeof value !== 'string' || !control.presets.some(option => option.id === value)) {
          return { ok: false, detail: `preset "${key}" value "${String(value)}" is not a declared preset` }
        }
        validated[key] = value
        break
      }
      case 'xy_pad': {
        if (typeof value !== 'string') {
          return { ok: false, detail: `xy_pad "${key}" requires a canonical "x,y" string` }
        }
        const coords = parseXyPadValue(value)
        if (
          coords === null
          || coords.x < control.min_x || coords.x > control.max_x
          || coords.y < control.min_y || coords.y > control.max_y
        ) {
          return {
            ok: false,
            detail: `xy_pad "${key}" value "${value}" out of bounds [${control.min_x}..${control.max_x}, ${control.min_y}..${control.max_y}]`,
          }
        }
        validated[key] = `${coords.x},${coords.y}`
        break
      }
      case 'text': {
        if (typeof value !== 'string') {
          return { ok: false, detail: `text "${key}" requires a string` }
        }
        if (control.max_length !== undefined && value.length > control.max_length) {
          return { ok: false, detail: `text "${key}" exceeds max_length ${control.max_length}` }
        }
        validated[key] = value
        break
      }
      case 'color': {
        if (typeof value !== 'string' || !isValidHexColor(value)) {
          return { ok: false, detail: `color "${key}" requires a #rrggbb hex string` }
        }
        validated[key] = value.toLowerCase()
        break
      }
      /* v8 ignore next 2 -- exhaustive switch; TypeScript narrows all SimControl variants */
      default:
        assertNever(control)
    }
  }
  return { ok: true, params: validated }
}

/**
 * Apply the four-layer security gate (`source`, `origin === 'null'`, byte cap &
 * `protocol`/`simId`/`nonce`/`seq`, Zod schema & control whitelist) to an incoming
 * simulation message.
 * @param raw - incoming `MessageEvent`-like object.
 * @param ctx - active mount validation context.
 * @returns validated message or structured rejection reason.
 */
export function validateIncomingSimMessage(
  raw: RawSimMessageEvent,
  ctx: SimValidationContext,
): SimMessageValidationResult {
  // Layer 1 & 2: window-level source and opaque-origin checks (handshake channel)
  if (ctx.channel === 'window') {
    if (ctx.expectedSource === undefined || raw.source !== ctx.expectedSource) {
      return { ok: false, reason: 'SOURCE_MISMATCH', detail: 'message source does not match active iframe window' }
    }
    if (raw.origin !== 'null') {
      return { ok: false, reason: 'INVALID_ORIGIN', detail: `expected opaque origin "null", got "${String(raw.origin)}"` }
    }
  }

  // Layer 3a: serialized payload size limit
  let serialized: string
  try {
    serialized = JSON.stringify(raw.data)
  } catch {
    return { ok: false, reason: 'INVALID_SCHEMA', detail: 'message data is not JSON-serializable' }
  }
  if (typeof serialized !== 'string') {
    return { ok: false, reason: 'INVALID_SCHEMA', detail: 'message data must be a JSON object' }
  }
  if (utf8Encoder.encode(serialized).byteLength > SIM_MAX_MESSAGE_BYTES) {
    return { ok: false, reason: 'MESSAGE_TOO_LARGE', detail: `message exceeds ${SIM_MAX_MESSAGE_BYTES} bytes` }
  }

  // Layer 4a: Zod schema & protocol check
  const parsed = incomingSimMessageSchema.safeParse(raw.data)
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'INVALID_SCHEMA',
      detail: parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    }
  }

  const msg = parsed.data

  // Layer 3b: active simId, mount nonce, and strict monotonic seq
  if (msg.simId !== ctx.activeSimId) {
    return { ok: false, reason: 'SIM_ID_MISMATCH', detail: `expected simId "${ctx.activeSimId}", got "${msg.simId}"` }
  }
  if (msg.nonce !== ctx.mountNonce) {
    return { ok: false, reason: 'NONCE_MISMATCH', detail: 'mount nonce mismatch' }
  }
  if (msg.seq <= ctx.lastReceivedSeq) {
    return {
      ok: false,
      reason: 'STALE_SEQ',
      detail: `expected seq > ${ctx.lastReceivedSeq}, got ${msg.seq}`,
    }
  }

  // Layer 4b: control whitelist & domain check for parameter-carrying messages
  if (msg.type === 'SIM_INIT_ACK') {
    const check = validateSimParamMap(msg.appliedParams, ctx.controls)
    if (!check.ok) return { ok: false, reason: 'INVALID_PARAM', detail: check.detail }
  } else if (msg.type === 'PARAM_CHANGE' || msg.type === 'TELEMETRY_SNAPSHOT') {
    const check = validateSimParamMap(msg.params, ctx.controls)
    if (!check.ok) return { ok: false, reason: 'INVALID_PARAM', detail: check.detail }
  }

  return { ok: true, message: msg }
}

/**
 * Create a cryptographically random 128-bit hex mount nonce when Web Crypto is
 * available, falling back to a deterministic-format random hex string otherwise.
 * @returns 32-character lowercase hex nonce.
 */
export function generateSimMountNonce(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Safely serialize JSON for inline `<script>` embedding by escaping `<`, `>`, `&`,
 * U+2028, and U+2029 so embedded values cannot break out of script tags.
 */
function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

const META_REFRESH_TAG_RE = /<meta\b[^>]*\bhttp-equiv\s*=\s*(?:"refresh"|'refresh'|refresh\b)[^>]*>/gi

/** Minimal iframe reference inspected by {@link isSimIframeSafeForHandshake}. */
export interface SimIframeNavigationCheckTarget {
  readonly src?: string | undefined
  readonly contentWindow?: unknown
}

function readLocationHref(win: object): unknown {
  const loc: unknown = Reflect.get(win, 'location')
  return typeof loc === 'object' && loc !== null ? Reflect.get(loc, 'href') : undefined
}

function readSameOriginIframeHref(contentWindow: unknown): string | undefined {
  if (typeof contentWindow !== 'object' || contentWindow === null) return undefined
  let rawHref: unknown
  try {
    rawHref = readLocationHref(contentWindow)
  } catch (_crossOriginLocationErr) {
    // Opaque sandboxed iframes throw SecurityError on cross-origin location reads;
    // the caller enforces the load-event watchdog and event.origin === 'null'.
  }
  return typeof rawHref === 'string' ? rawHref : undefined
}

/**
 * Verify that a sandboxed `srcDoc` simulation iframe still resides on its initial
 * `about:srcdoc` document before transferring a `MessageChannel` port.
 *
 * Rejects immediately when self-navigation was detected (`navigationBlocked` or
 * `loadCount > 1`), when the iframe element carries a non-srcdoc `src`, or when a
 * readable `contentWindow.location.href` is neither `about:srcdoc` nor `about:blank`.
 * @param iframe - mounted iframe element reference, or `null`.
 * @param loadCount - number of `load` events fired since this `srcDoc` mount began.
 * @param navigationBlocked - whether the watchdog has already tripped for this mount.
 * @returns `true` only when handing a `MessagePort` to the iframe is safe.
 */
export function isSimIframeSafeForHandshake(
  iframe: SimIframeNavigationCheckTarget | null,
  loadCount: number,
  navigationBlocked: boolean,
): boolean {
  if (navigationBlocked || loadCount > 1) return false
  if (iframe === null || iframe.contentWindow === null || iframe.contentWindow === undefined) {
    return false
  }
  const attrSrc = typeof iframe.src === 'string' ? iframe.src.trim() : ''
  if (attrSrc.length > 0 && attrSrc !== 'about:srcdoc') {
    return false
  }
  const href = readSameOriginIframeHref(iframe.contentWindow)
  if (href !== undefined && href.length > 0 && href !== 'about:srcdoc' && href !== 'about:blank') {
    return false
  }
  return true
}

/** Inputs for {@link buildSandboxedSimDocument}. */
export interface BuildSimDocumentInput {
  readonly simId: string
  readonly nonce: string
  readonly renderer: SimRenderer
  readonly htmlBundle: string
  readonly locale?: string | undefined
  readonly scrollable?: boolean | undefined
}

/**
 * Wrap a self-contained simulation HTML bundle with the mandatory CSP `<meta>` tag
 * and the `window.DshSim` `dsh-course-sim/v1` handshake + `MessagePort` bridge.
 * @param input - simulation identity, mount nonce, renderer kind, and user HTML bundle.
 * @returns complete HTML document string suitable for `<iframe sandbox="allow-scripts" srcDoc={...} />`.
 */
export function buildSandboxedSimDocument(input: BuildSimDocumentInput): string {
  const bootConfig = safeInlineJson({
    protocol: SIM_PROTOCOL,
    simId: input.simId,
    nonce: input.nonce,
    renderer: input.renderer,
  })

  const bridgeScript = `<script>
(function () {
  var BOOT = ${bootConfig};
  var outSeq = 0;
  var inSeq = -1;
  var port = null;
  var applyingHostParam = false;
  var initialized = false;
  var latestParams = {};
  var initPayload = null;
  var handlers = {
    init: [],
    paramSet: [],
    control: [],
    theme: [],
    snapshotRequest: []
  };

  function nextSeq() {
    var s = outSeq;
    outSeq += 1;
    return s;
  }

  function sendToHost(payload) {
    var msg = Object.assign({
      protocol: BOOT.protocol,
      simId: BOOT.simId,
      nonce: BOOT.nonce,
      seq: nextSeq()
    }, payload);
    if (port) {
      port.postMessage(msg);
    } else if (window.parent && window.parent !== window) {
      window.parent.postMessage(msg, '*');
    }
  }

  function applyTheme(theme) {
    if (!theme || typeof theme !== 'object') return;
    if (theme.mode === 'dark' || theme.mode === 'light') {
      document.documentElement.setAttribute('data-theme', theme.mode);
      document.documentElement.style.colorScheme = theme.mode;
    }
    var tokens = theme.tokens;
    if (tokens && typeof tokens === 'object') {
      var keys = Object.keys(tokens);
      for (var i = 0; i < keys.length; i += 1) {
        var k = keys[i];
        if (k.indexOf('--') === 0 && typeof tokens[k] === 'string') {
          document.documentElement.style.setProperty(k, tokens[k]);
        }
      }
    }
  }

  function handleHostMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.protocol !== BOOT.protocol || msg.simId !== BOOT.simId || msg.nonce !== BOOT.nonce) return;
    if (typeof msg.seq !== 'number' || msg.seq <= inSeq) return;
    inSeq = msg.seq;

    if (msg.type === 'PARAM_SET' && msg.params && typeof msg.params === 'object') {
      applyingHostParam = true;
      try {
        latestParams = Object.assign({}, latestParams, msg.params);
        for (var i = 0; i < handlers.paramSet.length; i += 1) {
          handlers.paramSet[i](msg.params, msg.source);
        }
      } finally {
        applyingHostParam = false;
      }
      return;
    }

    if (msg.type === 'SIM_CONTROL') {
      for (var j = 0; j < handlers.control.length; j += 1) {
        handlers.control[j](msg.action);
      }
      return;
    }

    if (msg.type === 'THEME_UPDATE') {
      applyTheme(msg);
      for (var k = 0; k < handlers.theme.length; k += 1) {
        handlers.theme[k](msg);
      }
      return;
    }

    if (msg.type === 'SNAPSHOT_REQUEST') {
      var customReadouts = null;
      for (var m = 0; m < handlers.snapshotRequest.length; m += 1) {
        customReadouts = handlers.snapshotRequest[m](msg.requestId) || customReadouts;
      }
      sendToHost({
        type: 'TELEMETRY_SNAPSHOT',
        requestId: msg.requestId,
        params: latestParams,
        readouts: customReadouts || {}
      });
      return;
    }

    if (msg.type === 'PING') {
      sendToHost({ type: 'PONG', sentAt: msg.sentAt });
    }
  }

  function onWindowMessage(event) {
    if (event.source !== window.parent) return;
    var msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.protocol !== BOOT.protocol || msg.simId !== BOOT.simId || msg.nonce !== BOOT.nonce) return;
    if (msg.type !== 'HOST_INIT') return;
    if (typeof msg.seq !== 'number' || msg.seq <= inSeq) return;
    inSeq = msg.seq;

    if (event.ports && event.ports.length > 0 && event.ports[0]) {
      port = event.ports[0];
      port.onmessage = function (pe) { handleHostMessage(pe.data); };
      if (typeof port.start === 'function') port.start();
      window.removeEventListener('message', onWindowMessage);
    }

    latestParams = Object.assign({}, msg.initialParams || {});
    applyTheme(msg.theme);
    initialized = true;
    initPayload = {
      params: Object.assign({}, latestParams),
      theme: msg.theme,
      locale: msg.locale,
      autoPlay: !!msg.autoPlay,
      referenceImages: Array.isArray(msg.referenceImages) ? msg.referenceImages : []
    };
    for (var i = 0; i < handlers.init.length; i += 1) {
      handlers.init[i](initPayload);
    }
    sendToHost({ type: 'SIM_INIT_ACK', appliedParams: Object.assign({}, latestParams) });
  }

  window.addEventListener('message', onWindowMessage);

  window.addEventListener('error', function (err) {
    sendToHost({
      type: 'SIM_ERROR',
      phase: initialized ? 'runtime' : 'boot',
      message: String((err && err.message) || 'Unknown simulation error'),
      fatal: !initialized
    });
  });

  window.addEventListener('unhandledrejection', function (err) {
    sendToHost({
      type: 'SIM_ERROR',
      phase: initialized ? 'runtime' : 'boot',
      message: String((err && err.reason) || 'Unhandled simulation rejection'),
      fatal: false
    });
  });

  var pendingEmitTimer = null;
  var pendingParams = null;

  window.DshSim = {
    onInit: function (fn) {
      handlers.init.push(fn);
      if (initialized && initPayload) fn(initPayload);
    },
    onParamSet: function (fn) { handlers.paramSet.push(fn); },
    onControl: function (fn) { handlers.control.push(fn); },
    onTheme: function (fn) { handlers.theme.push(fn); },
    onSnapshotRequest: function (fn) { handlers.snapshotRequest.push(fn); },
    getParams: function () { return Object.assign({}, latestParams); },
    getReferenceImages: function () {
      return initPayload && Array.isArray(initPayload.referenceImages)
        ? initPayload.referenceImages.slice()
        : [];
    },
    emitParamChange: function (params) {
      if (applyingHostParam || !params || typeof params !== 'object') return;
      latestParams = Object.assign({}, latestParams, params);
      pendingParams = Object.assign({}, pendingParams || {}, params);
      if (pendingEmitTimer === null) {
        pendingEmitTimer = setTimeout(function () {
          var batch = pendingParams;
          pendingParams = null;
          pendingEmitTimer = null;
          if (batch) {
            sendToHost({ type: 'PARAM_CHANGE', params: batch, source: 'canvas-interaction' });
          }
        }, 50);
      }
    },
    reportTelemetry: function (readouts) {
      sendToHost({
        type: 'TELEMETRY_SNAPSHOT',
        params: Object.assign({}, latestParams),
        readouts: readouts || {}
      });
    },
    ready: function (supportsStep) {
      sendToHost({
        type: 'SIM_READY',
        capabilities: { renderer: BOOT.renderer, supportsStep: supportsStep !== false }
      });
    }
  };

  window.addEventListener('DOMContentLoaded', function () {
    window.DshSim.ready(true);
  });
})();
</script>`

  const docLang = (input.locale ?? 'en').replace(/[^A-Za-z0-9-]/g, '') || 'en'
  const allowScroll = input.scrollable ?? input.renderer === 'html'
  const overflowRule = allowScroll ? 'auto' : 'hidden'
  const safeHtmlBundle = input.htmlBundle.replace(META_REFRESH_TAG_RE, '')
  return `<!DOCTYPE html>
<html lang="${docLang}">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${SIM_CSP_POLICY}" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: ${overflowRule};
    box-sizing: border-box;
    background: var(--dsw-alias-bg-base, var(--dsw-surface-base, #ffffff));
    color: var(--dsw-alias-label-primary, var(--dsw-ink-primary, #111827));
    font-family: var(--dsw-font-family, var(--dsw-font-sans, system-ui, -apple-system, sans-serif));
  }
</style>
${bridgeScript}
</head>
<body>
${safeHtmlBundle}
</body>
</html>`
}
