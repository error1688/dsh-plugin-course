/**
 * Multi-Track Causal Timeline & Chronological Ordering Quiz (`timeline` Wave 1 widget).
 * Supports horizontal/vertical layout, parallel multi-track comparison, era filters,
 * causal link exploration, expandable detail drawer, and interactive ordering quiz.
 * @module @deepseek-ai/dsh-course/client/widgets/TimelineWidget
 */
import type { ReactNode } from 'react';
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx';
/**
 * Multi-Track Causal Timeline & Ordering Quiz widget.
 * @param props - standard micro-widget component inputs.
 * @returns timeline stage surface.
 */
export default function TimelineWidget({ module, onAskAnchor, onWidgetAction, t, }: CourseWidgetComponentProps): ReactNode;
