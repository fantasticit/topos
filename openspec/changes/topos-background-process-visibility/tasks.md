# 任务

## 0. 先查后改（已完成）

- [x] 把后台进程这条链读通：注册表住在哪、谁能列举、谁能停、命令在不在事件里。
      结论写进 `proposal.md` 的那张表。
- [x] **第 1 条的根因与用户描述不符，已如实记下**：不是投影把命令丢了，是工具结果
      从来不进帧流（`tool.finished` 按定义不带输出，唯一通道 `tool.progress` 全仓只有
      前台命令工具在发）。

## 1. UX 初稿与 spec（本提交）

- [x] 初稿 HTML 随仓：`assets/draft.html` / `assets/draft-dark.html`，配色直接 `<link>`
      引真实的 `tokens.css`，零颜色字面量。
- [x] 无头 Chrome **真渲染**亮暗两档：`assets/screen-v1-light.png` /
      `assets/screen-v1-dark.png`。暗色那张是在 `:root[data-scheme='dark']` 下渲染的。
- [x] `design.md` 与 `specs/topos-desktop/spec.md` 内嵌图、标明屏号 / 版本 / 日期 / 状态 /
      设计源，并记下交互约定、状态全集与验收映射。
- [x] **本提交只含初稿与 spec，界面实现在其后**——先后由 git 历史证明。

> **未决**：初稿已生成并发给上游转交用户，**用户尚未确认**。这一行不许被读成
> 「用户已确认」。后续若用户改口，按 `rules/ux-design-workflow.md` 先改图与 spec 的
> 版本、写明替代了哪一版，再改实现。

## 2. 协议与宿主

- [x] Red：`topos-core/test/tools/background-tools.test.ts`（5 条）与
      `topos-core/test/tools/bash-background.test.ts`（2 条）。
- [x] Green：`background-tools.ts` 的 `deliver`、`bash.ts` 后台分支的 `context.progress`。
- [x] Red：`topos-host/test/background-rpc.test.ts`（6 条）。
- [x] Green：`topos-host/src/background-rpc.ts`、`session-pools.ts` 的 `peek`、
      `control.ts` 里接上那两个名字。

## 3. 措辞与模型层

- [ ] `@topos/ui` 的 `process-names.ts` 补后台进程状态那张表与查表函数。
- [ ] `@topos/app` 的 `model/activity/background-processes.ts`：纯函数派生
      （排序、终态钳制、计数）。
- [ ] `@topos/app` 的 `data/activity/background-commands.ts`：两条 RPC。

## 4. 界面

- [ ] `ui/activity/BackgroundProcessList.tsx` + 样式。
- [ ] `application/activity/use-background-processes.ts`：按可见性与"还有没有在跑的"
      决定要不要轮询。
- [ ] **Wire**：`ConversationWorkspace.tsx` 传下去，`GenericDock` 与 `TeamActivityPanel`
      各挂一处。Wire 未完成不算完成。

## 5. 验证

- [ ] 变异检验：逐条改坏实现、记录红了几条、`shasum` 核对逐字节还原。
- [ ] `pnpm --filter @topos/{app,core,host} test`、两处 typecheck、eslint、prettier。

## 已知口子

- **不是实时的**：界面看到的是上一次问到的那一份（`design.md` D2）。一条刚退出的
  进程会在屏幕上多活几秒。
- **终态会堆积**：会话级注册表本身不回收已收场的条目——那是 `background.ts` 的既有
  形状，本次不动。面板只摆最近 3 条并如实说省了多少。
- **轮询只在面板展开时走**，收成徽章时停；因此徽章上不带后台进程的计数。
- **重开会话之后，转录里那几张卡片的正文仍然是空的**：`replay.ts` 只投影失败的工具
  输出，成功的一个字都不投影（`tool.progress` 不是持久事实）。这一条对**所有**工具
  都成立，不是后台这一类特有的；治它要抬协议次版本并把每一个工具的全文推上日志，
  代价没有任何人算过，因此单独留一刀（`design.md` D1 的方案 B）。
