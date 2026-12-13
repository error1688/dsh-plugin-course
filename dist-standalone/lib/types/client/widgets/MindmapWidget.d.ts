/**
 * Interactive Mindmap & Concept Graph (`mindmap` Wave 1 widget).
 * Supports tree-right, tree-down, and radial layouts, pan & zoom, node collapse/expand,
 * beat-synchronized branch highlighting, missing-node learner fill-in, and ask-about-node.
 * @module @deepseek-ai/dsh-course/client/widgets/MindmapWidget
 */
import type { ReactNode } from 'react';
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx';
/**
 * Interactive Mindmap & Concept Graph widget.
 * @param props - standard micro-widget component inputs.
 * @returns mindmap stage surface.
 */
export default function MindmapWidget({ module, onAskAnchor, onWidgetAction, t, }: CourseWidgetComponentProps): ReactNode;
