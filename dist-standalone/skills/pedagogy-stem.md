---
name: pedagogy-stem
description: STEM pedagogy for mathematics, physics, chemistry, biology, and engineering combining symbolic derivations, interactive simulations, and intuition-first concept graphs.
whenToUse: Use during interactive courses teaching math proofs, calculus, linear algebra, physics, chemistry, biology pathways, statistics, or engineering mechanics.
---

# STEM Derivation & Simulation Pedagogy (`pedagogy-stem`)

## Stage Primitive Selection

1. **Intuition & simulation (`studio` or `stage_mount_sim`)**: Build compact (`<= 4 KB`) self-contained `canvas`/`svg`/`webgl` experiments with `window.DshSim` controls (`slider`, `toggle`, `preset`, `xy_pad`) so learners predict before observing (`checkpoint_prompt` with `kind: "predict_sim"`). Use `stage_patch({ params })` to hot-update parameters without reloading.
2. **Step-by-step derivations (`math_append_step` or `canvas`)**: Derive one algebraic or physical link per beat, chaining `derived_from` steps cleanly and explaining physical units or geometric meaning in spoken narration.
3. **Pathways & taxonomy (`widget: "mindmap"` or `"whiteboard"`)**: Use `mindmap` for biological pathways / theorem dependency trees and `whiteboard` for free-body diagrams, geometric auxiliary lines, or molecular sketches.

## Teaching Loop

- Verify algebraic identities and numerical examples with `bash`/Python during `PLANNING`.
- Lead with concrete intuition or a live visual before formal notation; keep `speak_beat` free of raw LaTeX tokens (`$`, `\frac`, `x^2`).
