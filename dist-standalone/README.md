# @deepseek-ai/dsh-course

Standalone interactive multi-subject course plugin bundle for DeepSeek Harness (DSH).

This package combines the course runtime plugin (`@deepseek-ai/dsh-course`), its Web client stage, Learning Hub, pedagogy skills, and Cordis bundle patch (`cordis.patch.yml`) with prebuilt `lib/` artifacts so DSH can install it directly from Git without executing build scripts.

## Compatibility

- `engines.dsh`: `^0.4.0-alpha.1`
- Host services supplied by the running DSH installation via `peerDependencies`: `@deepseek-ai/cordis`, `@deepseek-ai/dsh-*`, `@deepseek-ai/dsh-text-to-speech`, `@deepseek-ai/dsh-text-to-speech-deepseek`, `@deepseek-ai/schemastery`, and `zod`.

## Install or update in DSH

Pin a full 40-character commit SHA (DSH 0.4+ in-app Git updates require moving between commit-pinned Git specs, because Git repositories do not expose a registry version list):

```sh
dsh plugin --profile web add "github:error1688/dsh-plugin-course#<40-char-commit>&path:dist-standalone"
```

Or install a release tag (to upgrade a tag install later, remove and re-add with the newer tag or commit SHA):

```sh
dsh plugin --profile web add "github:error1688/dsh-plugin-course#<tag>&path:dist-standalone"
```

## Manage, remove, and clean up learner data

```sh
dsh plugin --profile web list
dsh plugin --profile web remove @deepseek-ai/dsh-course
```

Before or after removing the plugin, clear persisted learner data from **Learning Hub -> Profile -> Clear learning brain** (which also cancels plugin-managed review schedules), or manually delete `<DSH_HOME>/storages/course_brain` and check **Schedules** for any remaining review tasks.
