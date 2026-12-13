/**
 * Interactive Sim pane: mounts a sandboxed iframe (`sandbox="allow-scripts"`,
 * strictly without `allow-same-origin`), executes the `dsh-course-sim/v1`
 * handshake + `MessagePort` transfer, synchronizes live DSH theme changes over
 * `THEME_UPDATE` without reloading, and renders custom sliders, `Switch` toggles,
 * and a tabular-nums telemetry readout grid.
 * @module @deepseek-ai/dsh-course/client/stage/SimStage
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { SimParamValue, SimStageState } from '../../types.ts';
import type { NS } from '../locales.ts';
/** Minimal resolved host theme slice forwarded from `useTheme(s => s.active)`. */
export interface SimHostTheme {
    readonly colorScheme: 'light' | 'dark';
    readonly id?: string | undefined;
    readonly tokens?: Readonly<Record<string, string>> | undefined;
}
/** Inputs of {@link SimStage}. */
export interface SimStageProps extends PropsLocale<typeof NS> {
    readonly sim: SimStageState | null;
    readonly params: Readonly<Record<string, SimParamValue>>;
    readonly theme?: SimHostTheme | undefined;
    readonly onParamsChange: (patch: Readonly<Record<string, SimParamValue>>) => void;
    readonly onAskSim: (sim: SimStageState, readouts: Readonly<Record<string, number | string>>) => void;
    readonly onReadoutsChange?: ((readouts: Readonly<Record<string, number | string>>) => void) | undefined;
    /** Optional multi-scene Creative Studio gallery list allowing scene switching without destroying state. */
    readonly scenes?: readonly SimStageState[] | undefined;
    readonly onSelectScene?: ((simId: string) => void) | undefined;
    /** Allow uploading a local reference image into `HOST_INIT.referenceImages` via a safe `blob:` URL. */
    readonly allowReferenceUpload?: boolean | undefined;
}
/**
 * Render the sandboxed Interactive Sim iframe with runtime light/dark theme sync,
 * compact icon toolbar, custom sliders, `Switch` toggles, and a tabular telemetry grid.
 * @param props - simulation specification, current parameter values, active theme, and callbacks.
 * @returns Interactive Sim panel element.
 */
export declare function SimStage({ sim, params, theme, onParamsChange, onAskSim, onReadoutsChange, scenes, onSelectScene, allowReferenceUpload, t, }: SimStageProps): ReactNode;
