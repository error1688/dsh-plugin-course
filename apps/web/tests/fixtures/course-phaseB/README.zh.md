# course-phaseB 测试文件

[English](README.md) | 中文

`apps/web/tests/course-phaseB.e2e.ts` 的回放输入（course 插件 ROADMAP“Phase B 验收标准”）。

- `lessons.ts` — 确定性回放脚本（4 轮对话：批注古诗画布、可编辑 SQL 实验、PDF 资料舞台与板书、可滚动 WebGL 演示）。测试启动时将其写入临时 `replay.override.json`。
- `econ-textbook.pdf` — 复制到测试工作区的 2 页合成教材章节（模拟用户拖入的 PDF）。
- `textbook-page-2.png` — 该 PDF 第 2 页的渲染图，作为资料模块的 `preview_image_url` 发送。
- `cjk-subset.otf` — Noto Sans SC 的字形子集（仅含诗句字符，采用 SIL Open Font License 1.1），通过仅限 CJK 的 `unicode-range` 注入，使无中文字体的 CI 镜像也能在截图中正确渲染中文。
