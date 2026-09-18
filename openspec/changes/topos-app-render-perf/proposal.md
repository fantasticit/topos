## Why

用户报了四件事：对话历史多时严重卡顿；任务多时整个应用卡；模型回复中代码块闪烁；
打开长会话慢。逐条定位（jsdom 基准 + CPU profile + 真 Chromium 核对）后发现是同一个
形状：**界面状态挂在根组件一个 reducer 上，流式输出每一帧都让整棵树重渲**，而一路上
几乎没有一道 `memo`，有的几道又被每帧现造的对象、数组、函数打穿。首屏另有一个独立
问题：主包 4.4 MB，零懒加载。

## What Changes

- **身份稳定是约定**：凡是往下传、会被 `memo` 或 effect 依赖的值，身份只随它真正依赖的
  输入变。根组件的派生集中在 `app/composition/use-root-derivations.ts`；事件回调用
  `useStableCallback`（渲染期要调的函数不许用它）；数组身份靠 `useStableArray` 或
  reducer 保留。
- **转录的 memo 边界**：`TranscriptPane` 以 `samePaneProps` 比较，派生链整体记忆，
  用户消息与过程卡各自 `memo`。
- **Streamdown 的入参钉成模块常量**（`plugins`、`shikiTheme`、`components`），它的
  memo 与内部 Block 的 memo 都按引用比较。
- **高亮等整轮收场**：流式中的回复（含已定稿的前几段）不上色，整轮收场时一起上色。
- **流式帧走 `startTransition`**，状态、错误、队列等仍同步落地。
- **首屏按需加载**：mermaid、shiki 核心、设置、「我的文件」、目录页、三个插件页；
  启动后空闲时预取前几块。懒加载必须指向具体组件文件，不指向桶。
- **图标只保留 regular / bold / fill 三套粗细**，由构建插件剔除其余三套，并扫描打进包的
  每个源码模块，粗细不是字面量或不在清单里就让构建失败。

## Non-goals

- 不改状态架构（根部单 reducer）。这次是把它的代价降下来，不是换掉它。
- 不做虚拟滚动（理由见 `design.md`）。

## 状态

已实现，分支 `fix/app-render-perf`。
