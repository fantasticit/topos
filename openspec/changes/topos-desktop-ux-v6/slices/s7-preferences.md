# S7 实施回执（第二阶段 A／B）

第 1–4 节保留阶段 A 时点的实施证据；阶段 B 最新状态、限制与验收见第 5 节。以下阶段 A 记录只覆盖不依赖 S1a 的能力层。设置页面、输入贡献、原生窗口和背景合成尚未接线；没有将本回执视为任何场景的视觉验收。未提交、未推送、未修改锁文件，未新增外部引擎或外部服务连接。

## 1. 已实现与真实入口

| 能力         | 本阶段结果与代码证据                                                                                                                                                                                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C01          | `topos-host/src/task-preferences.ts` 实现用户默认指令、回答语言、8000 字符限制及 revision 条件保存；`task-preferences-snapshot.ts` 实现工作区内任务快照的独占初始化和身份校验。有历史而无快照的任务保留空默认，不追溯应用新偏好。                                                                                               |
| C01 接线     | `input-idempotency.ts` 在模型校验成功后、实际派发前冻结；`session-input-claim.ts` 在插件认领成功后、排队或启动前冻结。校验失败的提交不冻结。`run-wiring.ts → preference-run-wiring.ts → prompts/07-user-preferences.md` 将冻结值装入真实模型请求及既有 `system.prompt` 日志。默认修改不影响旧任务；任务明确要求与安全约束优先。 |
| C05          | core 默认工具工厂登记对象身份，描述和筛选只作用于真实内置工具，不因同名误删扩展工具。宿主目录和真实运行共用 `host-command-config.ts` 的壳与沙箱判据；用户／工作区覆盖通过 DocStore 保存，工作区优先，下次运行装配时生效。命令禁用时附属后台工具一并移除；返回请求值、有效值、来源及命令不可用原因。                             |
| C11          | 主题插件实现用户媒体索引、SHA-256 对象命名、普通文件读取、100 MiB 总读取上限、6 MiB 图片上限、视频封面引用、取消、进度、选择、合成参数、恢复背景及引用保护。对象先发布、索引后原子提交；失败不自动替换选择，启动恢复只清理本目录中受控命名的孤儿与暂存文件。损坏索引拒绝操作且不覆盖。                                          |
| C11 品牌资源 | 设计包 `assets/v6/wallpapers` 的四张 SVG、视频和真实封面已复制到主题插件 `assets/wallpapers/`，随包分发；同时保留原件 provenance。目录大小、摘要和资源内容从实际文件读取；资源白名单不接受任意路径。品牌资源不可移除，外部来源返回 `not-connected`。                                                                            |
| C17／快捷键  | `desktop-config.ts` 改为同目录独占暂存文件、0600 权限和原子替换，保留未知字段及现有外观合并行为。新增防误触请求值、闲置偏好、启动页和快捷键存储；迁移仅在宿主无值时写入，重复或无效绑定拒绝。`desktop-behavior.ts` 提供请求／有效值投影及可测试的隐私代际模型。尚无原生防误触或真实窗口遮罩生效。                               |
| 统一重启查询 | `restart-readiness.ts` 查询运行、派发、队列和待确认事实，聚合窗口与后台参与者。缺任一覆盖、参与者失败或查询期间参与者变更均拒绝判为空闲。准备期间阻止新的输入接受和派发；准备失败释放已取得屏障，释放幂等，单个释放异常不阻止其他释放。没有执行系统重启。                                                                       |
| C04          | 新增可选包 `@topos/plugin-voice-input`，运行入口注册设置和就绪控制方法；设置用公开用户 dataDir 与 DocStore 条件保存，用户隔离。当前没有转写引擎，始终报告未连接；启用和非空快捷键请求被拒绝，保留语言偏好。没有麦克风请求、录音、音频落盘或上传，也不声明无人消费的模型槽。                                                     |

新包只引用仓库已有 workspace 契约和已有开发工具版本，没有安装新外部依赖；本机补齐了新工作区包到既有依赖的链接。锁文件留给指挥汇聚时统一生成。

## 2. 公共接口与接入约定

### 2.1 S7 拥有：统一重启接口

公开导入路径为 `@topos/host`，源码为 `packages/topos-host/src/restart-readiness.ts`：

