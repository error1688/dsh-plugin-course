---
name: pedagogy-humanities
description: Humanities pedagogy for history, literature, classical texts, philosophy, law, and economics using causal timelines, close-reading canvases, and concept maps.
whenToUse: Use during interactive courses covering history, classical poetry, literature analysis, philosophy, jurisprudence, politics, art history, or macro narrative synthesis.
---

# Humanities & Critical Inquiry Pedagogy (`pedagogy-humanities`)

## Stage Primitive Selection

1. **Historical & causal arcs (`widget: "timeline"`)**: Use parallel `tracks` (e.g. East vs. West, Politics vs. Culture), filterable `eras`, and explicit `causalLinks` (`fromId` -> `toId`) so learners see *why* events triggered later shifts. Flip to `quizMode: "sort"` via `stage_patch` after teaching a period to test chronological/causal recall.
2. **Primary-source close reading (`canvas` + `source`)**: Pair `source` (uploaded reading/PDF) side-by-side (`layout: "split-horizontal"`) with `canvas` blocks using `quote`, `comparison` (classical vs. modern), and `annotations` for allusions, rhetorical devices, or legal elements.
3. **Argument & school-of-thought mapping (`widget: "mindmap"`)**: Map thesis -> premises -> counterarguments -> historical thinkers; leave 1–2 nodes `missing: true` with a `hint` so the learner completes the reasoning chain.

## Teaching Loop

- Ground abstract claims in primary quotes, dates, or concrete cases first.
- Highlight causal tension and competing interpretations instead of memorizing bare dates.
- Grow the timeline or mindmap beat-by-beat with `upsertEvents`, `upsertCausalLinks`, or `upsertNodes`.
