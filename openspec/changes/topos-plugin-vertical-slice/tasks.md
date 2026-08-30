# 任务

## W0：统一基础设施

- [ ] 加深 `KernelPluginRegistry`：runtime/capability/control/CLI/lifecycle/diagnostic/scoped-service
- [ ] 全部贡献带 owner，冲突 fail closed，activate 原子回滚，`disposePlugin` 全量撤销
- [ ] 建 generic installer 与 host/CLI Adapter
- [ ] 建 `@topos/builtin-plugins`，成为唯一官方插件聚合 import 点
- [ ] 建 `@topos/ui-extension` 与十个 slot 的 registry、scope、排序、冲突、订阅、dispose
- [ ] 建 `PluginPresentationManifest` 与有限 `SummarySpec`
- [ ] 动态 `ui/index.js` 改为显式 `activateUi`，保留同 realm 安全事实与故障隔离
- [ ] fixture 同时贡献所有面；除 fixture/catalog 外通用宿主零 diff

## W1：automation 参考纵切

- [ ] runtime/tool/prompt/capability 由插件 activate 注册
- [ ] RPC、dispatch、outcome、store 与错误翻译归插件 control Implementation
- [ ] 调度循环、探针、downtime、结局观察归 process lifecycle
- [ ] CLI parse/help/execute/format 归插件 CLI contribution
- [ ] health/diagnostic 归插件 diagnostic contribution
- [ ] Automation 整屏归插件 `nav.item` + `panes.route`，不进入 App LiveState
- [ ] 删除 host automation 专项文件、CLI automation 专项文件和 App automation 硬路由
- [ ] deletion test 与 restartRequired 时序用例通过

## W2：轻量运行时插件

- [ ] context：prompt/interceptor/config/usage/run lifecycle/呈现
- [ ] wiki：prompt/tool/slash/config/呈现
- [ ] image-understanding：model slot/tool/呈现
- [ ] image-generation：model slot/tool/L0 image/可选 L1 renderer

## W3：管理与持久化插件

- [ ] artifact：runtime/CLI/RPC/workspace store/row/turnTail
- [ ] skill：runtime/CLI/RPC/doctor/tab/plus/mention
- [ ] MCP：CLI/RPC/workspace+run lifecycle/tab/动态工具呈现
- [ ] app-theme：runtime/RPC/process watcher/settings
- [ ] memory：runtime/RPC/model slots/workspace lifecycle/settings

## W4：工作项地基

- [ ] work 发布 scoped store/executor/ownership services
- [ ] runtime/RPC/workspace+run lifecycle/work row/assignee/tool 呈现归插件
- [ ] 既有消费者通过依赖解析取得服务，不再由 host 手工传表

## W5：派生运行与团队

- [ ] subagent：runtime/session lifecycle/executor/专家 tab+plus+mention/row/process
- [ ] workflow：runtime/CLI/source/executor/process 呈现
- [ ] team：runtime/RPC/workspace+session lifecycle/executor/团队 UI/member row+process

## W6：退役旧路径与门禁

- [ ] 删除 `CAPABILITY_BLOCKS` 与 CLI 隐式目录
- [ ] 删除 host/CLI 逐插件 prompt/tool/flag/config/RPC/diagnostic/lifecycle 接线
- [ ] 删除 App 工具、assignee、process、summary、event、route、tab、plus、mention、settings 闭表
- [ ] 将 App 必需恢复入口登记为 `topos.app` 内建贡献
- [ ] 静态门禁：core/host/CLI/App 通用层领域零引用
- [ ] 每插件 parity、disable、delete、failure-isolation、L1→L0 降级用例
- [ ] 手工变异检验：manifest key、event key、dispose、重复 order、L1 缺失
- [ ] 全仓 build、typecheck、lint、test:coverage 与真实桌面/CLI 冒烟

## 提交前

- [ ] 对最新中心分支 rebase（PR51 未合并前以其分支为依赖基线）
- [ ] 全新上下文独立 review，修复全部 must-fix
- [ ] review 后记录 `guard-push-review` 标记
- [ ] 提交、推送并创建独立 PR；PR 明确依赖 PR51，合并后改 base 为 main
