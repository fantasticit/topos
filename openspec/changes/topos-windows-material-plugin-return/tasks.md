# 任务

- [x] 调查 Windows 材质与插件页面的现有接线，记录初步根因证据。
- [x] 生成 S1／S2 UX 初稿，写入 design 与 spec；状态为初稿，未取得用户确认。
- [x] 确认用户所指的是设置弹窗内的「外观」，并追到条件卸载与重新打开调用。
- [x] Red：新增 Windows 材质与重复打开行为回归用例；修改前分别失败 2 条与 1 条。
- [x] Green／Refactor／Wire：修复 Windows 壳与设置弹窗插件栏目。
- [x] 做变异检验：Windows 配置改回实底使 2 条变红；设置栏目取消保留使 1 条变红，均逐字节恢复。
- [x] 独立审查发现 Windows 材质库吞掉系统调用失败；改为 DWM 调用加回读、旧系统 Acrylic BOOL 检查，并复跑 Windows 目标编译。
- [x] 最终复核发现栏目连续停留四分钟后切走会立即释放；改为从切走时计时，模拟时间的回归用例先红后绿。
- [ ] 受影响包门禁：局部用例与 lint 已过，Windows 目标 Cargo 检查已过；应用 typecheck 与主分支同报 5 项既有错误，Sumi 本地依赖缺失。
- [ ] 初稿对照验收：目标浏览器夹具受既有 Vite 依赖扫描错误阻断，尚无实现截图。
- [ ] 在 Windows 真机或免安装包上复验系统材质合成与页面切换。

## S3：关闭整个设置弹窗后重新打开（2026-10-29 用户报告）

- [x] 诊断：设置弹窗在 `AppWorkspace` 中按浮层状态条件渲染，关闭即卸载保留表与 iframe；重开 `plugin.surface.open` 从 1 次变 2 次并出现加载占位。
- [x] 生成 S3 状态序列 UX 初稿 v3（亮／暗，真实 tokens.css + 无头 Chromium），写入 design 与 spec，删除「关闭仍卸载」「不属于本场景」两处排除句；状态为初稿，未取得用户确认。
- [x] Red：新增 `test/integration/settings-reopen.test.tsx`（穿过真实 `App`，5 条）与 `settings-plugin-pane` 中「带指定栏目重开」1 条。修改前 settings-reopen 失败 3 条（同一 iframe、inert 与焦点、关闭期间改外观）；「重开落在缺省栏目」与「重连」两条在旧代码上因整树卸载而平凡通过，作为新路径的守卫保留，区分力由下面的变异检验证明。
- [x] Green／Refactor／Wire：`LazyAppSettings` 首次打开后常驻，`AppWorkspace` 只传 `open`；`AppModal` 的 `open` 跟随浮层并显式 `destroyOnHidden={false}`；平台自有栏目只在打开时渲染，关闭时整块 `inert`，重开回到 `initialPane`；保留层关闭时活动键为空，复用 `useRouteSurfaceCache`（算法与上限未改）；保留键新增连接代次（宿主桥对象身份）。实现中发现 rc-dialog 的 `MemoChildren` 在不可见时冻结子树，`open=false` 传不进去，改为经上下文递入弹窗内容；未用 `forceRender`，因为它会让关闭的弹窗一直占着 rc-portal 的 Esc 栈。
- [x] 既有用例调整：`app.behavior.test.tsx`「打开设置后关闭」的关闭判据由「`[data-overlay="settings"]` 不在文档里」改为「整块 `inert`」，因为外壳按新裁决常驻。
- [x] 变异检验（均逐字节还原，`git diff --quiet` 确认）：
  - 改回条件渲染（`AppWorkspace` 恢复 `state.overlay === 'settings' && …`）：settings-reopen 红 4 条（同一 iframe、inert 与焦点、重开落点与重新取数、改外观）。
  - 去掉保留键里的连接代次：红 1 条（重连用例，新连接在关闭期间被悄悄打开 1 次）。
  - 去掉重开回到 `initialPane`：红 2 条。
  - 去掉上下文绕过、直接把内容作为 `AppModal` 子节点：settings-reopen 红 5 条。
- [x] 验证：`test/integration`、`test/app`、`test/features/{security,preferences,diagnostics}` 共 237 个文件 1473 条通过；浏览器用例 `settings-pane-padding`、`modal-titlebar` 17 条通过；app `tsc --noEmit` 与 `pnpm lint` 通过。
- [ ] 已知口子：主窗口 `WorkspaceRoutes` 的路由缓存键没有连接代次，重连后旧 iframe 仍靠 `PluginSurfaceHost` 随桥重开，不在本次范围。宿主 token 5 分钟 TTL 未改，保留期仍是 4 分钟。
- [ ] 真机：macOS／Windows 原生窗口亮暗与窄窗截图（本次未做）。

## S3 回归：iframe 版插件设置页只剩 150px（2026-10-29）

- [x] 现场：用户安装 #349 的 dmg 后，设置弹窗「Agent 对话」一格只显示到三个标签，输入框、说明与保存按钮全被裁掉。
- [x] 根因：S3 在滚动区 `.content` 与插件那一格之间加了常驻保留层 `.retainedSettingsSurface`，它只有 `min-height: 100%`、不是 flex 容器，不构成确定高度；页面布局插件格下 `height: 100%` 的链条在它这里断掉，iframe 退回缺省 150px。内嵌执行的插件格不走 iframe，不受影响，所以只有 iframe + 页面布局的那一格中招。既有几何夹具不含 iframe 也不含保留层，没拦住。
- [x] 修复：保留层改为竖向 flex（与插件那一格同一写法），并补 `.retainedSettingsSurface[hidden] { display: none; }`——作者样式的 `display` 会盖过浏览器给 `[hidden]` 的 `display: none`，不补则被保留、此刻不显示的那几格会叠出来。
- [x] 用例：`settings-pane-padding` 夹具新增 `mode=frame`，按真实五层（滚动区、保留层、插件格、宿主外框、iframe）摆放；断言 iframe 撑满滚动区可用高度、被隐藏的保留层不可见，Chromium 与 WebKit 各一条。修复前两条红（iframe 150px 对 655px）。变异：去掉 `display: flex` 红 2 条；去掉 `[hidden]` 规则红 2 条；均已还原。
- [ ] 真机：macOS 打包应用里打开「Agent 对话」确认完整显示；标题被裁一截的现象另查（不在这条高度链上，诊断未复现）。
