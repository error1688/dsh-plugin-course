/**
 * Plugin Manager bundle settings card (`plugins.bundle.config` for
 * `@deepseek-ai/dsh-course-bundle`) offering dynamic Host voice selection
 * (`dual` plus reported TTS voices), sign-in CTA when required, live sample
 * auditioning, pitch-preserving WSOLA default speed (`0.75x–1.75x`), silent
 * text-only mode toggle, and cloud TTS billing/language disclosure.
 * @module @deepseek-ai/dsh-course/client/stage/CourseBundleSettings
 */
import type { ReactNode } from 'react';
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { CourseBeatAudioFrame, CourseSttStatus, CourseTtsStatus } from '../../types.ts';
import type { CourseAudioPreferences } from '../audio/audio-preferences.ts';
import type { CourseAudioOutput } from '../audio/pcm-stream-player.ts';
import type { NS } from '../locales.ts';
/** Host sample stream callback injected into {@link CourseBundleSettings}. */
export type CourseSampleSynthesizer = (voice: string, language: string, signal: AbortSignal) => AsyncIterable<CourseBeatAudioFrame> & {
    dispose?(): void;
};
/** Injected contract supplied by `mountCourse` for `'plugins.bundle.config'`. */
export interface CourseBundleSettingsInjected {
    readonly hooks: {
        readonly audioPreferences: ObservableSnapshot<CourseAudioPreferences>;
        readonly ttsStatus: ObservableSnapshot<CourseTtsStatus>;
        readonly sttStatus: ObservableSnapshot<CourseSttStatus>;
        /** Whether the account sign-in service is present; the sign-in button renders only while it is. */
        readonly accountSignIn: ObservableSnapshot<boolean>;
    };
    readonly updatePreferences: (patch: Partial<CourseAudioPreferences>) => void;
    /** Persist a Host default TTS voice via `course.configureVoice`. */
    readonly configureVoice?: ((voice: string) => Promise<void>) | undefined;
    /** Open the DeepSeek account sign-in flow when `ttsStatus.state === 'sign-in-required'`. */
    readonly signIn?: (() => void) | undefined;
    readonly synthesizeSample?: CourseSampleSynthesizer | undefined;
    readonly audioOutput: CourseAudioOutput;
}
/** Composed props for {@link CourseBundleSettings}. */
export type CourseBundleSettingsProps = Partial<InjectFace<CourseBundleSettingsInjected>> & PropsLocale<typeof NS>;
/**
 * Interactive Course plugin settings panel displayed inside DSH's Plugin Manager
 * under `@deepseek-ai/dsh-course-bundle`.
 * @param props - injected preference/status hooks, preference updater, sample synthesizer, and translator.
 * @returns plugin settings panel section.
 */
export declare function CourseBundleSettings({ useAudioPreferences, useTtsStatus, useSttStatus, useAccountSignIn, updatePreferences, configureVoice, signIn, synthesizeSample, audioOutput, t, }: CourseBundleSettingsProps): ReactNode;
