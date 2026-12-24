/**
 * Cognitive Practice Cards Engine (`practice_cards` Wave 1 widget).
 * Unified interactive engine supporting 5 cognitive drill formats:
 * Flashcard, Drag-Sort, Matching, Categorize, and Cloze & Comparison Matrix.
 * @module @deepseek-ai/dsh-course/client/widgets/PracticeCardsWidget
 */
import type { ReactNode } from 'react';
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx';
/**
 * Cognitive Practice Cards Engine widget.
 * @param props - standard micro-widget component inputs.
 * @returns practice cards deck surface.
 */
export default function PracticeCardsWidget({ module, onAskAnchor, onWidgetAction, isCompleted, t, }: CourseWidgetComponentProps): ReactNode;
