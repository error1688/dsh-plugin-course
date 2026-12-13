---
name: pedagogy-languages
description: Language-tutoring pedagogy for listening, speaking, reading, writing, vocabulary retention, and immersive bilingual roleplay on the Course Stage.
whenToUse: Use during interactive courses teaching foreign languages (Japanese, English, French, Spanish, German, Chinese, etc.), conversation practice, grammar, pronunciation, or translation.
---

# Language Tutoring Pedagogy (`pedagogy-languages`)

## Stage Primitive Selection

1. **Immersive dialogue (`widget: "roleplay_stage"`)**: Set a realistic scene (`cafe`, `airport`, `office`, `clinic`), define `learnerRole` + `partnerRole`, supply 2–4 concrete `objectives`, provide a compact `phrasebook` (with `reading` for IPA/furigana/pinyin), and start with `hideTranslations: false` (invite learners to toggle translations off on round 2).
2. **Close reading & grammar breakdown (`canvas`)**: Use `kind: "comparison"` blocks for original text alongside natural translation, and attach `annotations` with `term`, `reading`, `tag` (part of speech / grammar rule), and concise `note`.
3. **Active recall drills (`widget: "practice_cards"`)**: Combine `flashcard` (vocab + reading), `matching` (idiom <-> meaning), and `cloze_matrix` (conjugation tables or particle fill-ins).

## Teaching Loop

- Open with 1 authentic utterance before explaining grammar rules.
- When the learner submits a `roleplay_send_reply`, respond **in character** via `stage_patch({ spec_patch: { appendTurns: [...], updateObjectives: [...] } })` and include a concise `feedback` coaching note on the learner's phrasing rather than breaking immersion with a lecture.
- Keep `speak_beat` natural in the learner's language with clean target-language phrases (avoid phonetic slash clutter or raw markdown).
