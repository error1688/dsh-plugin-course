# dsh-plugin-course

Interactive course plugin (`@deepseek-ai/dsh-course`) for [deepseek-harness](https://github.com/deepseek-ai/deepseek-harness), built against commit `da0d9842`.

AI teacher with a two-stage flow (prep → teaching by beats): Math Board (KaTeX), Code Stage (CodeMirror 6), Interactive Sim (sandboxed iframe, `dsh-course-sim/v1`), TTS with N+1 prefetch (`ctx.textToSpeech`, speechSynthesis fallback, Edge-TTS stub), and raise-hand Q&A that forks a side session (`buildForkSeed` + `ctx.agents.createFromData`) and returns to the lesson.

## Layout
- `packages/experimental/course/` — the package (src, tests, DESIGN.md, PLAN-NEXT.md)
- `packages/experimental/course-bundle/` — one-click bundle (cordis.patch.yml, icon, 8 locales)
- `repo-patches/deepseek-harness-da0d9842.patch` — repo-level edits (package policy, tsconfig paths, lockfile)
- `harness/` — standalone single-file demo (`?demo=math|code|sim|qa`, `?voice=0|1`)
- `COURSE_TASK.md` — original task spec

## Use
```bash
git clone https://github.com/deepseek-ai/deepseek-harness && cd deepseek-harness && git checkout da0d9842
cp -r <this-repo>/packages/experimental/course <this-repo>/packages/experimental/course-bundle packages/experimental/
git apply <this-repo>/repo-patches/deepseek-harness-da0d9842.patch
pnpm install
```

Status: Phases 0–7 done (Typert remote wiring, /course, native QA conversation, beat buffer, streaming PCM audio + autoplay unlock, committedBeatSeq live cursor, replay-beat, TTS backend status bar), lifecycle tools, phase-scoped prompts, host advisories, real DeepSeek e2e on deepseek-flash); 79 unit tests + 1 key-gated e2e, tsc clean. Next: Phase 8 web E2E and gates.
