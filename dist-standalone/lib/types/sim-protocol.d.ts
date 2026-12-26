/**
 * Shared `dsh-course-sim/v1` sandboxed iframe protocol: constants, Zod v4 schemas,
 * four-layer Host message validator, and CSP + `window.DshSim` document wrapper.
 * @module @deepseek-ai/dsh-course/sim-protocol
 */
import { z } from 'zod';
import type { SimControl, SimParamValue, SimReferenceImage, SimRenderer } from './types.ts';
/**
 * Parse a canonical `"x,y"` coordinate string used by `xy_pad` controls.
 * @param raw - raw string value.
 * @returns parsed finite coordinate pair, or `null` when malformed.
 */
export declare function parseXyPadValue(raw: string): {
    readonly x: number;
    readonly y: number;
} | null;
/**
 * Validate a strict `#rrggbb` hex color string.
 * @param value - candidate color string.
 * @returns whether `value` matches `#rrggbb`.
 */
export declare function isValidHexColor(value: string): boolean;
/** Wire protocol identifier carried on every simulation message. */
export declare const SIM_PROTOCOL: "dsh-course-sim/v1";
/** Required protocol markers verified on Host `stage_mount_sim.html_bundle` inputs. */
export declare const SIM_HTML_REQUIRED_KEYWORDS: readonly ["dsh-course-sim/v1", "INIT_ACK"];
/** Result returned by {@link validateSimHtmlBundleProtocol}. */
export type SimHtmlProtocolCheckResult = {
    readonly ok: true;
} | {
    readonly ok: false;
    readonly missing: readonly string[];
    readonly message: string;
};
/**
 * Verify that an HTML bundle passed to `stage_mount_sim` declares the
 * `dsh-course-sim/v1` protocol and handles the `INIT_ACK` (`SIM_INIT_ACK`)
 * handshake. Returns a self-correction error message when any keyword is absent.
 * @param htmlBundle - raw `html_bundle` submitted by the model.
 * @returns validation status with missing keywords and fix instructions on failure.
 */
