# @deepseek-ai/dsh-course

Standalone interactive math and programming course plugin bundle for DeepSeek Harness (DSH).

This package combines the course runtime plugin (`@deepseek-ai/dsh-course`), its tri-pane Web client stage, teaching skill, and Cordis bundle patch (`cordis.patch.yml`) with prebuilt `lib/` artifacts so DSH can install it directly from Git without executing build scripts.

## Compatibility

- `engines.dsh`: `^0.3.0-rc.3`
- Host services supplied by the running DSH installation via `peerDependencies`: `@deepseek-ai/cordis`, `@deepseek-ai/dsh-*`, `@deepseek-ai/dsh-text-to-speech`, `@deepseek-ai/dsh-text-to-speech-deepseek`, `@deepseek-ai/schemastery`, and `zod`.

## Install in DSH

Pin a full 40-character commit SHA from this repository so `dsh plugin update` tracks updates cleanly:

```sh
dsh plugin --profile web add github:deepseek-ai/dsh-plugin-course#<40-char-commit>
```

If this package lives in a subdirectory of the repository (for example `dist-standalone`), append `&path:<subdir>` (note the colon):

```sh
dsh plugin --profile web add "github:deepseek-ai/dsh-plugin-course#<40-char-commit>&path:dist-standalone"
```

## Manage or remove

```sh
dsh plugin --profile web list
dsh plugin --profile web remove @deepseek-ai/dsh-course
```
