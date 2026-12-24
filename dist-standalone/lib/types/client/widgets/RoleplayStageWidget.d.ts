/**
 * Roleplay Dialogue Theater (`roleplay_stage` Wave 1 widget).
 * Features atmospheric scene backdrop, character cast cards, toggleable bilingual
 * dialogue stream with tutor coaching notes, collapsible idiom phrasebook drawer,
 * live task objectives checklist, and learner in-character reply submission.
 * @module @deepseek-ai/dsh-course/client/widgets/RoleplayStageWidget
 */
import type { ReactNode } from 'react';
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx';
/**
 * Roleplay Dialogue Theater widget.
 * @param props - standard micro-widget component inputs.
 * @returns roleplay theater stage surface.
 */
export default function RoleplayStageWidget({ module, onAskAnchor, onWidgetAction, onTranscribeVoice, hostSttAvailable, isCompleted, t, }: CourseWidgetComponentProps): ReactNode;
