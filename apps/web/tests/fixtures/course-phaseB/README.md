# course-phaseB fixtures

English | [中文](README.zh.md)

Replay inputs for `apps/web/tests/course-phaseB.e2e.ts` (course plugin ROADMAP "Phase B 验收标准").

- `lessons.ts` — deterministic replay script (4 turns: annotated poem canvas, editable SQL lab, PDF source stage + board, scrollable WebGL studio). The test writes it to a temp `replay.override.json` at boot.
- `econ-textbook.pdf` — 2-page synthetic textbook chapter copied into the test workspace (the "dropped" PDF).
- `textbook-page-2.png` — rendered page 2 of that PDF, sent as the source module's `preview_image_url`.
- `cjk-subset.otf` — glyph subset (poem characters only) of Noto Sans SC, SIL Open Font License 1.1, injected with a CJK-only `unicode-range` so screenshots render Chinese on font-less CI images.
