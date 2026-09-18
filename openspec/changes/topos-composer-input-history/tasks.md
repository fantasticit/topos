# 任务

- [x] 纯函数：`inputHistoryOf`（取历史）与 `stepInputHistory`（上下键状态机），7 条用例。
- [x] 编辑器：`composer-history.ts` 接管上下键（首行 / 末行判定、菜单优先、编辑即退出、
      芯片恢复），6 条用例。
- [x] 接线：根组件 → `AppComposerDock` → `ComposerDock` → `AppComposer` → 编辑器；
      流式期间历史身份稳定（`useInputHistory` + `useStableArray`）。App 层 1 条、身份 2 条。
- [x] 变异检验：去掉首行判定、去掉编辑即退出、断开 `ComposerDock` 那一层传递，各红 1 条。

## 已知口子

- 首行 / 末行按段落与硬换行判定，不按软折行：一句很长、在屏幕上折成多行的正文，光标
  在视觉上的第二行时按 ↑ 也会翻历史（同多数聊天输入框）。
