/**
 * Bidirectional Whiteboard & Guided Tracing Canvas (`whiteboard` Wave 1 widget).
 * Combines AI step-by-step vector animation, auxiliary composition/calligraphy grids,
 * semi-transparent reference tracing overlay, learner multi-tool drawing with undo/redo,
 * and one-click full/cropped PNG export into the Host vision-model critique channel.
 * @module @deepseek-ai/dsh-course/client/widgets/WhiteboardWidget
 */
import type { ReactNode } from 'react';
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx';
/**
 * Interactive Whiteboard & Guided Tracing Canvas widget.
 * @param props - standard micro-widget component inputs.
 * @returns whiteboard surface.
 */
export default function WhiteboardWidget({ module, onAskAnchor, onWidgetAction, t, }: CourseWidgetComponentProps): ReactNode;
