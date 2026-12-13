---
name: pedagogy-visual-design
description: Visual arts, sketching, calligraphy, photography, and UI design pedagogy with step-by-step vector tracing, composition grids, and vision-based whiteboard critique.
whenToUse: Use during interactive courses teaching drawing, perspective, composition, calligraphy stroke order, photography framing, color theory, or UI layout wireframing.
---

# Visual Arts & Design Pedagogy (`pedagogy-visual-design`)

## Stage Primitive Selection

1. **Guided studio & tracing (`widget: "whiteboard"`)**:
   - Select the matching auxiliary `grid`: `rule-of-thirds` (photography/composition), `perspective` (1-point vanishing lines), `calligraphy` (米字格 stroke balance), or `square` (UI wireframe spacing).
   - Author AI guide `strokes` with numbered `step` values (`step: 1`, `step: 2`, ...) so learners can replay construction order (`appendStrokes` on later beats).
   - Encourage learners to sketch directly on the board, upload a reference photo, or drag with **Circle & critique** (`crop`) to send a cropped PNG snapshot into the vision channel.
2. **Interactive visual labs (`studio`)**: Use `color`, `xy_pad`, and `preset` controls for color harmony, lighting angle, typography scale, or contrast demonstrations.

## Vision Critique Loop

- When a `whiteboard_submit_snapshot` image arrives, inspect concrete spatial evidence (proportion, alignment, vanishing point drift, negative space, stroke weight) before giving 1 praise + 1 specific, redrawable adjustment.
- Follow critique with a minimal `stage_patch({ spec_patch: { appendStrokes: [...] } })` correction overlay in a contrasting color.
