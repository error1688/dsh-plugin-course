# dsh-plugin-course

Interactive course plugin (`@deepseek-ai/dsh-course`) for [deepseek-harness](https://github.com/deepseek-ai/deepseek-harness), built against commit `da0d9842`.

AI teacher with a two-stage flow (prep → teaching by beats): Math Board (KaTeX), Code Stage (CodeMirror 6), Interactive Sim (sandboxed iframe, `dsh-course-sim/v1`), TTS with N+1 prefetch (`ctx.textToSpeech`, speechSynthesis fallback, Edge-TTS stub), and raise-hand Q&A that forks a side session (`buildForkSeed` + `ctx.agents.createFromData`) and returns to the lesson.

## Layout
- `packages/experimental/course/` — the package (src, tests, DESIGN.md)
- `repo-patches/deepseek-harness-da0d9842.patch` — repo-level edits (package policy, tsconfig paths, lockfile)
- `harness/` — standalone single-file demo (`?demo=math|code|sim|qa`, `?voice=0|1`)
- `COURSE_TASK.md` — original task spec

## Use
```bash
git clone https://github.com/deepseek-ai/deepseek-harness && cd deepseek-harness && git checkout da0d9842
cp -r <this-repo>/packages/experimental/course packages/experimental/
git apply <this-repo>/repo-patches/deepseek-harness-da0d9842.patch
pnpm install
```

Status: Phases 0–3 done; 46/46 unit tests, tsc clean. Not yet verified: real audio playback and live Host↔Client RPC streaming.
