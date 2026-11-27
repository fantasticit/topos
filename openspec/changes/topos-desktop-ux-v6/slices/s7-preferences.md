# S7 第二阶段 A 实施回执

本回执只覆盖不依赖 S1a 的能力层。设置页面、输入贡献、原生窗口和背景合成尚未接线；没有将本回执视为任何场景的视觉验收。未提交、未推送、未修改锁文件，未新增外部引擎或外部服务连接。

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
