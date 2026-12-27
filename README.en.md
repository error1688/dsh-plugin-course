# Interactive Course Plugin · dsh-plugin-course

[中文](README.md) | English

Adds an AI teacher to [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) that can teach almost anything.

Say "walk me through Li Bai's Quiet Night Thought", "teach me SQL GROUP BY" or "help me practise ordering coffee in French". It prepares the lesson first, then teaches in short steps: it writes on a board, annotates the text, edits code and runs small hands-on demos on a stage beside the chat, while explaining out loud. Raise your hand whenever you are lost, then pick up where you left off. After class, the key points become review cards and you get reminded to review them.

![The course screen: chat on the left, the lesson stage on the right](docs/screenshots/stage.png)

## What it can teach

It is no longer limited to maths and code. The teacher picks the right tool for the content:

| Topic | What appears on stage |
|---|---|
| Maths, physics | Step-by-step derivations, precise TikZ vector figures drawn from equations and coordinates, small demos with sliders |
| Programming, databases | Code you can edit and run right there (Python, JavaScript, TypeScript, SQL and more) |
| Literature, languages, history | Original text with pronunciation and notes, side-by-side translation, timelines |
| Textbooks, papers | The PDF or image you drop in, shown on stage while it is explained |
| Drawing, design | A whiteboard you can draw on together |
| Speaking, communication | A role-play scene: you and a character take turns, with coaching notes |
| Review, exam prep | Practice cards, mind maps, quizzes with three levels of hints |

<table>
<tr>
<td><img src="docs/screenshots/poem.png" alt="Close reading of a classical poem"></td>
<td><img src="docs/screenshots/sql-lab.png" alt="SQL lab: edit, run, see results"></td>
</tr>
<tr>
<td align="center">Close reading: tap a word for its reading and note</td>
<td align="center">SQL lab: edit, press Run, see results</td>
</tr>
<tr>
<td><img src="docs/screenshots/roleplay.png" alt="Ordering coffee in a Paris café role-play"></td>
<td><img src="docs/screenshots/studio.png" alt="Interactive 3D demo"></td>
</tr>
<tr>
<td align="center">Role-play: ordering at a Paris café</td>
<td align="center">Interactive demo: drag a slider, watch it change</td>
</tr>
</table>

## How a lesson goes

1. **Start**: type `/course` or `/course <topic>` in the chat, optionally with files attached. You can also select some text and choose "Teach on stage".
2. **Prepare**: the teacher lists the steps it will cover, and you can watch the progress.
3. **Teach**: one short step at a time. Pause, change speed (0.75x to 1.75x), scroll back through the captions, or replay a step.
4. **Steer**: buttons under the player ("Slower", "Faster", "Try an analogy", "Let me try") change how the next step is taught.
5. **Raise your hand**: tap "Raise hand" or the part of the stage you don't get. Quick questions pop up ("Explain simply", "Give an analogy", "Counterexample / pitfall", "Quick exercise"), or type or speak your own. Tap "Back to class" to continue.
6. **Quiz**: questions at the key moments. Stuck? Ask for a hint, in three levels from a nudge to a half-worked answer.
7. **Finish**: you get a summary and other ways to look back at the lesson.

## After class: take it with you and review

Each lesson can be viewed in several ways:

- **Notes**: tidy notes with pictures, exportable as Markdown, a single HTML file that opens offline, or a LuaLaTeX-typeset `.tex` source and PDF (ctex for Chinese, txfonts Times math, TikZ vector figures).
- **Mind map**: the structure of what you learned.
- **Two-host podcast**: two voices talk the lesson through.
- **Flashcards**: question/answer cards drawn from the lesson, exportable as a CSV that Anki can import.

A **Learning Hub** appears in the left sidebar:

- **Course library**: every lesson you've taken, resumable in one tap.
- **Due reviews**: review cards scheduled around forgetting, with today's count on the sidebar. You can set a daily reminder time.
- **Knowledge star map**: what you've learned and how well you know it, with links across subjects.
- **Learner profile**: tell the teacher your background and the analogies you like ("I'm a frontend developer and like cooking analogies"); every later lesson follows it, so you never have to introduce yourself again.

<table>
<tr>
<td><img src="docs/screenshots/notes.png" alt="Notes view"></td>
<td><img src="docs/screenshots/reviews.png" alt="Due reviews in the Learning Hub"></td>
</tr>
<tr>
<td align="center">Notes view, exportable</td>
<td align="center">Learning Hub: due reviews</td>
</tr>
</table>

## Install

**DSH `0.4.0-rc.1` or later 0.4 releases** (current pre-release `v0.8.0-alpha.2`):

```sh
dsh plugin --profile web add "github:error1688/dsh-plugin-course#v0.8.0-alpha.2&path:dist-standalone"
```

