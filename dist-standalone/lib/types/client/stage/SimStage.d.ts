/**
 * Interactive Sim pane: mounts a sandboxed iframe (`sandbox="allow-scripts"`,
 * strictly without `allow-same-origin`), executes the `dsh-course-sim/v1`
 * handshake + `MessagePort` transfer, enforces four-layer validation on every
 * incoming message, and synchronizes controls bidirectionally with the iframe.
 * @module @deepseek-ai/dsh-course/client/stage/SimStage
 */
import type { ReactNode } from 'react';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { SimParamValue, SimStageState } from '../../types.ts';
import type { NS } from '../locales.ts';
/** Inputs of {@link SimStage}. */
export interface SimStageProps extends PropsLocale<typeof NS> {
    readonly sim: SimStageState | null;
    readonly params: Readonly<Record<string, SimParamValue>>;
    readonly onParamsChange: (patch: Readonly<Record<string, SimParamValue>>) => void;
    readonly onAskSim: (sim: SimStageState, readouts: Readonly<Record<string, number | string>>) => void;
    readonly onReadoutsChange?: ((readouts: Readonly<Record<string, number | string>>) => void) | undefined;
}
/**
 * Render the sandboxed Interactive Sim iframe, bidirectional controls,
 * play/pause/step/reset controls, and live telemetry readouts.
 * @param props - simulation specification, current parameter values, and callbacks.
 * @returns Interactive Sim panel element.
 */
export declare function SimStage({ sim, params, onParamsChange, onAskSim, onReadoutsChange, t, }: SimStageProps): ReactNode;
