---
name: pedagogy-stem
description: STEM pedagogy for mathematics, physics, chemistry, biology, and engineering combining symbolic derivations, interactive simulations, and intuition-first concept graphs.
whenToUse: Use during interactive courses teaching math proofs, calculus, linear algebra, physics, chemistry, biology pathways, statistics, or engineering mechanics.
---

# STEM Derivation & Simulation Pedagogy (`pedagogy-stem`)

## Stage Primitive Selection

1. **Precision static figures (`widget: "tikz_diagram"`)**: FIRST CHOICE for exact mathematical, physical, geometric, and statistical figures constructed directly from coordinates and equations (function plots, tangent/secant constructions, geometric proofs with right-angle/arc markings, free-body force decompositions, optics ray diagrams, phase portraits, and vector fields). Compiled on the Host with LuaLaTeX + `ctex` + `txfonts` Times math + TikZ/PGFPlots; keep `tikzCode` concise and patch callouts or highlights incrementally via `stage_patch`.
2. **Interactive simulations (`studio` or `stage_mount_sim`)**: Use compact (`<= 4 KB`) self-contained `canvas`/`svg`/`webgl` experiments with `window.DshSim` controls (`slider`, `toggle`, `preset`, `xy_pad`) for real-time animated simulations where learners predict before observing (`checkpoint_prompt` with `kind: "predict_sim"`). Use `stage_patch({ params })` to hot-update parameters without reloading.
3. **Step-by-step derivations (`math_append_step` or `canvas`)**: Derive one algebraic or physical link per beat, chaining `derived_from` steps cleanly and explaining physical units or geometric meaning in spoken narration.
4. **Concept trees & learner sketching (`widget: "mindmap"` or `"whiteboard"`)**: Use `mindmap` for biological pathways or theorem dependency trees, and `whiteboard` for learner freehand drawing, tracing, and vision-channel critique.

## Teaching Loop

- Verify algebraic identities and numerical examples with `bash`/Python during `PLANNING`.
- Lead with concrete intuition or a live visual before formal notation; keep `speak_beat` free of raw LaTeX tokens (`$`, `\frac`, `x^2`).
