# 提案：2026-10-29 用户报告的桌面端问题（合并交付）

## 来源

用户 2026-10-29 在同一次对话里报告了以下问题，要求拉取最新代码后修复：

1. 旧 `.topos` 数据存在后，应用打不开、一直停在载入，后台服务无法启动。
2. Windows 侧边栏与 macOS 侧边栏样式不一致，尤其是透明侧边设计。
3. 应用启动非常慢。
4. 每次打包都要跑一长串流程（包括测试用例），非常慢。
5. 开发流程异常缓慢。
6. （随后补充）部分文件无法预览：约 1.6 MB 的 pptx 提示「可能已损坏」，而 Microsoft PowerPoint 与 nslide 能打开；部分 html、docx 也有类似情况。

## 交付方式（用户裁决）

各问题先在独立 worktree 中分别诊断与实现。完成后用户要求 **「全部提交一个 PR 即可」**。这偏离了
`control/rules/git-workflow.md`「任务、worktree、分支、PR 一一对应」的约定；依据 `CLAUDE.md`
「用户指令始终高于本文件与 `control/rules/` 下的所有规则」，按用户指令合并为一个分支、一个 PR。
每个问题的提交仍各自成组，可以单独回滚。

诊断中需要推翻既有裁决的四项，由用户在同一次对话里逐项拍板（2026-10-29）：

- 随发行物的插件目录在启动时跳过逐字节摘要，用户安装的插件照旧全量校验；
- 打包与测试解耦，打包只构建；
- 只改根 `package.json` 的 `scripts` 时，推送门禁不再跑全仓；发版 CI 门禁只跑一次；
- 修复 Windows 暗色档标题栏与侧栏不同色，并在 Windows 11 上接 Mica，Windows 10 保持实色。**后被取代**：合流时 Windows 原生材质以 `main` 上的 #348 为准（Windows 11 DWM 系统背景、Windows 10 Acrylic），用户随后确认 Windows 10 与 macOS 一样保留透明度；本分支只保留实色档标题栏与侧栏同底。

## 各问题的归属

| #                                      | 根因与处置所在的 change                                                                  |
| -------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1                                      | `topos-desktop-startup-recovery`（tasks「旧数据根下后台服务起不来」）                    |
| 2                                      | `topos-windows-titlebar-surface`、`topos-windows-mica-sidebar`                           |
| 3                                      | `topos-bundled-catalog-trust`、`topos-portable-startup`（tasks「启动关键路径：第二轮」） |
| 4、5                                   | `topos-incremental-build`                                                                |
| 6                                      | `topos-pptx-preview`（tasks「带内嵌字体的演示文稿在主窗口打不开」）                      |
| 追加：团队分区偶发「未能加载」         | 本 change 的 tasks（插件内修复）                                                         |
| 追加：设置弹窗插件页每次打开都重新加载 | `topos-windows-material-plugin-return`（S3）                                             |

## 非目标

- 问题 6 中的 docx 与 html：本机 20 份 docx 经产线同一转换器全部转换成功，未能复现；html 没有样本。
  等待用户提供样本，不在本次交付范围内，不声称已修复。