export declare function validateSimHtmlBundleProtocol(htmlBundle: string): SimHtmlProtocolCheckResult;
/** Handshake deadline (ms) for `SIM_READY` and `SIM_INIT_ACK`. */
export declare const SIM_HANDSHAKE_TIMEOUT_MS = 3000;
/** Maximum serialized UTF-8 byte size for a single incoming iframe message (64 KiB). */
export declare const SIM_MAX_MESSAGE_BYTES = 65536;
/** Allowed iframe sandbox tokens — `allow-same-origin` is strictly forbidden. */
export declare const SIM_SANDBOX_FLAGS: "allow-scripts";
/** Strict CSP injected into every sandboxed simulation document head. */
export declare const SIM_CSP_POLICY: string;
/** Zod schema for `iframe -> Host` messages. */
export declare const incomingSimMessageSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    type: z.ZodLiteral<"SIM_READY">;
    capabilities: z.ZodObject<{
        renderer: z.ZodEnum<{
            canvas: "canvas";
            audio: "audio";
            svg: "svg";
            html: "html";
            webgl: "webgl";
        }>;
        supportsStep: z.ZodBoolean;
    }, z.core.$strip>;
    protocol: z.ZodLiteral<"dsh-course-sim/v1">;
    simId: z.ZodString;
    nonce: z.ZodString;
    seq: z.ZodNumber;
}, z.core.$strip>, z.ZodObject<{
    type: z.ZodLiteral<"SIM_INIT_ACK">;
    appliedParams: z.ZodRecord<z.ZodString, z.ZodType<SimParamValue, unknown, z.core.$ZodTypeInternals<SimParamValue, unknown>>>;
    protocol: z.ZodLiteral<"dsh-course-sim/v1">;
    simId: z.ZodString;
    nonce: z.ZodString;
    seq: z.ZodNumber;
}, z.core.$strip>, z.ZodObject<{
    type: z.ZodLiteral<"PARAM_CHANGE">;
    params: z.ZodRecord<z.ZodString, z.ZodType<SimParamValue, unknown, z.core.$ZodTypeInternals<SimParamValue, unknown>>>;
    source: z.ZodLiteral<"canvas-interaction">;
    protocol: z.ZodLiteral<"dsh-course-sim/v1">;
    simId: z.ZodString;
    nonce: z.ZodString;
    seq: z.ZodNumber;
}, z.core.$strip>, z.ZodObject<{
    type: z.ZodLiteral<"TELEMETRY_SNAPSHOT">;
    requestId: z.ZodOptional<z.ZodString>;
    params: z.ZodRecord<z.ZodString, z.ZodType<SimParamValue, unknown, z.core.$ZodTypeInternals<SimParamValue, unknown>>>;
    readouts: z.ZodRecord<z.ZodString, z.ZodUnion<readonly [z.ZodNumber, z.ZodString]>>;
    protocol: z.ZodLiteral<"dsh-course-sim/v1">;
    simId: z.ZodString;
    nonce: z.ZodString;
    seq: z.ZodNumber;
}, z.core.$strip>, z.ZodObject<{
    type: z.ZodLiteral<"SIM_ERROR">;
    phase: z.ZodEnum<{
        boot: "boot";
        runtime: "runtime";
    }>;
    message: z.ZodString;
    fatal: z.ZodBoolean;
    protocol: z.ZodLiteral<"dsh-course-sim/v1">;
    simId: z.ZodString;
    nonce: z.ZodString;
    seq: z.ZodNumber;
}, z.core.$strip>, z.ZodObject<{
    type: z.ZodLiteral<"PONG">;
    sentAt: z.ZodNumber;
    protocol: z.ZodLiteral<"dsh-course-sim/v1">;
    simId: z.ZodString;
    nonce: z.ZodString;
    seq: z.ZodNumber;
}, z.core.$strip>], "type">;
/** Validated `iframe -> Host` protocol message. */
export type IncomingSimMessage = z.infer<typeof incomingSimMessageSchema>;
/** Theme token snapshot pushed from Host into the sandboxed iframe. */
export interface SimThemePayload {
    readonly mode: 'light' | 'dark';
    readonly tokens: Readonly<Record<string, string>>;
}
/** `Host -> iframe` protocol messages. */
export type OutgoingSimMessage = {
    readonly protocol: typeof SIM_PROTOCOL;
    readonly simId: string;
    readonly nonce: string;
    readonly seq: number;
    readonly type: 'HOST_INIT';
    readonly initialParams: Readonly<Record<string, SimParamValue>>;
    readonly theme: SimThemePayload;
    readonly locale: string;
    readonly autoPlay: boolean;
    readonly referenceImages?: readonly SimReferenceImage[] | undefined;
} | {
    readonly protocol: typeof SIM_PROTOCOL;
    readonly simId: string;
    readonly nonce: string;
    readonly seq: number;
    readonly type: 'PARAM_SET';
    readonly params: Readonly<Record<string, SimParamValue>>;
    readonly source: 'user-slider' | 'agent-tool' | 'reset';
} | {
    readonly protocol: typeof SIM_PROTOCOL;
    readonly simId: string;
    readonly nonce: string;
    readonly seq: number;
    readonly type: 'SIM_CONTROL';
    readonly action: 'play' | 'pause' | 'reset' | 'step';
} | {
    readonly protocol: typeof SIM_PROTOCOL;
    readonly simId: string;
    readonly nonce: string;
    readonly seq: number;
    readonly type: 'THEME_UPDATE';
    readonly mode: 'light' | 'dark';
    readonly tokens: Readonly<Record<string, string>>;
} | {
    readonly protocol: typeof SIM_PROTOCOL;
    readonly simId: string;
    readonly nonce: string;
    readonly seq: number;
    readonly type: 'SNAPSHOT_REQUEST';
    readonly requestId: string;
} | {
    readonly protocol: typeof SIM_PROTOCOL;
    readonly simId: string;
    readonly nonce: string;
    readonly seq: number;
    readonly type: 'PING';
    readonly sentAt: number;
};
/** Machine-readable reason why an incoming simulation message was rejected. */
export type SimValidationRejectReason = 'SOURCE_MISMATCH' | 'INVALID_ORIGIN' | 'MESSAGE_TOO_LARGE' | 'INVALID_SCHEMA' | 'SIM_ID_MISMATCH' | 'NONCE_MISMATCH' | 'STALE_SEQ' | 'INVALID_PARAM';
/** Minimal event input accepted by {@link validateIncomingSimMessage}. */
export interface RawSimMessageEvent {
    readonly data: unknown;
    readonly origin?: string | undefined;
    readonly source?: unknown;
}
/** Host-side verification context for one active simulation mount. */
export interface SimValidationContext {
    /** Whether the message arrived on global `window` (handshake) or private `MessagePort`. */
    readonly channel: 'window' | 'port';
    /** Expected `iframe.contentWindow` reference (required when `channel === 'window'`). */
    readonly expectedSource?: unknown;
    readonly activeSimId: string;
    readonly mountNonce: string;
    /** Highest `seq` previously accepted from this mount (`-1` before first message). */
    readonly lastReceivedSeq: number;
    /** Whitelisted parameter controls declared by `stage_mount_sim`. */
    readonly controls: readonly SimControl[];
}
/** Result returned by {@link validateIncomingSimMessage}. */
export type SimMessageValidationResult = {
    readonly ok: true;
    readonly message: IncomingSimMessage;
} | {
    readonly ok: false;
    readonly reason: SimValidationRejectReason;
    readonly detail: string;
};
/**
 * Validate a parameter key/value map against declared simulation controls.
 * @param params - candidate parameter overrides.
 * @param controls - declared control definitions acting as the whitelist.
 * @returns normalized parameter map or rejection detail.
 */
