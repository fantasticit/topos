# hotfix-r16 · 真机反馈热修回执

状态：已实现可复现部分，原生窗口验收及伙伴真机解析失败的底层原因仍开放。未提交、未推送、未新增依赖或修改锁文件。边界已按指挥要求登记，未重复请求确认。

## 场景与实施前依据

覆盖001/002（首页与伙伴入口）、012（设置壁纸）、037/039/041（来源、分类与失败）、043/092（详情与壁纸阅读）。实施前结构稿与交互约定在 [design.md](../design.md) 的 hotfix-r16 节；[亮色](../assets/hotfix-r16/light.png)、[暗色](../assets/hotfix-r16/dark.png)、[可编辑源](../assets/hotfix-r16/design-source.py)。已看图对照用户100/102截图、v6亮暗012/037、Cindy壁纸暗色参照；未把结构稿当作设备截图。

## 1 · 伙伴进入与草稿

**问题 →** 空首页点伙伴出现离开编辑错误；错误与卡片同时存在；草稿离开会丢失。

**根因 →** `NavigationGuard.execute` 将所有动作异常吞为false，并打开“离开编辑”对话框。因此截图仅有导航错误、没有未发送内容说明，不能由此推断空占位符被识别为草稿。伙伴入口收到false后又显示错误，形成双重反馈。`AppComposer` 的草稿只在组件局部状态，切换会话重挂后丢失；原守卫只有丢弃契约。

**改法 →** 动作异常归还入口处理，守卫只处理真实编辑确认；侧栏取消不显示错误，失败用重试替代对应卡片。正文owner支持保留草稿，输入框按当前窗口内的工作区/会话键保留正文与附件；确认提供“保留草稿并离开 / 返回编辑”。稳定检查点键使返回会话继续登记同一份草稿。发送同步清空保存值，避免发送与卸载在同一轮发生时复活旧草稿。草稿不写浏览器存储，不承诺退出应用后的持久化。

**证据 →** 守卫新增用例先红（缺保留动作），带真实守卫的侧栏失败/重试用例先红（错误冒充编辑对话框）；模型缺失用例增加切换会话往返，先红（草稿变空）。新增发送/卸载同轮用例先红后绿。最终应用相关24条通过，伙伴真实宿主2条通过。

**仍开放 →** 当前源码的真实RPC及完整App伙伴打开用例在修改前即通过，未复现用户设备那次 `session.resolve` 底层失败；没有改动解析/隐藏会话机制，也不能把消除误导反馈等同于真机阻断已解决。指挥需用当前构建复核，若仍失败，从入口现在展示的实际原因继续取证；不要再把该异常当成空草稿误判。

## 2 · 壁纸透明与阅读表面

**问题 →** R16a实色卡片、设置外壳和macOS/窄窗局部变量覆盖遮住壁纸。

**根因 →** `wallpaper-surfaces.css` 将阅读填充改为solid；设置shell又重新定义壁纸、卡片与页面表面变量，切断根主题继承。

**改法 →** 正文卡片亮88%/暗84%，输入坞、消息气泡、设置卡片共用角色；设置外壳透明，应用侧栏与设置左栏共享同一半透明背景规则，保留轻遮罩及细边框。不增加正文模糊。减少透明属性、系统偏好及高对比模式回落实色。

**证据 →** 设置表面继承结构用例先红（4处局部覆盖），修后通过。对比度脚本读取当前生成主题与实际alpha，不计遮罩改善，采样每主题4913种RGB底色；最低正文亮12.886:1、暗7.312:1，次要文字亮5.863:1、暗5.861:1。命令：`python3 openspec/changes/topos-desktop-ux-v6/assets/hotfix-r16/contrast.py`；[结果](../assets/hotfix-r16/contrast.json)。这是数值核算，不是字体抗锯齿或真机像素验收；自定义主题仍取决于其文字/表面配色。

## 3 · 技能详情溢出

**问题 →** 长描述、版本选择、frontmatter与代码撑宽抽屉。

**根因 →** 网格子项默认min-width:auto；正文直接把YAML头交给Markdown，分隔符被解析为标题/加粗正文；760px抽屉没有按参考收窄。

**改法 →** 抽屉600px且不超过100vw；网格子项、阅读容器及版本选择可收缩；长文本任意换行；代码块独立横向滚动并保留原有空白。frontmatter从渲染正文剥离，以已经由包校验生成的名称、描述、版本展示结构化元数据，不在前端再实现一套YAML解析器。

