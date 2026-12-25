# @deepseek-ai/dsh-course

Standalone interactive multi-subject course plugin bundle for DeepSeek Harness (DSH).

This package combines the course runtime plugin (`@deepseek-ai/dsh-course`), its Web client stage, Learning Hub, pedagogy skills, and Cordis bundle patch (`cordis.patch.yml`) with prebuilt `lib/` artifacts so DSH can install it directly from Git without executing build scripts.

## Compatibility

- `engines.dsh`: `^0.4.0-alpha.1`
- Host services supplied by the running DSH installation via `peerDependencies`: `@deepseek-ai/cordis`, `@deepseek-ai/dsh-*`, `@deepseek-ai/dsh-text-to-speech`, `@deepseek-ai/dsh-text-to-speech-deepseek`, `@deepseek-ai/schemastery`, and `zod`.

## Install in DSH

Pin a full 40-character commit SHA (required for in-app Git updates in DSH 0.4+) or install a release tag:

```sh
dsh plugin --profile web add "github:error1688/dsh-plugin-course#<40-char-commit>&path:dist-standalone"
```

Or install from a specific tag:

```sh
dsh plugin --profile web add "github:error1688/dsh-plugin-course#<tag>&path:dist-standalone"
```

## Manage or remove

```sh
dsh plugin --profile web list
dsh plugin --profile web remove @deepseek-ai/dsh-course
```