**DSH `0.4.0-alpha.2` / `0.4.0-alpha.3` users: use `v0.8.0-alpha.1`; DSH `0.4.0-alpha.1` users: use `v0.7.0-alpha.2`; DSH `0.3.0-rc.3` – `0.3.x` users: keep using `v0.6.2`** (DSH 0.4 automatically rejects and rolls back incompatible plugin versions):

```sh
dsh plugin --profile web add "github:error1688/dsh-plugin-course#v0.6.2&path:dist-standalone"
```

It is enabled right away; nothing else to configure. In DSH 0.4+, pin a full 40-character commit SHA instead of a tag if you want in-app Git updates.

### Version matrix

| Your DSH version | Recommended plugin | Install ref |
|---|---|---|
| `0.4.0-rc.1` and later `0.4.x` | `v0.8.0-alpha.2` (pre-release) | `#v0.8.0-alpha.2&path:dist-standalone` |
| `0.4.0-alpha.2` – `0.4.0-alpha.3` | `v0.8.0-alpha.1` (pre-release) | `#v0.8.0-alpha.1&path:dist-standalone` |
| `0.4.0-alpha.1` | `v0.7.0-alpha.2` (pre-release) | `#v0.7.0-alpha.2&path:dist-standalone` |
| `0.3.0-rc.3` – `0.3.x` | `v0.6.2` | `#v0.6.2&path:dist-standalone` |
| `0.3.0-alpha.1` | `v0.5.1` | `#v0.5.1&path:dist-standalone` |
| `0.2.x` | `0.1.0` (original 3-pane only) | `#cc936e47061cc4da303eb6f5c6b29838159c6015&path:dist-standalone` |

## About sound

- Signed in to DeepSeek or have a DeepSeek API key set: DeepSeek cloud voice, billed per character. The podcast and role-plays use two different voices.
- Otherwise: the browser's built-in speech.
- If the browser can't speak either: silent playback; captions and visuals still run.

Browsers need one click on the page before they play sound, so click once when the stage first opens. Asking by voice needs microphone permission.

## Add your own teaching style

The plugin ships 8 teaching guides (STEM, coding, humanities, languages, visual design, exam prep, communication, everyday skills), and the teacher picks one to fit the lesson. To have it teach a kind of content your way, write a Markdown file and put it in the folder set by the `customSkillsDir` option. No code needed.

## Uninstall

```sh
dsh plugin --profile web remove @deepseek-ai/dsh-course
```

## Current limitations

- Still experimental; the UI and behaviour may change.
- All web tests run in a real browser, but real cloud voice playback and microphone questions haven't been tried on a real device yet. Please open an issue if something breaks.
- TikZ vector figures and PDF handouts need TeX Live on your machine (LuaLaTeX, ctex with its luatexja dependency, pgfplots, txfonts, plus `pdftocairo` or `dvisvgm`); without it figures fall back to the equations and TikZ source, and `.tex` export still works.
- Rust, Go and C/C++ labs need the compiler installed on your machine. For security, host `bash`/`sh` execution is disabled in code labs; labs validate against the mounted stage file/language and clamp default `workspace-write` sessions to `read-only` unless you explicitly grant session permissions.
- "Study together" (sharing a lesson) needs DSH's separate LiveShare plugin; privileged host execution and Personal Learning Brain mutations are restricted to the host owner.

## For developers

| Folder | Contents |
|---|---|
| `dist-standalone/` | The packaged plugin; the install command above installs this |
| `packages/experimental/course/` | Source, tests, design doc `DESIGN.md` |
| `packages/experimental/course-bundle/` | One-step bundle for use inside the DSH repo |
| `apps/web/tests/` | Web end-to-end tests and replay data |
| `repo-patches/` | The small changes needed in the DSH source tree |

Developing inside the DSH source:

```bash
git clone https://github.com/deepseek-ai/deepseek-harness
cd deepseek-harness && git checkout dsh-v0.4.0-rc.1
cp -r <this repo>/packages/experimental/course <this repo>/packages/experimental/course-bundle packages/experimental/
git apply <this repo>/repo-patches/deepseek-harness-dsh-v0.4.0-rc.1.patch
pnpm install
```

After changes, regenerate `dist-standalone/` with `packages/experimental/course/scripts/export-standalone.ts`, then run `node scripts/verify-standalone.mjs`.

## Changelog

- [CHANGELOG.md](CHANGELOG.md)
- Release notes: [docs/releases/](docs/releases/README.md) (latest pre-release: [v0.8.0-alpha.2](docs/releases/v0.8.0-alpha.2.md) · DSH 0.3 stable: [v0.6.2](docs/releases/v0.6.2.md))

## License

[MIT](LICENSE)
