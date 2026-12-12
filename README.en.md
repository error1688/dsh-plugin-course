# Interactive Course Plugin · dsh-plugin-course

[中文](README.md) | English

An AI teacher for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH).

Say "teach me simple harmonic motion" and it prepares the lesson first, then teaches it in short steps: writing formulas on a board, editing code, running a small animation you can play with, and explaining it all out loud. Lost on a step? Click it, ask in a side window, and pick up right where you left off.

It works best for math, physics, and programming, where you learn by deriving, trying, and watching.

## What a lesson looks like

![A lesson in progress: chat on the left; board, code, and a live spring simulation on the right](docs/screenshot.png)

A course stage opens on the right side of the screen, in three parts:

- **Board**: formulas and derivations, one step at a time.
- **Code**: example code that changes as the lesson goes.
- **Simulation**: a small interactive experiment, like dragging a "mass" slider to see how a spring's motion changes.

How a lesson runs:

1. **Prep**: the teacher checks the math, runs the code, and tests the animation before starting.
2. **Teaching**: one to three short steps at a time, each one "something changes on screen + a sentence or two of narration", so the screen never floods.
3. **Quick checks**: at key points you get a multiple-choice question, a short answer, or "predict what the animation does next". Answer or skip.
4. **Raise your hand**: click the step on the board you don't get (code and simulation work too). Narration pauses and a separate Q&A window opens with that step attached. Tap "Back to class" to continue.
5. **Wrap-up**: a short recap at the end.

Any step can be replayed.

## Install

Requires DSH `0.3.0-alpha.1` or a newer 0.3 release. In a terminal:

```sh
dsh plugin --profile web add "github:error1688/dsh-plugin-course#f3ee014184bf1878897e5949f4a46749c1cb2599&path:dist-standalone"
```

The plugin turns itself on after installing. No setup needed.

Still on DSH 0.2.x? Use commit `cc936e47061cc4da303eb6f5c6b29838159c6015` instead (plugin 0.1.0).

## Your first lesson

1. In DSH on the web, type `/course` in the chat box. The course stage opens on the right.
2. Say what you want to learn, for example:
   - "Teach simple harmonic motion as an interactive course"
   - "Walk me through binary search from scratch"
   - "Explain Taylor series with a graph where I can change the order"

## About the voice

- Signed in to DeepSeek or set up a DeepSeek API key: DeepSeek cloud voice, billed per character.
- Otherwise: your browser's built-in speech.
- If the browser can't speak either: silent playback, the screen still moves along.

Browsers only play sound after you click the page, so click once when the stage first opens.

## Uninstall

```sh
dsh plugin --profile web remove @deepseek-ai/dsh-course
```

## Current limits

- Experimental. The interface and behavior may change.
- The web end-to-end tests are written but haven't been run in a real browser yet, and sound playback hasn't been checked on a real device. Please open an Issue if something breaks.
- Narration is tuned for Chinese. Other languages work but aren't tuned (the interface is translated into 8 languages).

## For developers

| Folder | What's in it |
|---|---|
| `dist-standalone/` | The packaged plugin; the install command above installs this |
| `packages/experimental/course/` | Source, tests, design notes (`DESIGN.md`) |
| `packages/experimental/course-bundle/` | One-click bundle for use inside the DSH repo |
| `apps/web/tests/` | Web end-to-end test and replay fixtures |
| `repo-patches/` | Small edits needed when dropping the source into the DSH repo |

To develop inside the DSH source:

```bash
git clone https://github.com/deepseek-ai/deepseek-harness
cd deepseek-harness && git checkout dsh-v0.3.0-alpha.1
cp -r <this-repo>/packages/experimental/course <this-repo>/packages/experimental/course-bundle packages/experimental/
git apply <this-repo>/repo-patches/deepseek-harness-dsh-v0.3.0-alpha.1.patch
pnpm install
```

After changes, regenerate `dist-standalone/` with `packages/experimental/course/scripts/export-standalone.ts`, then run `node scripts/verify-standalone.mjs` to validate the standalone package.

## Changelog & releases

- Changelog: [CHANGELOG.md](CHANGELOG.md)
- Release notes: [docs/releases/](docs/releases/README.md) (latest: [v0.3.1](docs/releases/v0.3.1.md))

## License

[MIT](LICENSE)
