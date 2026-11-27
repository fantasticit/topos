# R5b · 全局设计语言实施回执

2026-11-27。本轮不提交、不推送、不改依赖与 lockfile。已登记 `boundary confirm design.md`。事前依据为 R5a 规格、证据附录、设计包 011/037/049 亮暗图；同时查看脱敏参考 settings-general 与 skills 亮暗图。代码与定向验证结果如下；没有浏览器截图、真机量度或全仓联调证据。

## 逐页证据矩阵

下表“实施”表示真实入口的共享样式或组件已接线，不代表场景视觉验收完成。所有页面均待指挥在 1280×800、DPR2、UI14、100% 缩放下重拍亮暗及窄窗。

| 页面 / 场景                                                     | 实施与真实入口                                                                                                                 | 规格                           | 本轮证据与边界                                               |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------ |
| 全局壳 / 001、054–055、094、101–102                             | 源表暖中性工作面，主导航32/14与独立选中底，用户姓名14/600；用户行自然高度，单行卡约40，长姓名允许增长                          | P1/P7/P10、§2、§3侧栏          | 颜色源表生成检查；不增加虚构头像或版本                       |
| 通用 / 011、095–097、171                                        | AppSettings页底；SettingsGroup卡面、组14、分隔左右16、行12/16自然高度；开关独立蓝36×20                                         | P2/P3/P4、§4.2常规设置         | 公共控件键盘、禁用与模态账本用例；隐私屏与原生行为保持       |
| 外观 / 012、070–089、107–108                                    | 贡献所有者消费设置卡与间距token；局部行改16内距与缩进分隔；保留已有142×92模式预览；共享Provider消费同一主题                    | §2、§3设置/输入/开关、§4.2外观 | 外观选择与宿主主题身份定向用例；不复制参考壁纸资源           |
| 个性化 / 013、109                                               | 既有SettingsGroup/Row直接消费新角色，无新增字段                                                                                | §3设置、§4.2常规设置           | 共享入口接线；需长说明/失败状态实拍                          |
| 模型来源 / 014–020、090–091、103–105、114–115、119–120、135–138 | 保留页头唯一添加来源，既有来源详情双栏用细边与卡面；行标题13/500；单行输入胶囊32/36/40                                         | P4/P6、§3输入、§4.2模型        | models-settings-page定向用例；不改变凭据边界或导入路径       |
| 模型组 / 021–022                                                | 页内标题改为已配置的模型组；恢复集合工具栏真实搜索/创建入口，移除整条toolbar隐藏覆盖；名称13/500，分区36                       | P2/P8、§4.2模型                | model-groups-page定向用例；真实候选、预览、历史不变          |
| 辅助模型 / 023                                                  | 重复的可配置用途说明提升至组级，仅不可用用途保留逐行原因                                                                       | P9、§4.2常规设置               | 共享设置行与模型页接线；不改绑定策略                         |
| 快捷键、工具、权限 / 025–027、134                               | 共享设置行与输入/动作token直接覆盖既有入口；设置导航保持36                                                                     | §3设置/按钮/菜单               | 本轮不改变授权与快捷键协议；需键盘与200%字号复验             |
| 存储 / 028、098、146–160                                        | 分区36、卡片细边、自然行高；说明仍附着对应目录与动作                                                                           | §3设置、§4.2存储               | 只改样式；扫描/备份/撤销事务未改                             |
| 帮助 / 029、161–167                                             | 既有真实入口列表消费共享卡面；保留指南/快捷键/自检/导出入口                                                                    | P8、§4.2帮助                   | settings-wire定向用例；不新增云支持入口                      |
| 使用情况 / 099、139–140                                         | 三按钮滚动目录改为下划线页签；同一导航section只展示一分区，保留挂载与筛选；指标次级面、组距、细边统一                          | P2/P5/P9、§4.2使用情况         | 红→绿分区用例；overview常显变异失败1条；不恢复云金额         |
| 关于 / 030、110–111                                             | 品牌与真实运行信息继续同一入口；共享组距36/卡面与控件角色；无版本和更新结果伪造                                                | P7/P10、§4.2关于               | settings-wire定向用例；macOS/Windows版本读取需真机           |
| 插件集合 / 031–036、093、113、116–118、129–133                  | 中性平台壳：列表图标36、名称14/500、描述12/1.4；操作轨道保留；不新增28大标题                                                   | §3市场行、§4.1集合/列表        | 平台无具体插件标识分支；无推荐数据则不新增推荐               |
| 技能目录 / 037–047、092、106、112、121–128                      | owner使用catalog框920含48/32/16内距、28/500引言；卡p12/min100/0.5细边/36图标/14名称/12两行描述/11元信息；移除插件内重复筛选CSS | P5/P9、§3集合/筛选、§4.2集合   | catalog-wiring、standalone-surface定向用例；阅读页正文不截断 |
| 自动化 / 048–049                                                | owner消费20详情标题、14列表名、12说明、36分区与卡面细边；已有双栏/窄窗返回与创建草稿不变                                       | §3按钮/空态、§4.2自动化        | automation-pane/editor-dialog定向用例；0/1/多对象实拍待指挥  |
| 其他贡献、远程与共享 / 141–145、168–170                         | 只继承公开控件与主题角色，保留未连接态，不增加业务能力                                                                         | §4.2、§5                       | 不将继承token冒充已逐页实拍                                  |

