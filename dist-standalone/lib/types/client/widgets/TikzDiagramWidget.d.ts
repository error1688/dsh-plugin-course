/**
 * LuaLaTeX / TikZ vector diagram widget (`tikz_diagram`).
 * Renders precompiled SVG strictly via `<img>` inside a light academic paper plate
 * so textbook figures stay legible in both Light and Dark themes, with plotted KaTeX
 * equations, interactive coordinate callouts, fullscreen lightbox, and copy/export
 * controls for standalone LuaLaTeX `.tex` and `.svg` artifacts.
 * @module @deepseek-ai/dsh-course/client/widgets/TikzDiagramWidget
 */
import type { ReactNode } from 'react';
import type { CourseWidgetComponentProps } from './WidgetRegistry.tsx';
/**
 * Interactive LuaLaTeX / TikZ vector diagram widget.
 * @param props - standard micro-widget component inputs.
 * @returns rendered TikZ vector diagram surface.
 */
export default function TikzDiagramWidget({ module, onAskAnchor, t, }: CourseWidgetComponentProps): ReactNode;
