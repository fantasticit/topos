# 任务

## 1. UX 初稿与 spec

- [x] 1.1 五屏初稿出图并随仓归档（`assets/ux-0{1..5}-*.png`，源文件 `mock.html` + `render-ux.mjs`）
- [x] 1.2 `design.md` 内嵌五屏、记下五条决策（跨包怎么接、编辑入口摆哪、可编辑判据、空行、关闭时的在飞检查）
- [x] 1.3 `specs/agent-collaboration/spec.md` 写下行为场景并引用图
- [x] 1.4 初稿与 spec 单独成一个提交，实现在其后（先后由 git 历史证明）

**未决问题**：初稿是按用户原话画的，**尚未经用户确认**。「初稿已生成」不等于「用户已确认」。

## 2. 接入远程走弹窗

- [x] 2.1 Red：那一档不摆接入表单、按钮点开才有；关闭再打开从第一步开始
- [x] 2.2 Green：`RemoteAgentView` 拆成 `RemoteAgentForm`，外壳换 `AppModal`，正文按 `open` 条件渲染
- [x] 2.3 Wire：`CollaborationPane` 的 `external` 档补标题头与按钮，`AgentCatalogView.onRemote` 仍落这一档

## 3. 组建表单重排与多条示例问题

- [x] 3.1 Red：增删多行、空行不进盘、整栏缺席、回填成多行
- [x] 3.2 Green：`PromptRows` 子组件 + `TeamBuilder` 状态从 `readonly string[]` 改成带稳定键的行
- [x] 3.3 Refactor：版式两栏，`collaboration-pane.module.css` 的 `.teamBuilderGrid` 改列定义
- [x] 3.4 Wire：既有那几条用例（回填、缺席）跟着改到新控件上

## 4. 小队目录卡片网格 + 弹窗

- [x] 4.1 Red：给了位置走位置、不给退回列表；编辑入口只在工作区那几支上；`revision` 会变
- [x] 4.2 Green：`@topos/ui/surface.ts` 加 `TeamCatalogSlot`；`SummonCardTile` 加 `editActionOf`
- [x] 4.3 Wire：`WorkspaceRoutes` 造这块位置并接 `summon.onOpen` 刷新；`entry.tsx` 递下去

## 5. 验证

- [x] 5.1 三个包的用例、typecheck、eslint、prettier
- [x] 5.2 变异检验：逐处改坏、记录红了几条、逐字节还原
- [x] 5.3 `pnpm -F @topos/plugin-team build` 与 `pnpm -F @topos/ui build`（dev 上才不是旧产物）

## 已知口子

- **小队卡片上的编辑是「先读回原配置再进表单」**，读失败时错误落在这一屏的页面级 `Alert` 上，
  而此刻用户的视线在卡片网格上——那条提示在网格上方，滚动位置靠下时可能看不见。
  既有的列表形态有同一个口子，本次没有扩大也没有收窄它。
- **`revision` 只在这一屏自己改动时变**。别的地方（命令行、外部编辑 `TEAM.md`）改了小队，
  这一屏仍要等下一次 `summon.onOpen` 才看得到，与本次改动之前相同。
