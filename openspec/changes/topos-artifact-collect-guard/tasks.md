# 任务：交付目录的体量闸门与转录内产物折叠

## UX 前置（`rules/ux-design-workflow.md`）

- [x] 屏 1 初稿（亮 / 暗两版）落在 `assets/`，源文件同目录：`ux-01-turn-artifacts.html`
- [x] `design.md` 内嵌图片，标明屏号、版本、日期、状态与设计源
- [x] 交互约定与验收映射写进 `design.md`
- [ ] 用户确认（**尚未确认**：图为初稿，不得记作已确认）

## 收录侧（`@topos/plugin-artifact`）

- [x] Red：文件数超上限时整批不收、刚好等于上限时照收、被挡时一个字节都没读
- [x] Green：`OUTPUT_COLLECT_LIMIT` + `collectOutputDir` 返回 `{ collected, skipped }`
- [x] Wire：`register.ts` 把 `skipped` 转成一条 `topos.artifact.collect-skipped` 警示通知
- [x] Wire 用例：跑完一轮真的收到那条通知（`artifact-wire.test.ts`）

## 展示侧（`@topos/app`）

- [x] Red：一轮上千件产物时只画 10 行 + 折叠行；正文不被挤出窗口
- [x] Green：折叠发生在窗口截断之前
- [x] Wire：折叠行接上「打开资料库」

## 验证

- [x] 变异检验（六处，全部被杀死）：
  - 闸门阈值放大 100 倍（等于关掉）→ 红 3 条
  - 闸门比较符 `>` 改成 `>=`（边界）→ 红 15 条
  - 挡下时不发通知 → 红 1 条（`artifact-wire.test.ts` 那条 Wire 用例）
  - 折叠上限放大到 100000（等于不折）→ 红 6 条
  - 折叠挪到窗口截断之后 → 红 2 条，含「正文没有被产物挤出窗口」
  - 棚层丢掉已折叠的计数 → 红 2 条
- [x] `@topos/plugin-artifact` 258 条、`@topos/app` 2757 条全绿；两包 typecheck 与 lint 干净
- [x] `@topos/cli`、`@topos/host` typecheck 干净
- [x] **既有失败已对照基线**：`@topos/host` 19 条红（治理审计、后台进程、守护进程接管），
      在 `origin/main` 上逐条相同，与本次改动无关；`AppWorkspace.tsx` 的 `max-lines`
      同样在 main 上就已经红。两者都不是本次引入，也**不因本次改动而被修掉**。

## 已知口子

- 单文件大小没有闸门（5GB 的交付物仍会被整个读进内存）。
- 上限是硬编码常量，不可配置。
- 已经被灌进资料库的存量记录不清理，资料库页仍会列出它们。