## 采用与偏离

- §1 P1–P10：分别通过暖中性表面、职责字号、14/36分组、55%右轨、三种选择控件、动作层级、同源主题、局部空态、目录信息密度、既有品牌锚点采用。空态、对象数据与能力归属沿用既有实现，不新增推荐内容。
- §2.1：采用20/16/13/12与目录专属28、元信息11；按钮13/500并跟随UI字号，输入sm32；设置净宽920为明确保留项。目录变体920含内距。既有可变字体100–900覆盖500，尚未证明运行时实际加载。
- §2.2：两项指挥裁决均采用；源表生成CSS与UI的TypeScript，不手改generated。旧HSL通道契约保留；完整颜色角色独立。自定义皮肤从自己的颜色派生角色，恢复默认时逐项撤销。并修复无hero用户皮肤原先清通道、导致CSS/antd分裂的分支。
- §3：设置卡面不再混前景，分隔缩进16，行自然高度；紧凑行变体已接入模型详情抽屉。文本按钮pill与图标按钮分离，textarea维持8角；开关36×20/16thumb，触控透明命中44。分段32/28/2、下划线与分类筛选分离，选中有语义、禁用拒绝动作。菜单32高。浮层尺寸/投影沿用既有裁决；普通卡无新增投影，分段小板单独投影。
- §3 用户卡：保留R4的长名称自然换行，不强制所有姓名都截断到固定40高；没有新造账号版本。参考按钮缩放/卡片位移不采用，维持命中框稳定。焦点内描边已迁至公共UI样式，宿主与独立根共用。
- §4：按矩阵真实入口接线；未声称覆盖172场景运行态。辅助模型、使用情况及模型组层级调整均未新增能力。
- §5：无虚构推荐、下载量、官方标识、金额、设备、诊断编号。保留现有可读次墨，不将44%三级墨用于重要说明。
- §6：无法浏览器/真机验收为明确偏离；视觉尺寸目前只有实现值，不能声称实测误差≤1px。三帧/减少动态方案在design.md事前登记；无新增缩放位移，沿用现有全局减少动态处理。

## 公共接口与账本守卫

- `Surface`新增可选`designRoles`与`actionForeground`；公开`DesignRoles`/`designRolesOf`，旧通道与旧调用方兼容。`SurfaceConfigProvider`读取完整颜色角色，与宿主及自定义皮肤同步。
- `CollectionShell`新增`frame: catalog`与`headingPresentation: introduction`，仅真实目录使用；其他页面默认行为保留。`SettingsRow`新增可选`density: compact`，模型详情抽屉为真实调用者。
- `theme-palette.json`新增完整颜色roles；生成器同时输出`palette.generated.css`与`topos-ui/.../palette.generated.ts`，生成检查覆盖两份，并同步原生建窗背景常量（仍由同一JSON源表派生）。控件焦点/形状公共样式由antd主题入口加载，独立根不依赖平台私有CSS。
- 核实`AppModal → useOpenOverlay → registerOpenOverlay`按open登记，关闭或卸载同步销账。新增行为用例证明，不依赖动画事件。静态守卫改读真实承载文件ConnectorDetail，并逐文件要求公开AppModal/AppOverlay导入和JSX使用，拒绝裸antd Modal/Drawer；原守卫只读旧文件导致误报，并非浮层漏登记。
- 变异：overview始终可见→分区用例失败1条；AppModal取消登记→账本用例失败1条；ConnectorDetail改用Modal→静态守卫失败1条。全部逐字节恢复，日志为本机`/tmp/r5b-mutations.log`，不将临时文件当长期交付物。

## 验证命令与结果