**证据 →** 元数据结构用例先红后绿；长文本/代码容器结构用例通过。把样式临时替换为HEAD原始版本，结构用例1条失败；finally逐字节恢复，SHA-256 `811bd88f25d53a2073ea61ac2969e650194982a984a9216b291c91aec6888d19`。jsdom不能证明实际滚动几何，窄窗横向边界仍需真机。

## 4 · 来源格式与筛选

**问题 →** 腾讯来源格式错误，两个横跨整行的分类控件重复。

**根因 →** 列表tags公开类型为数组，详情为版本映射；原`objectOrEmpty`拒绝数组，合法`tags:[]`产生与截图相同错误。最初怀疑null，原始样本实验否定：null已兼容。原始两份样本本身可解析，但时间戳被丢弃；未声称原样本能复现整页错误。分页路径`/api/skills`、page/pageSize、keyword/category、sortBy/order本已符合该批文档，没有凭猜测改接口。

**改法 →** 版本元数据兼容数组/空值，保留created_at/updated_at毫秒值并统一为createdAt/updatedAt，保留作者与本地化描述。网络失败与格式不兼容分开，格式错误显示协议类型和来源配置建议，授权类错误仍保留授权入口。来源改为页面分段，一个分类选择器保留来源身份，避免把某来源分类发送给其他来源；自建源、停用、加载、空态与分页保留真实数据行为。

**证据 →** 原始列表与详情已存测试夹具；详情仅移除未解析的第三方签名报告URL，溯源说明同目录。原始样本、文档数组派生用例、毫秒时间戳、完整查询参数、总量续页、故障分类均有覆盖。数组用例先因原格式异常变红；去掉数组兼容的变异再次杀死1条，随后逐字节恢复。目录来源分段和唯一分类的交互用例验证跨来源无分类串用。未联网实测生产服务的当前状态、下载/安装/供应商服务结果。

## 接口变化

- 应用内部 `NavigationEditOwner.preserve?`、`navigationState().canPreserve`、`discardNavigation(revision, preserve?)`；`useWindowDraft`可选稳定checkpointId；`AppComposer.draftKey?`由真实ComposerDock传入。无插件专有知识进入平台。
- 技能owner自己的HubSkill增加可选createdAt/updatedAt（毫秒），远程读取既有RPC应答增量携带；没有新增RPC、插件公共权限或依赖。

## 验证命令与结果

- `pnpm --filter @topos/app exec vitest run test/shared/ui/navigation-guard.test.tsx test/shared/ui/navigation-edit-state.test.ts test/shared/ui/window-draft.test.tsx test/app/composition/sidebar-sections.test.tsx test/app/composition/guarded-workspace-commands.test.tsx test/features/conversation/ui/composer/model-required.test.tsx test/features/conversation/ui/composer/session-draft.test.tsx test/shared/theme/hotfix-wallpaper.test.ts test/platform/desktop/window-lifecycle.test.ts test/app/composition/settings-track.test.tsx`：10文件24条通过。
- `pnpm --filter @topos/plugin-skill exec vitest run test/hub-adapter.test.ts test/hub-real-response.test.ts test/surface/hub-detail.test.tsx test/surface/hub-overflow.test.tsx test/surface/hub-workflow.test.tsx`：5文件19条通过。
- `pnpm --filter @topos/plugin-acceptance exec vitest run test/host/companions-session-wire.test.ts test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts`：真实宿主2条通过；组合结果24通过/3失败。3条门禁失败命中本次未修改的Apache许可证work、运行记录词表及轨迹登记；未改守卫/台账，也未将失败写成通过。
- 两个修改包的`pnpm --filter @topos/app typecheck`、`lint`与`pnpm --filter @topos/plugin-skill typecheck`、`lint`均通过；未运行全仓测试。
- 草稿保存变异使模型缺失/会话往返用例1条失败，finally逐字节恢复；随后完善发送同轮卸载的同步清空并复跑相关用例通过。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：首次delta PASS `check#r20261128074049465-33e381`；第二次delta PASS `check#r20261128074327556-e7f98b`；之后仅去除详情摘要与元数据同时展示的重复，最终结论以本会话简报为准。

## 指挥继续验收