export declare function validateSimParamMap(params: Readonly<Record<string, SimParamValue>>, controls: readonly SimControl[]): {
    readonly ok: true;
    readonly params: Record<string, SimParamValue>;
} | {
    readonly ok: false;
    readonly detail: string;
};
/**
 * Apply the four-layer security gate (`source`, `origin === 'null'`, byte cap &
 * `protocol`/`simId`/`nonce`/`seq`, Zod schema & control whitelist) to an incoming
 * simulation message.
 * @param raw - incoming `MessageEvent`-like object.
 * @param ctx - active mount validation context.
 * @returns validated message or structured rejection reason.
 */
export declare function validateIncomingSimMessage(raw: RawSimMessageEvent, ctx: SimValidationContext): SimMessageValidationResult;
/**
 * Create a cryptographically random 128-bit hex mount nonce when Web Crypto is
 * available, falling back to a deterministic-format random hex string otherwise.
 * @returns 32-character lowercase hex nonce.
 */
export declare function generateSimMountNonce(): string;
/** Minimal iframe reference inspected by {@link isSimIframeSafeForHandshake}. */
export interface SimIframeNavigationCheckTarget {
    readonly src?: string | undefined;
    readonly contentWindow?: unknown;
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
export declare function isSimIframeSafeForHandshake(iframe: SimIframeNavigationCheckTarget | null, loadCount: number, navigationBlocked: boolean): boolean;
/** Inputs for {@link buildSandboxedSimDocument}. */
export interface BuildSimDocumentInput {
    readonly simId: string;
    readonly nonce: string;
    readonly renderer: SimRenderer;
    readonly htmlBundle: string;
    readonly locale?: string | undefined;
    readonly scrollable?: boolean | undefined;
}
/**
 * Wrap a self-contained simulation HTML bundle with the mandatory CSP `<meta>` tag
 * and the `window.DshSim` `dsh-course-sim/v1` handshake + `MessagePort` bridge.
 * @param input - simulation identity, mount nonce, renderer kind, and user HTML bundle.
 * @returns complete HTML document string suitable for `<iframe sandbox="allow-scripts" srcDoc={...} />`.
 */
export declare function buildSandboxedSimDocument(input: BuildSimDocumentInput): string;
