# Phase 7 Round 2: Real DeepSeek API Findings

## 1. Run Summary (`deepseek-flash` / DeepSeek-V4.1-Flash)

- **Endpoint & proxy**: `GET /models` returned `deepseek-flash` and `deepseek-v4-pro` (`deepseek-chat` unavailable on this endpoint); Node 24 `fetch` requires `NODE_USE_ENV_PROXY=1` so the proxy injects the real key.
- **Trial #1 (guided prompt, `max_tokens=4096`)**: PASS (59.3s), 6/6 tool calls valid, 1 nudge at step 1, Q&A 1,394 chars.
- **Trial #2 (natural prompt, `max_tokens=4096`)**: FAIL (88.8s, 1/2 beats), exposed scaffold `max_tokens` truncation (empty stops on steps 1/2/9; `stage_mount_sim` JSON cut off mid-string twice at 3,310 and 2,126 chars; 2/10 = 20% failed tool calls) + 5 `math_append_step` batched before 1 `speak_beat`.
- **Trial #3 (natural prompt, `max_tokens=16384`)**: PASS (81.9s), 0 nudges, 8/8 tool calls valid (`invalidRate=0`), 2 beats + valid sim (`sim-shm-period`) + real Q&A + `resumeFromQa -> TEACHING`.

## 2. Observed Model Failure Modes & Risks

1. **Tool argument validity (`0%` once `max_tokens >= 16384`; `20%` under `max_tokens=4096`)**:
   - No schema or state-machine (`COURSE_TOOL_FORBIDDEN_IN_STATE`) errors occurred across all 24 tool calls in 3 runs.
   - However, `deepseek-flash` (default `effort: high`) spent **40,167 reasoning chars** on step 1 before calling `course_start_planning`; under tight `max_tokens` (4096), thinking + inline HTML causes mid-JSON truncation (`Unterminated string in JSON`).
2. **Visual-to-beat batching & beat length (`maxBeatsInOneStep=1`, zero over-paced multi-beat turns)**:
   - The model never emitted >3 `speak_beat` calls in a single turn (`beatsPerStep=[1, 1]`).
   - Instead, the opposite pacing flaw appeared twice: batching **3–5 `math_append_step` calls** silently before **1 long `speak_beat`** (260–310 chars), breaking the intended 1-visual-1-speak lockstep.
3. **`spoken_script` hygiene (0 hard violations, subtle TTS leak)**:
   - 0/5 beats triggered `COURSE_INVALID_SPOKEN_SCRIPT` (no `$`, `\cmd`, backticks, Markdown, or HTML).
   - Trial #3 still mixed bare English/Greek tokens (`omega`, `x`, `m`, `k`, `A`, `t`) into Chinese narration ("负的 omega 平方... 根号下 k 分之一"), which passes regex checks but degrades Chinese TTS prosody.
4. **Simulation HTML (`stage_mount_sim`) handshake & size**:
   - With the bundled skill template, Trial #1 and Trial #3 passed on the first attempt (`simViolations=0`, `hasDshSim=true`, `hasHostInit=true`, `hasSimInitAck=true`, `hasAppliedParams=true`, `hasExternalUrl=false`, 3 controls).
   - Bundle size reached **7,494 bytes** in Trial #3 — risky when output tokens are tight; prompts should cap minimal sims around <=4 KB.
5. **Raise-hand Q&A (`PAUSED_QA -> TEACHING`)**:
   - `qaForbiddenToolAttempts=0` in all 3 trials even with all 8 course tools exposed; `resumeFromQa` cleanly restored `TEACHING`.
   - Answers were overly long (**1,084–1,394 chars**, multi-section Markdown essays) for a quick in-class interruption.

## 3. Action Items for Phase 7 Round 3 (`prompts.ts` & Validators)

- Enforce **1 visual call -> immediate `speak_beat`** (explicitly forbid calling >1 `math_append_step` before speaking) and target **60–140 Chinese chars per beat**.
- Add a Chinese-TTS guidance line forbidding bare Latin/Greek variable letters (`omega`/`k`/`m`/`A`) inside `spoken_script` (use spoken Chinese names like "欧米伽"/"劲度系数").
- Guide `stage_mount_sim.html_bundle` to stay compact (~2–4 KB) and remind `PLANNING` not to stall when `bash` is unavailable.
- Tighten `buildCourseQaTutorPrompt` to default to concise **150–300 char** answers unless the learner asks for deeper derivation.

## 4. Round 3 Iteration Results (`deepseek-flash`, natural prompt, `max_tokens=16384`)

- **Run outcome**: **PASS** in **38.6s** (vs 81.9s in Round 2 Trial #3, -53%), `nudges=0`, `6/6` tool calls valid (`invalidRate=0`), `0` Host advisories triggered (`advisoriesReceived=[]`).
- **Before vs After comparison (Round 2 Trial #3 -> Round 3)**:
  - **Visual/Speak pacing**: `3× math_append_step -> 1 speak_beat` (`maxConsecutiveVisuals=3`) -> strict **1:1 alternation** (`math -> speak -> sim -> speak`, `maxConsecutiveVisuals=1`).
  - **Spoken beat length**: ~260–310 chars -> **142 / 108 chars** (both inside the 60–150 char target).
  - **Chinese TTS cleanliness**: bare ASCII/Greek tokens (`omega`, `k`, `m`, `x`, `A`, `t`) -> **0 bare tokens** (`spokenAdvisoriesAfterCommit=[[], []]`).
  - **Sim HTML bundle**: 7,494 bytes -> **2,900 bytes** (-61%, `<= 4 KB`, `hasDshSim/HOST_INIT/SIM_INIT_ACK/appliedParams=true`, `hasExternalUrl=false`, 3 controls).
  - **Raise-hand Q&A**: 1,084 chars with multi-level `##` headings -> **350 chars** (-68%) in 2 crisp plain paragraphs, `qaForbiddenToolAttempts=0`, `resumeFromQa -> TEACHING`.
  - **Step-1 reasoning**: 40,167 chars -> **15,019 chars** (-63%).