```ts
interface RestartParticipant {
  readonly coverage?: 'client' | 'background';
  read(): Promise<readonly string[]>;
  prepare?(): Promise<() => void>;
}
interface RestartReadiness {
  readonly ready: boolean;
  readonly blockers: readonly string[];
}
registerRestartParticipant(host: ToposHost, id: string,
  participant: RestartParticipant | RestartParticipant['read']): () => void;
readRestartReadiness(host: ToposHost): Promise<RestartReadiness>;
prepareRestart(host: ToposHost): Promise<{
  snapshot: RestartReadiness;
  release(): void;
}>;
```

S9／S5 只读预检消费 `readRestartReadiness`；实际交接必须用 `prepareRestart` 并持有返回屏障，取消／失败调用 `release`，不能以较早的查询结果代替屏障。RPC `desktop.restart.readiness` 只提供查询，不提供假重启。

窗口参与者须由持有全部内容窗口清单的组合根聚合草稿、设置修改、录音等状态，离线／未登记窗口不得当作空闲；缺省 coverage 为 `client`。`background` 参与者须聚合派生运行、后台作业和长驻进程，并在 prepare 中阻止新增操作。当前两类生产适配器尚未接入，故产品查询保持不可重启。宿主运行检查不是对后台总状态的替代。

### 2.2 S7 拥有：内置工具中性接口

公开导入路径为 `@topos/core/deploy`，源码为 `packages/topos-core/src/tools/builtin-descriptors.ts`：

```ts
interface BuiltinToolDescriptor {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly configurable: boolean;
}
describeBuiltinTools(tools: readonly Tool[]): readonly BuiltinToolDescriptor[];
filterBuiltinTools(tools: readonly Tool[], disabled: ReadonlySet<string>): readonly Tool[];
```

同入口同时导出既有 `createDefaultTools` 及 `DefaultToolsOptions`。必须传真实工厂对象；未经工厂登记的扩展对象不受筛选影响。身份登记函数不从公共桶导出。宿主 `security.tools.list/save` 已从既有安全控制面路由到实际目录及存储，参数分别为 `{workspaceId}` 和 `{workspaceId,scope:'user'|'workspace',expectedRevision,key,enabled:boolean|null}`；null 表示移除本层覆盖。

### 2.3 其他新增接口

- `@topos/host` 导出 `TaskPreferenceSnapshot`、`freezeTaskPreferences(host,workspaceId,sessionId,hasHistory?):Promise<TaskPreferenceSnapshot>` 和 `readTaskPreferenceSnapshot(host,workspaceId,sessionId):Promise<TaskPreferenceSnapshot|null>`。S2 导出可读取快照；导入身份重映射和隐藏发布阶段的恢复接线尚未实现，不能直接复制私有目录。
- 宿主 RPC：`desktop.task-preferences.read/save`，保存参数 `{expectedRevision,patch:{defaultInstructions?,answerLanguage?}}`；`desktop.behavior.read/save`，保存参数 `{patch}`，只接受完整合法的对应子对象；`desktop.shortcuts.migrate` 参数 `{bindings}`。各 RPC 已由 `security-rpc.ts` 的方法表接入，未抢改公共 `control.ts`。
- 主题插件控制方法：`theme.media.list/import/select/remove/cancel/status/bundled.read/configure/reset`。导入参数 `{jobId,source,displayName,posterId?}`，source 只作为本机普通文件读取；选择 `{id:null|资源标识,playback?:'static'|'dynamic'}`；取消／状态 `{jobId}`；合成 `{composition:{visibility,blurPx}}`。reset 保留媒体文件。终态任务记录采用有界保留，淘汰后状态查询返回不存在。
- 主题插件内部媒体库 `src/media-store.ts:createMediaLibrary(themesDir,docs)` 提供 `read/import/select/configure/reset/remove/retain/readBytes/recover`；播放者／预览者后续必须持有 retain 返回的引用，收场释放。不能把本阶段字节读取和签名识别当作浏览器已完成图片解码或视频 codec 验证。
- `@topos/plugin-voice-input` 导出 `voiceControl`、`handleVoiceControl`、`createVoiceSettings` 和 `VoiceSettings`。可选插件入口 `@topos/plugin-voice-input/plugin`；控制方法 `voice-input.settings.read/save/readiness`，保存参数 `{expectedRevision,patch}`。读取返回 `{value,availability:'not-connected'}`，就绪返回 `{ready:false,needsConfig}`。后续 S1b 按发行目录装配，S2 输入贡献接入后再开放界面。