最终批次结果在下方追加。中途红例与环境：使用情况先复现3区同时可见；无hero自定义皮肤角色清理用例先红后绿；jsdom缺CSS.escape导致user-event方向键失败，已在该测试局部补组名转义，不修改产品键盘代码。一次误用`pnpm test -- file`让通道包跑了本包全部24文件（75通过、旧守卫1失败），之后统一使用`pnpm exec vitest run <文件>`精确筛选；没有运行全仓测试。

## 指挥需补的实机与截图验收

1. 矩阵逐页亮暗、1280×800/DPR2/UI14/100%，窄窗实际viewport另记；0/1/多对象、加载/失败/未连接/取消保持同状态比较。
2. 读真实rect/computedStyle：设置20/16/13/12，24/36/14间距，16分隔缩进，页头正文同轴，目录含内距920，按钮/输入/36×20开关、侧栏32高；字体加载后测量。
3. 默认→自定义→默认，亮暗切换，有/无壁纸、减少透明、提高对比度；确认共同祖先只绘一次工作面，浮层实底、开关与CTA解耦。
4. 六态、Tab/方向键/Enter/Space/Esc、回焦点、长说明/中文输入法、200%文字缩放、减少动态/透明；尤其目录顶部密集筛选的横向可达性。
5. macOS顶栏/原生材质/失焦/减少透明，Windows实色首帧及主题切换。静态用例不能替代这些结果。

## 最终定向验证记录

- `node packages/topos-app/scripts/generate-theme-palette.mjs --check`：通过，同时核对CSS、TypeScript与原生建窗常量。生成器使用已有Prettier，不新增依赖。
- `pnpm --filter @topos/app exec vitest run test/shared/ui/design-language-behavior.test.tsx test/features/diagnostics/ui/usage-sections.test.tsx test/shared/ui/collection-interactions.test.tsx test/features/diagnostics/ui/settings-wire.test.tsx test/shared/theme/background-composition.test.ts test/app/composition/appearance-theme-identity.test.ts test/features/models/ui/model-groups-page.test.tsx test/features/models/ui/models-settings-page.test.tsx`：8文件21条通过。末尾主题补丁后另跑主题身份/背景两文件6条通过。
- `pnpm --filter @topos/app exec vitest run test/features/models/ui/task-model-picker.test.tsx test/features/models/ui/models-settings-page.test.tsx`：抽屉接入后2文件4条通过；应用/UI再次typecheck与lint通过。
- `pnpm --filter @topos/ui exec vitest run test/shared/theme/surface-config-provider.test.ts`：1文件2条通过。
- `pnpm --filter @topos/plugin-app-theme exec vitest run test/surface/appearance-choice.test.tsx test/package/standalone-surface.test.ts`：2文件5条通过。
- `pnpm --filter @topos/plugin-skill exec vitest run test/package/standalone-surface.test.ts test/catalog-wiring.test.ts`：2文件8条通过。
- `pnpm --filter @topos/plugin-automation exec vitest run test/surface/ui/automation-editor-dialog.test.tsx test/surface/ui/automation-pane.test.tsx`：2文件5条通过。
- `pnpm --filter @topos/plugin-assistant-channels exec vitest run test/package/standalone-surface.test.ts test/surface/ui/connector-detail-overlay.test.tsx`：2文件5条通过。
- `pnpm --filter topos-desktop exec vitest run test/shell.test.ts test/daemon-shell.test.ts`：2文件32条通过；仅TS壳契约，不是原生编译或Windows启动证据。
- `pnpm --filter @topos/app --filter @topos/ui --filter @topos/plugin-app-theme --filter @topos/plugin-skill --filter @topos/plugin-automation --filter @topos/plugin-assistant-channels typecheck`及同范围`lint`：均通过。`pnpm --filter topos-desktop typecheck`与`lint`也通过。
- `git diff --check`：通过；新增组件样式颜色字面量扫描0命中。
- Sumi第一次delta检查通过（`r20261127120747695-09b293`）；第二次因运行期间继续补丁而明确作废（输入变化），未把该次计为通过。最终冻结后重跑 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check --tier delta --base 76b54dbee9622bef9e8e22b5dbdb903d765408e2`：PASS（`r20261127121755925-bfa266`），无后续动作。这里只追加检查回执，未再修改产品代码。

补充采用：原生建窗背景原先仍是旧配色，现生成器由同一HSL源表算RGB并同步Rust常量；不修改建窗选择逻辑，不新增原生能力。减少透明时设置卡读solid表面；输入/选择控件始终读实底。尚未执行Cargo编译、打包或平台真机。
