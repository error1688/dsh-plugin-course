# Release 说明索引 / Release Notes

本目录存放各版本的 GitHub Release 说明（中英双语），既可直接用于 `gh release create`，也会被 [`.github/workflows/release.yml`](../../.github/workflows/release.yml) 在打 Tag 或手动触发时自动读取。

## 已发布版本

| 版本 | Tag / 提交 | 适用 DSH 版本 | Release 说明 |
| --- | --- | --- | --- |
| `0.8.0-alpha.2`（预发布） | `v0.8.0-alpha.2` | `^0.4.0-rc.1` | [v0.8.0-alpha.2.md](v0.8.0-alpha.2.md) |
| `0.8.0-alpha.1`（预发布） | `v0.8.0-alpha.1` (`41eec4d`) | `^0.4.0-alpha.2` | [v0.8.0-alpha.1.md](v0.8.0-alpha.1.md) |
| `0.7.0-alpha.3`（预发布） | `v0.7.0-alpha.3` (`dbb61f7`) | `^0.4.0-alpha.2` | [v0.7.0-alpha.3.md](v0.7.0-alpha.3.md) |
| `0.7.0-alpha.2`（预发布） | `v0.7.0-alpha.2` (`5bd76f1`) | `^0.4.0-alpha.1` | [v0.7.0-alpha.2.md](v0.7.0-alpha.2.md) |
| `0.7.0-alpha.1`（预发布） | `v0.7.0-alpha.1` (`c549857`) | `^0.4.0-alpha.1` | [v0.7.0-alpha.1.md](v0.7.0-alpha.1.md) |
| `0.6.2` | `v0.6.2` (`6fd0b3d`) | `^0.3.0-rc.3` | [v0.6.2.md](v0.6.2.md) |
| `0.6.1` | `v0.6.1` (`8e8075e`) | `^0.3.0-rc.3` | [v0.6.1.md](v0.6.1.md) |
| `0.6.0` | `v0.6.0` (`f9b5c44`) | `^0.3.0-rc.3` | [v0.6.0.md](v0.6.0.md) |
| `0.5.1` | `v0.5.1` (`4410491`) | `^0.3.0-alpha.1` | [v0.5.1.md](v0.5.1.md) |
| `0.5.0` | `v0.5.0` (`df5935d`) | `^0.3.0-alpha.1` | [v0.5.0.md](v0.5.0.md) |
| `0.4.0` | `v0.4.0` (`bbcd10b`) | `^0.3.0-alpha.1` | [v0.4.0.md](v0.4.0.md) |
| `0.3.1` | `v0.3.1` (`f3ee014`) | `^0.3.0-alpha.1` | [v0.3.1.md](v0.3.1.md) |
| `0.3.0` | `v0.3.0` (`8bda246`) | `^0.3.0-alpha.1` | [v0.3.0.md](v0.3.0.md) |
| `0.2.0` | 未打 Tag (`2c170a1`) | `^0.3.0-alpha.1` | 见 [CHANGELOG.md](../../CHANGELOG.md#020---2026-12-11) |
| `0.1.0` | 未打 Tag (`cc936e4`) | `0.2.x` (`^0.2.3-alpha.4`) | 见 [CHANGELOG.md](../../CHANGELOG.md#010---2026-12-08) |

## 为已有 Tag 补发 GitHub Release

推送本仓库变更到 GitHub 后，可通过任意一种方式为已有 Tag 创建 GitHub Release：

1. **通过 GitHub CLI**：

```sh
gh release create v0.7.0-alpha.2 --title "v0.7.0-alpha.2" --notes-file docs/releases/v0.7.0-alpha.2.md --prerelease
```

2. **通过 GitHub Actions**：在仓库的 **Actions → Release → Run workflow** 中输入 `tag`（如 `v0.7.0-alpha.2`）运行即可自动创建或更新对应 Release（带 `-` 的版本号会自动标记 `--prerelease`）。

## 后续新版本发布清单

1. 在 DSH 源码中完成修改、测试并通过 `export-standalone.ts --version <X.Y.Z>` 更新 `dist-standalone/`。
2. 更新 `CHANGELOG.md` 并新增 `docs/releases/v<X.Y.Z>.md`。
3. 运行 `node scripts/verify-standalone.mjs` 确认独立包、清单、同步文件与文档全部校验通过。
4. 提交并打 Tag `v<X.Y.Z>`，按需更新 `README.md` / `README.en.md` 版本对照表后推送：

```sh
git tag -a v<X.Y.Z> -m "v<X.Y.Z>: <summary>"
git push origin main --follow-tags
```

推送 `v*` Tag 后，`.github/workflows/release.yml` 会自动校验独立包并发布对应的 GitHub Release。