1. 原生当前构建中从空首页打开伙伴、有草稿确认后打开并返回原会话；如仍失败，继续定位实际解析异常。验证取消不报错，失败仅一处恢复入口。
2. 亮/暗壁纸设置页、应用侧栏与设置左栏；减少透明偏好；输入、短/长消息与设置卡片可读性。
3. 560–640px及更窄窗口的长描述、版本选择、frontmatter和长代码；键盘焦点、抽屉关闭与水平滚动。
4. 两个真实来源的搜索/分类/排序/续页，以及腾讯样本之外的当前生产响应。原生截图与构建SHA未采集，不能宣称设备验收通过。

## 5 · 104共享页头搜索追加

**问题 →** 搜索展开后无法便捷收起，缺少×、空值失焦收起与再次点击放大镜切换。

**根因 →** `PageToolbar`仅承载槽，真正拥有状态的`CollectionSearch`原先只会`setExpanded(true)`；没有失焦处理、没有关闭入口。原Esc第一次只清空，再按才收起，与本次用户裁决不同。隐藏属性直接交给Input，也无法可靠约束antd增加的外包装。

**改法 →** 在唯一共享实现补齐：展开自动聚焦；右侧×在空/非空时都存在；Esc、×、再次点放大镜统一清空并收起、焦点返回放大镜；组外失焦空值收起，有值保持；组内焦点移动不收起；组合输入和重复Esc不关闭。稳定外包装承载hidden，输入区域240px、min-width:0并可收缩，总搜索区域不超过页头宽度；隐藏浏览器重复的原生清除图标。修复×点击冒泡导致antd容器抢回输入焦点的问题，采用真实鼠标事件序列验证。

**设计 →** [实施前亮色](../assets/hotfix-r16/search-light.png)、[暗色](../assets/hotfix-r16/search-dark.png)、[可编辑源](../assets/hotfix-r16/search-design.py)，交互约定见design.md「104共享搜索追加」。Cindy技能市场源码当前是200px固定搜索，本次240px展开与关闭行为以用户追加要求为准。

**统一接线 →** 插件`PluginCollectionPage`、技能`SkillCatalogPage`、智能体`OwnerSummonCatalog`均经`CollectionShell → PageToolbar → CollectionSearch`；自动化`AutomationPane`与伙伴`CompanionApp`直接使用同一公开组件。保留各集合query owner，无插件id或领域特判进入平台，无新增公共接口、依赖、锁文件或提交。常驻field模式保持原有语义。

**红绿与区分力 →** 修改前6条交互用例中3条失败：Esc未收起、缺×、空值失焦未收起。修后6条通过，覆盖自动焦点、IME、重复键、Esc、×空值/有值、放大镜切换、失焦空值、有值保持、组内焦点、页头portal、详情返回。暂时禁用空值失焦收起，1条失败；finally逐字节还原，SHA-256 `e01dcb3a30d8ee28a22865043a039ee342358647f1a1fd74debea32d8ba4283c`，恢复后再次通过。

**验证 →** 以下受影响回归共27条通过，未运行全仓测试：

- `pnpm --filter @topos/app exec vitest run test/shared/ui/collection-interactions.test.tsx test/shared/ui/collection-scroll-chain.test.tsx test/features/capabilities/ui/local-plugin-catalog.test.tsx`：9条通过；随后×用例升级真实鼠标事件序列，单文件6条再次通过。
- `pnpm --filter @topos/plugin-skill exec vitest run test/surface/catalog-workflow.test.tsx test/surface/catalog-states.test.tsx`：4条通过。
- `pnpm --filter @topos/plugin-automation exec vitest run test/surface/ui/automation-pane.test.tsx`：8条通过。
- `pnpm --filter @topos/plugin-companions exec vitest run test/surface/conversation.test.tsx`：4条通过；原有创建弹窗NaN高度警告仍在，不影响断言，本次未修改该弹窗。
- `pnpm --filter @topos/ui exec vitest run test/shared/theme/surface-config-provider.test.ts`：2条通过。
- `pnpm --filter @topos/ui typecheck`、`lint`及`pnpm --filter @topos/app typecheck`、`lint`通过。共享UI包现有测试配置不加载TSX/DOM，新增行为回归沿已存在的app真实CollectionShell消费者测试，不改测试配置或新增依赖。
- 最终`git diff --check`与`node ./node_modules/@fantasticit/sumi/dist/bin.js run check`结论见本会话简报。

**真机待核 →** 五类列表亮暗/窄窗页头不溢出；鼠标点击×与再次点放大镜、键盘Tab/Esc、IME组合输入、失焦与portal页头焦点。无本次原生截图，不将DOM行为测试等同于设备验收。此前伙伴真机解析失败等开放项保持原记录。
