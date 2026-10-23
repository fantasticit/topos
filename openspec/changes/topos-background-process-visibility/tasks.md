# 任务

## v2：后台进程结束即退出

- [x] UX 初稿：`assets/screen-v2-running-only.svg`，覆盖部分退出与最后一条退出。
- [x] 更新 D6 与桌面规范，明确监控区只展示 `running`。
- [x] Red：模型与组件用例证明终态仍会显示（5 条如期变红）。
- [x] Green：派生层过滤全部非运行状态，删除终态汇总文案。
- [x] Wire：在真实侧边栏验证任务监控正常，已结束文案与终态卡片不存在。
- [x] 变异检验：反转运行状态筛选后 17 条用例变红，逐字节还原。
- [x] 完整验证：app 单测 597 文件 / 4028 条、浏览器测试 19 文件 / 75 条；typecheck、
      lint、Prettier 与生产构建全部通过。

## 0. 先查后改（已完成）

- [x] 把后台进程这条链读通：注册表住在哪、谁能列举、谁能停、命令在不在事件里。
      结论写进 `proposal.md` 的那张表。
- [x] **第 1 条的根因与用户描述不符，已如实记下**：不是投影把命令丢了，是工具结果
      从来不进帧流（`tool.finished` 按定义不带输出，唯一通道 `tool.progress` 全仓只有
      前台命令工具在发）。

## 1. UX 初稿与 spec（本提交）

- [x] 初稿 HTML 随仓：`assets/draft.html`，亮色直接打开、暗色用 `?scheme=dark`，配色直接 `<link>`
      引真实的 `tokens.css`，零颜色字面量。
- [x] 无头 Chrome **真渲染**亮暗两档：`assets/screen-v1-light.png` /
      `assets/screen-v1-dark.png`。暗色那张是在 `:root[data-scheme='dark']` 下渲染的。
- [x] `design.md` 与 `specs/topos-desktop/spec.md` 内嵌图、标明屏号 / 版本 / 日期 / 状态 /
      设计源，并记下交互约定、状态全集与验收映射。
- [x] **本提交只含初稿与 spec，界面实现在其后**——先后由 git 历史证明。

> **未决**：初稿已生成并发给上游转交用户，**用户尚未确认**。这一行不许被读成
> 「用户已确认」。后续若用户改口，按 `control/rules/ux-design-workflow.md` 先改图与 spec 的
> 版本、写明替代了哪一版，再改实现。

## 2. 协议与宿主

- [x] Red：`topos-core/test/tools/background-tools.test.ts`（5 条）与
      `topos-core/test/tools/bash-background.test.ts`（2 条）。
- [x] Green：`background-tools.ts` 的 `deliver`、`bash.ts` 后台分支的 `context.progress`。
- [x] Red：`topos-host/test/background-rpc.test.ts`（6 条）。
- [x] Green：`topos-host/src/background-rpc.ts`、`session-pools.ts` 的 `peek`、
      `control.ts` 里接上那两个名字。

## 3. 措辞与模型层

- [x] `@topos/ui` 的 `process-names.ts` 补 `BACKGROUND_STATUS_LABELS` 与
      `backgroundStatusLabelOf`（4 条用例）。
- [x] `model/activity/background-processes.ts`：纯函数派生 + `BackgroundProcessPort`
      这个口子的类型（13 条用例）。**类型住在 `model/`**：`ui/` 拿不到 `data/`、
      `application/` 拿不到 `data/` 与 `platform/`，而三层都要说得出"那一节收的是什么"。
- [x] `data/activity/background-commands.ts`：两条 RPC + 过闸（8 条用例）。
      两条同时接进 `ConversationService`（`model/` 出契约、`data/` 出实现）。

## 4. 界面

- [x] `ui/activity/BackgroundProcessList.tsx` + `background-processes.module.css`
      （16 条用例）。
- [x] `application/activity/use-background-processes.ts`：脉冲 + 只在有东西跑时轮询
      （13 条用例）。
- [x] **Wire**：`ConversationWorkspace.tsx` 取数并递给 `ActiveDock`，`GenericDock` 与
      `TeamActivityPanel` 各挂同一个组件（5 + 4 条用例，含一条整条链的集成用例）。

## 5. 验证

- [x] 变异检验：49 处，各改坏一次、`shasum` 核对逐字节还原。**一处杀不死并因此改了
      实现**（M48）：取数那一层原来用一个 `alive` 布尔挡"落在后面的答复"，而 effect
      每次重跑都会把它置回真——它只挡得住卸载，挡不住**切会话**。改成轮次号，并补了
      一条有区分力的用例（「切会话之后，上一条会话那次还在飞的答复不许落到屏幕上」）。
- [x] `pnpm --filter @topos/{app,core,host,ui} test`、两处 typecheck、eslint、prettier。

## 与初稿的出入

四处，逐条写在 `design.md` 的「实现与初稿 / 本文件早先版本的出入」一节：运行时长改用
既有的 `durationTextOf`、终态那一行不摆时刻（注册表没记收场时刻）、轮询的判据从"面板
可见"改成"还有没有在跑的"、徽章那个数把在跑的后台进程算进去。

## 已知口子

- **不是实时的**：界面看到的是上一次问到的那一份（`design.md` D2）。一条刚退出的
  进程会在屏幕上多活几秒。
- **终态会堆积**：会话级注册表本身不回收已收场的条目——那是 `background.ts` 的既有
  形状，本次不动。面板只摆最近 3 条并如实说省了多少。
- **拉不到时停在最后知道的那一份上**，且不另报一句：断线这件事外壳已经有一处在说。
  代价是宿主一直不答复时它就一直停在那儿。
- **重开会话之后，转录里那几张卡片的正文仍然是空的**：`replay.ts` 只投影失败的工具
  输出，成功的一个字都不投影（`tool.progress` 不是持久事实）。这一条对**所有**工具
  都成立，不是后台这一类特有的；治它要抬协议次版本并把每一个工具的全文推上日志，
  代价没有任何人算过，因此单独留一刀（`design.md` D1 的方案 B）。
