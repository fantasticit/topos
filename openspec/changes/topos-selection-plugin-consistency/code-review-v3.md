# v3 独立代码审查

## 判断

本轮没有发现能够以当前源码、真实调用链和明确失败场景确证的新增实现缺陷；代码侧无 must-fix 项。本结论是静态审查结果，不替代行为回归、生产构建、最终设备验收或推送门禁。

## 基线与范围

- 工作树：`/tmp/topos-selection-plugin-ui`，审查时 HEAD：`f18280d4df6c5d64368ad9bcf1c3767d29883b32`。
- 范围：`git diff origin/main` 共128个已跟踪变更文件，另直接阅读未跟踪的 `surface-root.ts` 与其测试；优先详细审查 `git diff HEAD` 的v3恢复/搜索/root接线，以及此前复制、主题、Monaco和内容容器改动。没有读取其他agent的评审报告。
- 先读 `control/rules/git-workflow.md`、`llm-as-judge.md`，查询 Sumi context，并对照 change 的 design/spec/tasks。未向工作树源码写入任何内容。

## 核对后成立的部分

1. **范围与对账**：实现落在该change扩展后的文本复制、全页面文字/布局与v3恢复/搜索/可访问性范围内。v3勾选的公共配置动作、诊断动作、目录搜索、技能操作目标和root前缀均能找到实现与调用者。行为/设备/最终门禁条目仍保留未勾选，没有把待验收状态冒充完成。
2. **配置恢复真实接线**：`AppWorkspace` 把当前 `live.capabilities` 传入 `settingsPanelPropsOf`，后者通过现有 `pluginConfigEntries` 生成配置入口；`AppSettings` 按当前surface的 `pluginId` 匹配同owner。动作携带来源 `pane/title`，reducer关闭设置遮罩并进入既有配置二级页；返回动作重开设置并传回来源pane。`LazyAppSettings` 在首次访问后保留，`useSettingsPane` 在关到开时重新使用initial，插件保留层不会因该次往返卸载。没有让插件读取平台路由或增加平台按插件标识分支。
3. **导航离开语义**：`settlePluginConfig` 仍在reducer出口统一清除离开插件页或再次点击导航的配置状态；普通插件配置入口没有来源时保持既有返回列表语义。新来源只影响显式的返回设置动作，没有引入持久化键空间。
4. **诊断与搜索**：未配置/不可达端点的配置动作直接走设置栏本地 `pick('model')`，原始诊断与来源继续保留；成功状态没有额外恢复按钮。目录搜索先归一化查询再匹配名称、角色、简介和标签；详情按完整cards内的provider/id查找，不按过滤后的索引配对，清空查询不改资源。
5. **React root命名空间**：新增公共API通过既有 `crypto.getRandomValues` 随机源产生前缀，不依赖bundle内部计数器；本次20处root调用均传入options，随机前缀也与平台默认root命名空间分离。另有team成员卡片/活动两处旧root没有options，但其manifest入口为独立iframe文档，不能据此认定同一document内ID冲突；不作为缺陷报告。tasks所称“所有root”更准确应理解为本轮统一接线的20处，而非仓库全部createRoot。
6. **资源与实时主题**：`observeCodeTypography` 以原位updateOptions同步字号/字体，两个Monaco消费者均在editor/model dispose之前退订；没有因偏好变化重建模型或重置选区。`SurfaceConfigProvider` 扩展根style观察和快照，MutationObserver返回disconnect；主题提交标记的写入不会再次触发style过滤器。新增root options本身不改变旧mount/unmount资源归属。
7. **复制与边界**：桌面壳仅对无选区的操作控件阻止默认菜单；已有选区、编辑区域和可选择正文放行；撤销函数仍移除监听及根标记。代码预览和原生文档保留自身路径。内容容器查询改动按owner祖先限定；审计portal另设容器，不把页面祖先误当portal祖先。未发现本次新增的插件/平台双向越界或敏感数据流。

## 新鲜验证与限制

- 本轮执行 `node ./node_modules/@fantasticit/sumi/dist/bin.js context ...`，退出0，读取相关影响链与审查规则。
- 本轮执行 `git diff --check origin/main`，退出0，无输出。
- 按委派限制没有浏览UI、运行构建或运行行为测试，以免与当前dist构建竞争。因此不独立背书tasks中的既有测试数量、变异结果、真实保留页面ARIA检查、全部极端状态几何或设备截图。当前v3设备证据及最终门禁仍需作者完成。
- 审查时工作树存在未提交改动；本报告覆盖上述快照，后续源码变化需要再次判断审查有效性。
