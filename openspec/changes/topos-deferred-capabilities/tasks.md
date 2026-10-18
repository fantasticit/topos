# 任务

## 1. 契约与汇总

- [ ] 1.1 `@topos/plugin-contract`：`declares.deferred` 解析（组名语法、插件内唯一、`tools` 非空去重且 ⊆
      `declares.tools`、一件工具至多一组、未知键拒收）+ 协议门槛 1.10
- [ ] 1.2 `@topos/plugin-runtime`：`deferredToolGroupsOfSnapshot`（按启用集合、插件 id 码点序、跨插件组名冲突即拒）

## 2. core 原语

- [ ] 2.1 `PromptSection.owner`：目录加载与代码注册的插件节盖上所有者
- [ ] 2.2 `planDeferral`：激活判据（最终工具表）、白名单运行不延迟、组名冲突
- [ ] 2.3 核心索引节 + 闭集标志 / 变量；延迟节剔出系统提示词、同上下文渲染；节 id 不存在即报错（D7）
- [ ] 2.4 `load_capability` 工具
- [ ] 2.5 循环：广告子集、未展开拒绝、展开后全量 `run.tools`（`expandedBy`）+ `cache.rebase()`
- [ ] 2.6 会话级展开状态推导（D2），含压缩后回到未展开
- [ ] 2.7 `toolTableAt` 重建纯函数；协议次版本 2；导出脱敏登记 `expandedBy`

## 3. Wire

- [ ] 3.1 桌面组合根 `pluginWiringOf` 接 `deferredToolGroups`
- [ ] 3.2 命令行组合根 `pluginWiringOf` 接 `deferredToolGroups`
- [ ] 3.3 五个插件声明 `deferred`、协议升 1.10
- [ ] 3.4 验收：真插件 manifest 声明合法、节 id 存在；桌面端到端首条 `run.tools` 不含延迟工具

## 4. 变异检验

- [ ] 4.1 去掉 `rebase()`
- [ ] 4.2 去掉「只派发已广告工具」
- [ ] 4.3 去掉「只看最终工具表」

## 已知口子

见 design §9。

## 实现与诊断的差异

（实现中逐条补记。）