## 3. 验证证据

核心行为先观察失败再实现：默认／快照、重启、工具、媒体、桌面行为和语音设置均有 Red；重启追加用例曾有 2 条失败，模型校验失败不冻结用例曾有 1 条失败，品牌资源不可移除用例曾有 1 条失败，修正后转绿。媒体逻辑在同一行为测试保护下按索引事务、导入、选择和引用职责拆分，未通过压缩行数规避限制。

最终受影响 Vitest 共 16 个文件、50 条用例通过：

```sh
pnpm --filter @topos/core exec vitest run test/tools/builtin-descriptors.test.ts test/tools/registry.test.ts
# 2 个文件，8 条通过。
pnpm --filter @topos/host exec vitest run test/task-preferences.test.ts test/restart-readiness.test.ts test/desktop-behavior.test.ts test/preference-rpc.test.ts test/preference-claim.test.ts test/input-idempotency.test.ts test/prompt-dirs.test.ts test/prompt-var-shadow.test.ts
# 8 个文件，18 条通过；含真实 RPC、模型传输与日志、无主模型的插件认领。
pnpm --filter @topos/plugin-app-theme exec vitest run test/media-control.test.ts test/media-store.test.ts test/bundled-media.test.ts test/store-disk.test.ts
# 4 个文件，22 条通过。
pnpm --filter @topos/plugin-voice-input test
# 2 个文件，2 条通过。
```

四个上述包分别运行 `pnpm --filter <包名> typecheck` 和 `pnpm --filter <包名> lint`，均退出 0。构建缺少被依赖包产物时，已构建 `@topos/host` 的依赖闭包、`@topos/core`、`@topos/ui`；宿主和新语音包自身构建通过。主题插件纯 TypeScript 构建首次因缺 `@topos/plugin-ui-api` 产物失败，执行 `pnpm --filter @topos/plugin-ui-api build` 后，`pnpm --filter @topos/plugin-app-theme exec tsc -p tsconfig.build.json` 复核退出 0。未运行主题界面的 Vite 构建或桌面安装包构建。

原通用 Host 夹具会监听随机锁端口，当前沙箱的端口预检不成立；本片新增不启动监听服务的真实 Host 夹具，没有修改原夹具、单实例实现或守卫。原受监听限制的 Host 集成套件没有据此宣称通过；全仓测试、BDD 联调和桌面真机测试未运行，留给指挥汇聚。

### 手工变异

将 `task-preferences-snapshot.ts` 中复用已有快照的条件临时改为恒不成立，再运行 `pnpm --filter @topos/host exec vitest run test/task-preferences.test.ts`：3 条中 **1 条失败、2 条通过**，失败直接表现为旧任务读到修改后的默认。随后 finally 逐字节恢复原文件，还原前后 SHA-256 均为 `a8f020c0bd9f0df06609fde870713c5293d2371b62895bb7c9ff1ee3b44ff49f`。之后仅做标准格式整理；上述最终相关用例再次通过。

### Sumi 与登记

