---
name: pedagogy-coding-lab
description: Hands-on programming, SQL, systems, and software architecture pedagogy using multi-language runnable labs, diffs, and architecture diagrams.
whenToUse: Use during interactive courses teaching any programming language (TypeScript, Rust, Go, Python, SQL, C/C++, Bash, etc.), debugging, refactoring, algorithms, or system design.
---

# Coding Workshop & Architecture Pedagogy (`pedagogy-coding-lab`)

## Stage Primitive Selection

1. **Hands-on coding (`lab`)**:
   - Start from a minimal working baseline (`lab_mode: "observe"` or `"diff"` with `previous_content`) to show *why* a change matters.
   - Switch to `lab_mode: "editable"` or `"fill-blank"` with `runnable: true` and `starter_content` so learners run real code and click **Submit to tutor**.
   - Keep `stage_patch` hunks surgical (`highlight_lines`) so the learner tracks one invariant per beat.
2. **Mental models & system diagrams (`widget: "mindmap"` or `"whiteboard"`)**: Pair `lab` side-by-side (`split-horizontal`) with a `mindmap` (module/dataflow hierarchy) or `whiteboard` (stack frames, pointer diagrams, distributed request flows).
3. **Concept checks (`widget: "practice_cards"`)**: Use `drag_sort` for execution order / pipeline stages and `cloze_matrix` for complexity or API comparison tables.

## Teaching Loop

- Predict output before running code; diagnose real stdout/stderr when learners submit attempts.
- Verify non-trivial code snippets during `PLANNING` before presenting them on stage.
