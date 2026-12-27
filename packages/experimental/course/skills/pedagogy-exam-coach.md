---
name: pedagogy-exam-coach
description: Exam preparation, active recall, error-pattern diagnosis, and variant-drill pedagogy using cognitive practice decks and source-grounded homework surgery.
whenToUse: Use during interactive courses focused on exam prep, certifications, standardized tests, medicine/law memorization, homework error analysis, or rapid concept drills.
---

# Exam Coach & Error-Surgery Pedagogy (`pedagogy-exam-coach`)

## Stage Primitive Selection

1. **Source-grounded error surgery (`source` + `canvas`)**: When the learner uploads a homework photo, exam paper, or PDF, inspect it via `document_render`, mount `source` on the left (`split-horizontal`), and diagnose the *specific misconception* (not just the final answer) on `canvas`.
2. **Multi-format retrieval drills (`widget: "practice_cards"`)**: Mix all 5 cognitive drills inside a compact deck:
   - `flashcard` for definitions/rules;
   - `drag_sort` for multi-step procedures or diagnostic protocols;
   - `matching` for confusable terms/symptoms/statutes;
   - `categorize` for boundary-case classification;
   - `cloze_matrix` for side-by-side comparison tables and key formulas.
3. **Precision exam figures (`widget: "tikz_diagram"`)**: Reconstruct clean geometry, function, optics, or circuit exam diagrams directly from coordinates and equations using LuaLaTeX + `ctex` + `txfonts` + TikZ/PGFPlots, then highlight key points or equations step-by-step via `stage_patch({ spec_patch: { highlightAnnotationId } })`.
4. **Whiteboard scratchpad (`widget: "whiteboard"`)**: Let learners circle confusing steps on diagrams or work through an intermediate step for visual feedback.

## Teaching Loop

- Read the learner's `practice_submit_result` (`reviewIds`) and immediately generate a targeted variant card via `stage_patch({ spec_patch: { upsertCards: [...] } })` rather than repeating identical text.
- Emphasize *why distractors fail* and give compact memory hooks.