- 已按用户指令确认 `design.md`，并查询各改动路径约束。
- 为本片新增核心逻辑向 `control/rules/core-modules.json` 添加受影响用例映射；未删除既有映射、修改守卫或降低检查标准。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check --session 01a21867-e836-7b02-a48b-3e128c011c73`：delta 通过，运行号 `r20261127001420012-e85063`；3 项均为控制资产变更信息，无失败。回执落盘后再执行一次确认。

## 4. 留到界面阶段及接线阻塞

- 所有 35 个场景的 UI／视觉验收均留阶段 B：11、12、13、24、25、26、27、70–89、95、96、97、107、108、109、134、171。相关能力层已按上文实现，但未声称这些场景已在产品中完成。
- 依赖 S1a 的设置壳、控件、集合、最上层遮罩与背景合成原语；没有自行实现替代壳。隐私模型尚未挂真实窗口，不能声称当前能遮挡内容或吞掉恢复点击。
- S1b／S2 负责真实窗口清单和草稿桥；后台状态 owner 负责真实后台聚合与准备屏障。未接通时重启查询明确阻止重启，不静默绕过。
- 防误触原生安装、壳启动握手及 requested/effective 回读待桌面阶段；本期只有存储与投影，不声称平台支持。快捷键的旧 localStorage 读取、迁移调用和原生注册回滚也待界面／壳接线，宿主不会直接访问浏览器存储。
- 媒体播放／静态封面降级、隐藏窗口暂停释放、减少动态、减少透明和原生材质有效值依赖 S1a 的实际合成生命周期；用户视频要求现有图片封面，本期未新增假封面生成器。外部下载未连接，仅验证本机来源导入机制。
- S2 任务导入／复制与默认快照的隐藏发布、身份重映射尚未对齐；现仅提供只读和冻结公开接口，不宣称任务文件已保留该语义。工作区约定没有公开关闭端口，未新增可写假开关。
- 可选语音包尚未加入 S1b 发行清单；没有引擎，按已裁决边界保持不可用。模型槽、录音与迟到回填不在本轮伪接线。

需要指挥协调的是上述 owner 接线与汇聚后的锁文件，不需要重新裁决产品方向。真机仍需验证全部窗口的遮罩首帧及恢复输入、原生防误触的有效值、macOS／Windows 的原子替换与热键失败回滚，以及真实视频的解码、减少动态和资源释放。

## 5. 第二阶段 B：界面接线与验收边界

已确认本会话 design 边界，读取 S1a 接口与 token 映射，并通过 `sumi task/context` 取得相关约束。平台页面通过 `src/app/composition/preference-pages.tsx` 的 `defineSettingsPages` 注册，替换对应入口；主题、语音界面仍由插件 manifest 和公开 surface 装配。使用 S1a 设置分组、行、控件、集合与浮层，不另做设置壳。壁纸库直接组合 S1a `AppModal` 与 `CollectionShell`，避免选择弹窗和集合壳同时显示两套搜索。

### 5.1 场景逐项落实

“已接线”表示源码及所列行为证据成立，**不表示已完成亮暗、窄窗或桌面真机的渲染验收**。本轮已逐项查看 35 个场景的亮暗原图及原型字段。能力缺席时不搬用原型样本。

| 场景 id | 实现及当前状态                                     | 偏离／限制                                                                                                                         |
| ------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 11      | 已接线：`GeneralCenter`、`DesktopBehaviorSettings` | 通知、自启、唤醒走原系统入口；只提供当前真实支持的简体中文。原生防误触不可改，见 134。                                             |
| 12      | 已接线：主题 surface 的 `AppearanceSurface`        | 通过原插件设置入口加载真实主题、媒体和字体设置。                                                                                   |
| 13      | 已接线：`PersonalizationCenter`、`UserCenter`      | 默认工作指令、回答语言按版本保存；工作区约定无关闭端口，不造开关。                                                                 |
| 24      | 已实现插件界面及 manifest 接线；发行装配待 S1b     | `VoiceInputSettings` 读取真实设置与就绪状态；无转写引擎时禁录音、禁启用，不占用快捷键。当前发行目录尚未包含该可选包。              |
| 25      | 已接线：`AppShortcutSettings`                      | 展示真实命令、范围、发送方式及搜索；不只复制图稿四行。                                                                             |
| 26      | 已接线：`BuiltinToolsCenter`                       | S1a 集合壳，真实工具目录、个人／工作区作用域、继承和版本保存，不沿用样本类别。                                                     |
| 27      | 已接线：`SecurityCenter`                           | 保留真实概览、规则、审计及高级设置；不引入虚构任务记录。                                                                           |
| 70      | 已接线：`SchemeSection`、`ThemeCatalog`            | 浅／深／系统与真实主题目录；不虚构高对比主题。                                                                                     |
| 71      | 已接线：`MediaSettings` 无背景选项                 | 明确无背景覆盖旧主题图片；桌面透出只说明真实原生可用性，没有伪造原生效果或桌面透明度调节能力。                                     |
| 72      | 已接线：真实森林资源                               | 来自已分发品牌资产。                                                                                                               |
| 73      | 已接线：真实奶油资源                               | 同上。                                                                                                                             |
| 74      | 已接线：真实夜航资源                               | 同上，选择背景不修改字号。                                                                                                         |
| 75      | 已接线：`CommittedRange`、S1a 合成入口             | 只模糊媒体层，调整结束才保存。                                                                                                     |
| 76      | 已接线：`BackgroundMedia`                          | 真实随包／本机视频、静音循环；当前界面视频上限 16 MiB，完整 100 MiB 目标未完成，见 5.4。                                           |
| 77      | 已接线：静态封面模式                               | 用真实封面；导入视频从实际解码帧提取，失败不发布假封面。                                                                           |
| 78      | 已接线：`MediaSettings` 用户媒体                   | 名称、类型与预览来自真实库；支持搜索、无结果和管理。                                                                               |
| 79      | 按外部服务裁决降级                                 | 无在线来源，显示未连接，不伪造下载进度；本机导入显示实际读取字节进度。                                                             |
| 80      | 按外部服务裁决降级                                 | 不制造网络失败；真实本机读取／校验失败走导入错误态。                                                                               |
| 81      | 已接线：`MediaImportDialog` 错误态                 | 保留输入与原背景；允许重试或取消。                                                                                                 |
| 82      | 已接线：`BackgroundMedia` 播放失败                 | 失败转真实封面，封面失败回底色，并提供可关闭的中文反馈。                                                                           |
| 83      | 已接线：减少透明设置                               | 用户和系统设置均可让媒体退出，S1a 稳定表面继续实底。                                                                               |
| 84      | 已接线：原生材质可用性说明                         | Windows／不支持原生材质时说明实色，仍允许应用内图片；原生效果待真机。                                                              |
| 85      | 已接线：排版设置                                   | 沿用真实字体名称／后备链和字号档位，不声称原型字体已全部分发。                                                                     |
| 86      | 已接线：减少动态设置与播放生命周期                 | 暂停、清 src、释放对象地址；静态封面保留，已有行为测试。                                                                           |
| 87      | 已接线：S1a 恢复背景确认                           | 恢复背景和合成参数，保留主题、字体及媒体文件。                                                                                     |
| 88      | 已接线：`ThemeImportDialog`                        | JSON／本机文件输入，先校验再保存安装，不拉远程媒体。                                                                               |
| 89      | 已接线：S1a 移除媒体确认                           | 用户媒体可移除；随包资源只读，引用保护沿用能力层。                                                                                 |
| 95      | 已接线：工作指令 S1a `EditorDialog`                | 从真实值初始化，冻结编辑版本，保存失败不关闭、不清空。                                                                             |
| 96      | 已接线：`ShortcutRecorder` S1a `EditorDialog`      | 录入只改草稿，确认才保存；冲突阻止写入，失败保留输入。                                                                             |
| 97      | 已接线：规则列表及新建 `EditorDialog`              | 不绕过高风险开关；用户级允许规则仍需单独确认，取消不写入。                                                                         |
| 107     | 已接线：`MediaImportDialog`                        | 本机文件→预览→校验→真实导入；取消和失败不切换背景；视频与封面同一次索引事务发布。                                                  |
| 108     | 已接线：`ThemeImportDialog` 失败态                 | 无效 JSON／主题校验失败保留输入，不安装失败主题。                                                                                  |
| 109     | 已接线：动态 owner 设置选择入口                    | 从已安装能力设置跳到原 owner；不复制其私有条目表。没有匹配设置时是真实空态／无结果。                                               |
| 134     | **未完成：原生桥与生产重启屏障缺席**               | 防误触禁用并说明原因；不显示假“已生效”或模拟重启。阶段 A 统一重启查询仍保守拒绝。                                                  |
| 171     | 主应用窗口已接线，独立内容窗待组合根接入／真机核验 | 首次握手前遮挡、失败不揭开；内容及新增 portal 设 inert，恢复吞并指针／键盘序列；跨窗口共享宿主代际。尚未证明所有独立窗口首帧成立。 |

### 5.2 公共接缝与 S1a 最小适配

- 中性目录投影：宿主 `desktop.background.read` → `listAppearanceThemePacks(host, 'appearance.background')`。主题插件声明 catalog `background-media`，`projectionTarget: 'appearance.background'`；平台不识别插件 id。值为数组：`{id,kind:'none'|'image'|'video',src?,poster?,playback:'static'|'dynamic',visibility,blur,notice?}`；只接受受限本机 data URL，视频必须有封面。空数组保持原主题语义，明确 `none` 则撤销旧背景。
- S1a 缺少媒体 owner 到合成器的可撤销投影接缝，在 app 侧新增 `@/shared/theme/background-contribution.js`：`setBackgroundContribution(root:HTMLElement,value:BackgroundCompositionInput|null):void`、`backgroundContributionOf(root):BackgroundCompositionInput|undefined`。仍调用 S1a `resolveBackgroundComposition/applyBackgroundComposition`；未修改其公共签名。背景渲染挂在 `WorkspacePreferences`，与原生窗口控件及启动遮罩共同从真实 App 根入口调用。
- app `@/features/preferences/ui/PreferenceRuntime.js` 导出 `PreferenceRuntime({bridge,appearance,dispatch,onNew})`；`@/features/preferences/application/use-desktop-privacy.js` 导出 `useDesktopPrivacy(bridge)`，独立窗口组合根可复用同一连接，不自行实现宿主隐私模型。
- 宿主新增 RPC `desktop.privacy.register/unregister` 参数 `{windowId}`、`desktop.privacy.read/cover` 无参数、`desktop.privacy.input` 参数 `{trusted,intentional}`。前四者返回 `{phase,generation,windows,...}`，输入返回 `{snapshot,consumed}`；使用既有授权控制面。新增／恢复窗先握手，宿主按自身时间执行闲置判定，不使用客户端时间戳。
- 主题插件新增 `theme.media.read({id,previewOnly?})`、`theme.media.import-bytes({jobId,displayName,base64,posterBase64?})`。字节导入不接受路径；主视频和封面一次索引事务发布。native file source 路径入口保留 100 MiB 存储限制；字节入口受当前 16 MiB 界面传输限制。缩略图与大视频读取只返回封面，不整包传输视频。`MediaIndex.selectionMode?:'inherit'|'override'` 兼容旧数据，明确无背景／恢复设置可覆盖旧主题图片。
- S1a 滑杆缺少“调整结束提交”回调，主题插件内 `CommittedRange` 保持原 `RangeField`，仅在指针／键盘／焦点调整结束后提交，禁止每帧写盘。没有改 S1a 调用方。
- 快捷键：`@/features/preferences/data/desktop-shortcuts.js` 导出 `migrateDesktopBindings(call,legacy):Promise<AppShortcuts>` 和 `saveDesktopBindings(call,before,next,register):Promise<void>`。真实设置入口先原生注册、再宿主保存；失败归还旧原生键，成功才公布新状态。发送方式等待原宿主 RPC，不另存第二份。
- 语音插件 `@topos/plugin-voice-input/browser` 导出 `VOICE_INPUT_SURFACE`；manifest 注册 `dist/surface-app/embedded.js`，入口 `mountPluginSurface`。待 S1b 加入可选发行目录后，通用插件设置路由直接消费，不在平台写专用分支。

### 5.3 本轮行为、构建与变异证据

使用 `verification-before-completion`，只运行受影响范围。新增行为均通过真实注册入口或真实控制／存储接口验证；UI 测试不比较文案、颜色。关键 Red：隐私 RPC 未注册 1 条失败；背景解析缺实现 1 文件失败；媒体新入口／明确无背景 2 条失败；视频封面原子发布 1 条失败；规则弹窗入口 8 条失败；重复挂载丢快捷键回填 1 条失败；大视频静态降级 1 条失败，随后分别转绿。

```sh
pnpm --filter @topos/app exec vitest run test/features/preferences test/features/security/ui/security-rule-create.test.tsx test/features/security/ui/security-center.test.tsx test/app/composition/settings-registration.test.tsx test/app/composition/appearance-theme-identity.test.ts
# 10 文件、39 条通过；覆盖版本／作用域、失败留草稿、冲突、确认门禁、隐私失败遮挡、StrictMode 重挂载和视频释放。
pnpm --filter @topos/host exec vitest run test/desktop-privacy.test.ts test/desktop-behavior.test.ts test/preference-rpc.test.ts
# 3 文件、5 条通过；真实控制入口、多窗代际、非信任输入不恢复、恢复只消费一次。
pnpm --filter @topos/plugin-app-theme exec vitest run test/media-store.test.ts test/media-control.test.ts test/background-projection.test.ts test/bundled-media.test.ts test/plugin-entry.test.ts test/public-surface.test.ts test/package/standalone-surface.test.ts test/wiring.test.ts test/typography.test.ts test/store-disk.test.ts
# 10 文件、49 条通过；含资源事务、原始内容校验、大视频降级及装配／依赖边界。
pnpm --filter @topos/plugin-voice-input test
# 2 文件、2 条通过；未连接降级与条件保存。
```

类型检查和 lint 按 `@topos/app`、`@topos/host`、`@topos/plugin-app-theme`、`@topos/plugin-voice-input` 四包执行。S1a UI 的旧 dist 首次缺 v6 出口，构建 `@topos/ui` 后重新核验；语音 embedded 构建和主题 standalone／embedded 构建通过。没有跑全仓、桌面安装包、BDD 全量或跨片联调。当前最终检查结果在本节尾补录。

手工变异：把 `BackgroundMedia.tsx` 的 `URL.revokeObjectURL(object)` 临时替换为无释放操作，运行 `pnpm --filter @topos/app exec vitest run test/features/preferences/ui/background-media.test.tsx`，**1 条失败**，失败直接指向未释放对象地址。finally 逐字节恢复，前后 SHA-256 均为 `2965812f7eee4868a232d35a9fc92fe7388e81d2d16eb5a00695c75747d985eb`；恢复后相关用例转绿。

补核发现旧公开 import 面用例不接受阶段 A 新增的 Node crypto import；未修改该守卫。媒体摘要改用 Node 22 标准 Web Crypto SHA-256，同一实现供品牌目录和媒体对象使用，随机暂存名用标准 `crypto.randomUUID`；公开 import 面用例重新通过。插件入口的精确注册预期新增真实的背景 catalog，保留严格全量比较。

Impeccable 静态 detector 单次执行，四组改动 UI 目标输出 `[]`。它不替代渲染与真机。首次 Sumi 检查恰逢变异还原，输入变化导致结果无效；稳定源码后检查已通过一次（`r20261127010834571-513674`），最后改动及回执落盘后再次检查，最终运行号在本节尾补录。

### 5.4 未完成、协作与真机点

1. **完整 100 MiB 视频传输未完成**：`packages/topos-core/src/protocol/control-limits.ts` 规定单消息 32 MiB，`topos-host/src/ws.ts` 真正执行上限；视频加 Base64 与封面会超过上限。没有放宽协议守卫。当前界面明确限制 MP4 为 16 MiB、图片为 6 MiB，为封面与协议留余量；已存在的较大视频使用真实静态封面并说明原因。要达到 100 MiB 需另行确定分块上传、分块／流式资源读取契约，不能把能力层文件读取上限当作 UI 已闭环。
2. **134／原生防误触及重启**：原生有效值桥、全窗口草稿聚合和后台准备屏障仍由对应组合根 owner 接入；缺席时本片不假装生效、不启动模拟重启。71 的桌面透出调节也未取得独立有效值入口，只有真实状态说明。
3. **24／发行装配**：S1b 需把新可选语音包加入发行目录；本轮没有越权修改它拥有的清单。无引擎始终未连接；未实现录音、转写或迟到回填。
4. **171／全部窗口**：主应用已挂载隐私 runtime 与实际 RPC；独立内容窗的组合根需按上文接口接入并核验首帧。S2 的输入贡献、任务复制／导入快照身份重映射仍保留阶段 A 接口边界，不宣称其已完成。
5. **视觉和原生真机尚未验收**：开发 Vite 回环监听 `127.0.0.1:5187`／伴随服务端口被沙箱 EPERM 拒绝；Ego 浏览器启动被 macOS hiservices XPC 拒绝，退出码 4，未提升权限、未循环重试。没有本轮产品渲染截图。`/tmp/s7-preview/index.html` 是由实际组件、临时真实 Host 快照和 owner 控制面构建的离线只读验收页，不能视为完整 RPC 或桌面截图。指挥可重新构建／本机打开核对浅深、窄窗、弹窗与长名称。
6. 真机重点：macOS／Windows 原生材质、所有内容窗首帧遮挡、恢复按键与点击不穿透、动态视频实际 codec／封面提取、隐藏窗口释放及减少动态／透明切换、自启与通知授权、原生热键占用和保存失败回滚。需补齐亮暗及窄窗证据后才能宣称 v6 视觉验收通过。

没有新增外部引擎或新的第三方版本；语音 UI 仅声明仓库已有 UI／React 版本依赖。本轮未提交、未推送、未修改 lockfile；跨片发行和锁文件由指挥汇聚。

最终补录：上述 25 个受影响测试文件、95 条用例通过；四包 typecheck／lint 均退出 0；语音 embedded 与主题 standalone／embedded 构建退出 0。最新主题构建同时包含 16 MiB 界面限制和媒体库单搜索组合。`git diff --check` 无输出；回执 35 个场景无缺失、无重复。`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 的稳定源码运行 `r20261127011351754-9185d3` 为 **PASS（delta）**，仅三项 control 变更信息；回执最终补录后再执行同命令确认，没有修改守卫或放宽基线。
