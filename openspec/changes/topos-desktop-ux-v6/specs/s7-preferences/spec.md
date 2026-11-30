# S7：外观、通用与个性化、安全、快捷键和语音输入

日期：2026-11-26。状态：第一阶段规格，供指挥审阅；下文要求是拟实现行为，不代表已有能力。范围为 35 个场景、C01/C04/C05/C11/C17 五项能力及快捷键接线。本阶段只新增本文，不实现产品、不写实施回执、不运行测试或构建。

## 1. 依据与场景清单

### 1.1 权威来源与现状证据

- 产品裁决：本 change 的 `design.md`、`gap-analysis.md` §3/§4 S7、`cindy-capability-research.md`。隐私屏按 design 第 4 条裁决实现应用内遮罩，不实现系统锁屏；外部服务只显示未连接态。
- 设计包根目录 D：`/Users/custw/.codex/visualizations/2026/11/26/01a217be-d968-7693-9c3e-0554bec6c431/meyli-topos-ux-v6/`。场景来自 `D/assets/v6/routes.csv`；每个 id 对应 `frames/light-NNN.png` 与 `dark-NNN.png`。已通过原件联系表逐项查看本片亮暗布局，单独查看 171 与通用亮暗长图；外观长图在联系表中核对。未运行产品，不将图稿当产品截图或真机证据。
- 字段与交互：`D/assets/v6/settings.js` 的 `settingContent`、`settings-dialogs.js` 的 `enhancedDialog`、`appearance.js` 的 `appearancePage`、`ux6-system-pages.js` 的 `ux6General`、`ux6-controller.js` 的 `ux6ShowPrivacy`；布局依据 `design.css`、`ux6.css`、`meyli.css`。通用页面以 `ux6General` 对旧页面函数的覆盖为准，不重复加入旧版字段。
- 桌面偏好：`packages/topos-host/src/desktop-config.ts` 的 `DesktopConfig/readDesktopConfig/writeDesktopConfig`。当前 `<数据根>/desktop/config.json` 以 JSON 合并写、0600 权限保存称呼、工作区选择、外观、发送键、通知和保持唤醒；当前不是原子替换，不宣称已具备崩溃事务。
- 提示词：宿主 `src/user-prompt.ts` 只生成称呼节，`workspace-prompt-dirs.ts` 装配目录。core 的 `src/composition/agent.ts` 接受 `promptContext`，`src/prompt/assemble.ts` 的 `recordSystemPrompt` 记录实际正文与 hash；`src/prompt/override.ts` 只允许覆盖 `persona`，不得用它新增工作指令节。`src/prompt/section.ts:287` 的 `renderTemplate` 一次替换变量，不递归解释插入值。
- 工具：core 的 `src/tools/registry.ts` 提供 `createDefaultTools/defaultToolNamesFor`；`src/composition/tools.ts` 另加询问和扩展工具；`src/composition/agent.ts:496` 在最终工具表上应用 `toolFinalizers`，随后做白名单与执行装配。宿主 `src/tool-gate.ts` 是执行前拦截；`security-rpc.ts/host-security.ts` 已有规则、作用域和审计，不等于逐工具启停目录。
- 外观：`packages/topos-plugin-app-theme/src/{schema,hero-media,store,user-themes,control}.ts`。当前 `StoredSkin.schemaVersion=1`、`hero:string|null`，图片上限 6 MiB；媒体签名只识别 PNG/JPEG/GIF/BMP/WebP，不支持据此宣称 MP4 可用。app 的 `src/shared/theme/appearance.ts` 当前只设置背景图；新合成仍归 S1a。
- 系统与快捷键：app 的 `src/platform/desktop/desktop-system.ts`、壳的 `src-tauri/src/system_preferences.rs` 已接自启／通知；`lib.rs/quit.rs/shortcuts.rs` 承载壳生命周期与窗口热键。app 的 `features/preferences/model/app-shortcuts.ts` 有 12 个命令，`data/shortcut-storage.ts` 用 `topos.app-shortcuts.v1` 本地 JSON；原生当前只持有窗口唤起热键。发送键另走宿主 `src/composer-shortcut-rpc.ts`，不可再存第二份。
- 存储与原 owner：core 的 `src/scope/home.ts` 提供 `layout.user/workspace(...).dataDir`，`src/store/local/doc-store.ts` 提供原子 `write` 和 `runExclusive`。`packages/topos-plugin-memory/src/{paths,settings,settings-surface}.ts`、`node/settings-control.ts`、`surface/ui/MemoryCenter.tsx` 已有自身作用域和设置贡献；平台不读取其私有文件，不复制其条目模型。

### 1.2 场景映射与偏离

下表组件是实现目标，标「新增」者尚不存在。平台设置组件位于 `packages/topos-app/src/features/preferences/ui/`，安全组件位于 `features/security/ui/`，主题业务组件位于主题插件 `src/surface/`。全部依赖 S1a 的设置壳注册、设置行／分组／反馈、集合壳、控件与浮层原语，不设计替代品。`slices/s1-interfaces.md` 本次读取时尚不存在，合入后按其契约适配。

| id  | 场景 → 实现页面／组件                                          | 相对 v6 图稿的偏离与理由                                                            |
| --- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 11  | 通用 → `GeneralCenter.tsx`                                     | 分组依 `ux6General`；无完整翻译链时只显示真实支持的简体中文，系统项按实际能力显示。 |
| 12  | 外观 → 主题插件 `AppearanceSettings`（新增）＋平台外观偏好控件 | 结构一致；目录和媒体来自真实资源，不展示样本安装状态。                              |
| 13  | 个性化 → `PersonalizationCenter`（新增）                       | 工作指令／回答语言属宿主；保存偏好和约定只挂真实 owner 贡献，缺席不可写。           |
| 24  | 语音输入 → 可选插件 `VoiceInputSettings`（新增）               | 无 provider 只显示未连接／不可用，不预选样本模型或伪造启用成功。                    |
| 25  | 快捷键 → `AppShortcutSettings.tsx`                             | 展示全部实际命令及应用内／系统范围，不把图稿四行当完整目录。                        |
| 26  | 内置工具 → `BuiltinToolsCenter`（新增）                        | 三个样本类别改为实际工厂工具目录；插件工具不混入本页。                              |
| 27  | 权限与执行 → `SecurityCenter.tsx` 及已有子面板                 | 保留真实规则与审计；删除样本任务执行记录链接，需真实查询范围。                      |
| 70  | 主题与模式 → `AppearanceSettings` 主题分组                     | 亮／暗／系统一致；高对比主题只在真实目录存在时出现。                                |
| 71  | 无壁纸桌面预览 → 背景分组                                      | 壳确认原生材质可用才可调桌面可见度，浏览器不模拟已生效。                            |
| 72  | 森林壁纸 → 真实图片资源项                                      | 保留构图参考；只有随产品实际分发或用户导入的资源才可选。                            |
| 73  | 奶油壁纸 → 真实图片资源项                                      | 同 72；路由样本参数不代表已安装。                                                   |
| 74  | 夜航壁纸 → 真实图片资源项                                      | 同 72；换主题不覆盖用户字号。                                                       |
| 75  | 背景模糊 → 背景分组                                            | 依赖 S1a 的背景合成原语，只模糊媒体、不模糊正文。                                   |
| 76  | 动态壁纸 → 媒体播放控件（新增）                                | 真实本地视频可用才进入动态状态，无素材保留导入入口。                                |
| 77  | 静态封面 → 同控件静态模式                                      | 用验证过的封面，封面缺失回底色并说明，不能冒充已生成。                              |
| 78  | 自定义壁纸 → 主题媒体集合（新增）                              | 显示真实名称／类型／封面，未导入为空态。                                            |
| 79  | 下载中 → 媒体任务反馈（新增）                                  | 未连接外部源不启动下载；删除固定 62%，总量未知用不定进度。                          |
| 80  | 下载失败 → 同任务失败反馈                                      | 只由实际传输失败产生；缺源是未连接，不伪造网络错误。                                |
| 81  | 导入失败 → 媒体导入反馈                                        | 真实读取／校验失败，保留旧背景和选择上下文。                                        |
| 82  | 播放失败 → 播放降级反馈                                        | 真实播放错误转封面，封面亦失败则底色。                                              |
| 83  | 材质与减少透明 → 外观材质分组                                  | 系统限制优先，请求值与有效值分开。                                                  |
| 84  | Windows 实色 → 同分组                                          | 禁用桌面透出，应用内壁纸仍可用。                                                    |
| 85  | 字体与辅助功能 → 平台外观偏好控件                              | 仅列可用字体／既有后备链，不宣称已打包原型字体。                                    |
| 86  | 减少动态效果 → 同控件与播放器                                  | 实际暂停／释放视频使用封面，不仅清零动画时长。                                      |
| 87  | 恢复背景确认 → `AppearanceResetDialog`（新增）                 | 只恢复背景与合成参数，保留主题／字体／媒体文件。                                    |
| 88  | 导入主题 → `ThemeImportDialog`（新增）                         | 复用主题校验；JSON 不含音视频字节，不自动拉远程媒体。                               |
| 89  | 移除壁纸确认 → `MediaRemoveDialog`（新增）                     | 只移除用户媒体；先解除活动引用，不删原文件或整个主题。                              |
| 95  | 编辑工作指令 → `DefaultInstructionsDialog`（新增）             | 初始值来自用户存储，无记录为空，不抄样本指令。                                      |
| 96  | 快捷键编辑 → `ShortcutRecorder.tsx`＋编辑浮层                  | 操作真实命令，冲突阻止保存，注册失败保留旧键。                                      |
| 97  | 权限规则 → `SecurityRulesPane.tsx/SecurityRuleCreate.tsx`      | 真实作用域与规则，空目录不复制两条样本。                                            |
| 107 | 导入媒体 → `MediaImportDialog`（新增）                         | 真实选择→校验→预览→确认；取消不改变背景。                                           |
| 108 | 主题校验失败 → `ThemeImportDialog`                             | 字段失败与恢复动作；无效主题不落盘、不替换当前主题。                                |
| 109 | 已保存偏好 → 原 owner 的设置贡献                               | 平台只挂载，不读取插件文件；作用域、修改／移除由贡献提供。                          |
| 134 | 重启反馈 → `GeneralCenter`＋`RestartPreferenceNotice`（新增）  | 请求值和有效值差异产生提示，删除模拟重启；忙碌时保留现场。                          |
| 171 | 隐私屏 → `PrivacyScreen`（新增）                               | 按 design 裁决遮挡全部应用内容窗口，有意输入恢复，不承诺系统锁屏。                  |

### 1.3 共用视觉与交互验收

- 设置正文独立滚动；窄窗导航、行尾控件、弹窗按钮可达。依赖 S1a 的窄窗、焦点归还与浮层栈原语，不用折叠隐藏正在发生的状态。
- 亮暗、加载、空、失败、取消态走 S1a 语义 token；弹窗实底，背景只绘制一次。减少透明优先于材质偏好，减少动态优先于视频偏好。
- 状态只有一个判据；不用颜色判状态，成功缺省不堆标记。错误包含事项、原因、真实可执行下一步，不显示内部标识。
- 媒体选择浮层的打开／处理中／完成或失败保持锚点，运动沿 S1a；减少动态版使用静态状态。隐私遮罩立即显示，不淡入泄露底层内容。Esc 处理最上层：录音取消、遮罩恢复、录键取消各不穿透。
- 新增录音、闲置配置、重启阻塞等图稿未覆盖的细节状态，在 UI 实现前补事前初稿并关联本文；文字 spec 不冒充这些状态的图片证据。

## 2. 能力规格

### 2.1 C01 默认工作指令／回答语言

**Cindy 对标。** 参考源码根 C 为 `/tmp/topos-cindy-ux-reference/apps/desktop/src/`。`C/main/host-settings/personalization.ts` 的 `commitPersonalization` 校验 owner、revision、8000 字符上限并回读；`C/main/app-settings/preferences.ts` 使用请求身份与 owner stamp。借鉴隔离、冲突及回执，不照搬云实例门控；未核实 Cindy 回答语言注入链，不作事实声明。

**Owner、数据与作用域。** 宿主拥有用户默认，界面只拥有未提交草稿。拟议 `UserTaskPreferencesV1={version:1,revision:number,defaultInstructions:string,answerLanguage:'input'|'zh-CN'|'en',useWorkspaceConventions:boolean}`。指令缺省空，语言跟随输入；约定保持既有行为，缺控制能力时不开放假开关。建议沿用 8000 字符上限，超限拒绝、不截断。该默认与长期偏好插件的数据不是同一份事实。

用户默认拟存 `process.layout.user(userId).dataDir('desktop-preferences')` 下 `task-defaults.json`，经 `process.storage.createDocStore`、`runExclusive` 和原子 `write`；锁内核对 `expectedRevision`，成功回读 `{scope,revision,value,availability}`。身份取宿主绑定的用户，不接受客户端任意文件路径或跨用户参数；不能塞入机器共享配置混淆用户范围。

**任务冻结与真实入口。** 设置→个性化→编辑／保存及回答语言选择；S2 的首次真实提交负责冻结。仅无历史的新任务首次提交时，在对应工作区 `dataDir('desktop-preferences')` 下拟建 `session-defaults/<安全会话标识>.json`，含版本、user/workspace/session 身份、revision 与默认值。路径段走现有安全校验，初始化独占且幂等；未发送草稿不占快照。已有历史无快照的任务保持迁移前行为，不追溯套用新默认。

保存只影响此后首次提交的新任务；继续既有任务读冻结快照。实际注入文本必须进入既有 `system.prompt` 事件及 hash，可从日志重建，不只留可变文件路径。任务导出／导入／复制需要与 S2 对齐：通过公开快照读取／重建保留默认语义，重映射任务身份，不复制宿主私有目录；旧文件缺快照保持兼容策略，不能自动套当前默认。

拟新增宿主静态模板 `prompts/07-user-preferences.md`，由运行 `promptContext.vars` 传入冻结正文；新节的开关与变量必须在所有装配入口提供，包括继有任务的空值／关闭分支，防止缺变量导致启动失败。用户模板符号按正文插入，不递归解释。不得扩 `OVERRIDABLE_SECTION_ORDERS`，也不并入称呼节；装配接线由实际 owner 汇聚。

**优先级与约定。** 平台权限／安全约束不可被偏好覆盖；任务明确语言、交付要求优先于默认。偏好节说明这是默认，不改写任务正文。关闭约定只能禁用可选约定注入，不能删除安全节、授权或任意 `promptDirs`；实际注入 owner 无公开开关时不可写，见 D2。

**状态、失败、取消与崩溃。** `loading→ready→editing→saving→ready`，分支 `unreadable/conflict/save-failed`。取消编辑不落盘；保存失败保留草稿，冲突不静默覆盖。快照写失败不启动模型；崩溃后快照不存在可重试，存在则复用，不能重新读取最新默认覆盖。用户正文不进入普通诊断摘要；进入实际模型请求和会话日志是其明确用途。

**缺席与接口。** 无宿主不可写；109 挂原 owner 的公开 surface/control，缺席显示不可用／空态。依赖 S1a 的设置、集合、对话框原语；S2 首次提交与导入身份；S1b 运行模板装配。S3 无需为用户指令增加模型用途。新增偏好读取／条件保存与会话冻结接口均是拟议，待 owner 冻结后注册 RPC。

**行为验收。**

1. 用户甲保存后，甲的新任务真实模型请求和日志同文；用户乙及已有任务不变。
2. 并发首次提交只冻结一次；修改默认后，重开旧任务仍用旧快照，新任务用新值；有历史无快照不追溯注入。
3. 明确任务语言不被默认改写；测试验证请求装配，不宣称能保证所有模型输出语言。模板符号不能引用其他变量，未启用新节的旧入口不缺变量。
4. 冲突／磁盘失败不改变已存值，草稿可重试；清空后新任务无旧指令；导出再导入保持语义且身份重映射。
5. 约定关闭不关闭安全规则；缺贡献不阻断基础偏好。变异将冻结读取改为当前默认，旧任务不变用例必须失败，再逐字节还原。

### 2.2 C04 语音输入

**Cindy 对标与现状。** `C/renderer/voice-input/startGuards.ts` 区分权限与就绪；`captureSession.ts` 处理采集代际、取消和设备失败。Topos 的 `features/models/model/model-purpose-options.ts` 明列 `transcription` 为闲置用途，未确认本地转写引擎。应用内回填不复制跨应用听写、声纹、词典或辅助功能权限。

**Owner、数据与持久化。** 建议可选插件候选 `packages/topos-plugin-voice-input/`，拥有设置、采集控制、转写与模型槽；壳只提供通用麦克风权限。插件自身 manifest 声明用户 `dataDir`，用 `settings.json`／DocStore 存 `{version:1,enabled:false,language:'auto'|'zh-CN'|'en',shortcut:'none'|规范绑定}`。模型绑定走 S3 的公开模型槽，不复制档案或凭据。平台仅挂通用输入贡献，不出现该插件的专有标识或分支。

采集临态拟为 `{captureId,ownerGeneration,target:{windowId,workspaceId,sessionId?,draftId,draftRevision},phase,elapsedMs,errorCode?}`，属于本次采集与原草稿。音频优先内存，建议单段 120 秒，同时限制字节量；具体字节阈值在编码确定时冻结。必须暂存时仅用本插件临时子目录、0600；完成／失败／取消清理，启动清理失去 owner 的遗留文件，不续录、不重传，不删用户原附件。

**入口与状态机。** 设置→语音输入显示就绪／语言／模型入口；S2 输入器的公开按钮贡献与可选应用内快捷键。`disabled/unavailable→idle→requesting-permission→recording→stopping→transcribing→result-ready→applied`，处理中可转 `cancelled/failed`，无语音为 `empty-result`。打开设置不请求麦克风；provider 实际就绪才允许采集，默认不预热、不后台录音。

停止录音不自动发送；转写结果先核验用户代际、窗口、工作区、草稿身份及 revision，再回填捕获选区。切换任务／草稿后迟到结果不写入新输入框，停在结果预览供明确插入／复制。不能绕过 S2 输入锁与 IME 事件。Esc、页面卸载、停用／代际替换、隐私遮罩采用同一取消路径：中断 provider、停止全部 track、释放音频上下文／URL，丢弃迟到结果。权限拒绝、无设备、采集错误、超限、引擎缺席和超时分别提供恢复动作。

**降级与跨片接口。** 本轮外部转写只显示未连接，不探测供应商、不发音频、不设样本模型、不新增引擎依赖。只有 audio modality 不等于可转写；没有已验证本机 provider 时，本轮完整交付为不可用设置与输入贡献，不声称真实转写完成。插件内部拟有 `readiness/transcribe(signal)/cancel` 适配端口；未来若跨插件 provider 必须声明依赖走 peers，本轮不擅自增加。

依赖 S1a 设置／状态／浮层原语、S3 模型用途选择、S2 通用输入贡献与条件插入端口；接口不足交 S1/S2 串行冻结，不先写替代输入器或专有平台 RPC。平台新增原语须证明通用性和多个消费者，不能为此插件单独放宽边界，见 D1。

**行为验收。**

1. 缺插件、缺 provider、仅有 audio 档案均不能录音或发送请求，文本输入仍可用。
2. 就绪测试适配器走采集→停止→结果→回填，发送调用数为零；这只证明契约，不证明真实识别质量。
3. 权限拒绝不进入 recording；失败／超限释放 track；取消、遮罩或停用后迟到结果不写草稿。
4. 切用户／任务后不串入新草稿；同一时刻最多一个采集 owner；IME、录键和重复快捷键不启动采集。
5. 崩溃遗留仅清理自身临时数据。真机验证实际权限、设备及释放；没有本地 provider 就如实记录真实转写未验收。

### 2.3 C05 内置工具管理与权限／执行

**Cindy 差异。** `C/renderer/components/settings/BuiltinToolsSection.tsx` 实际调 `maker.plugins.list/setEnabled/setProjectEnabled/clearEnabled`，有产品／用户／项目覆盖和 essential 限制。它是插件启停列表，不照搬为 Topos 平台插件清单。本片按 C05 做平台实际内置工具目录，与插件启用、授权分别管理。

**Owner、形状与作用域。** core 工厂拥有工具身份与实际装配元数据，宿主拥有用户／工作区启停偏好。拟存用户 `{version:1,revision,disabledToolKeys:string[]}`、工作区 `{version:1,revision,overrides:Record<toolKey,boolean>}`，均在对应 `dataDir('desktop-preferences')/builtin-tools.json`，锁内条件更新并原子写。工作区覆盖优先，移除覆盖恢复用户默认；未知旧键不应用、不变成任意名称匹配。

目录项拟为 `{key,title,description,available,unavailableReason?,configurable,requestedEnabled,effectiveEnabled,source:'default'|'user'|'workspace',appliesTo:'next-run'}`。身份来自实际工厂，标题取真实 `uiPresentation`；不能以静态三分类或 `DEFAULT_TOOL_NAMES` 常量替代真实可用性。询问／审批等控制工具不可停用；后台命令控制与命令执行器的依赖由同一工厂表达。插件工具不在此页逐项管理。

**真实入口与接线。** 设置→内置工具→用户／当前工作区→启停／恢复继承；无工作区不能写工作区覆盖。无副作用目录查询必须共用实际工厂与沙箱可用性判定，不为展示造运行、写日志或执行命令；PowerShell、命令禁用、无沙箱等分支均须真实。现有公开导出若不足，core 最小描述接口由指挥指定单 owner 串行接入，S7 不抢改，见 D3。

运行开始冻结启停投影；最终模型工具定义和执行分发必须共用过滤结果。可复用 `AgentConfig.toolFinalizers`，但须以工厂可验证身份标记内置项，不用插件 id 或模糊名称过滤，且不能覆盖既有 finalizer。不可停用控制项和扩展工具保留。禁用后新运行即使收到手工构造调用也不能执行该项；启用工具不等于授权，原有沙箱、审批、预算、写锁继续成立。

权限与执行页沿 `security.overview/rules/settings.update/rule.* /audit.query`；规则存储继续由 `HostSecurity` 的用户／工作区安全目录与既有原语管理，不新建同义存储。保留用户级允许、高风险授权、撤销拒绝规则等既有确认与审计。97 只改变真实规则呈现和入口，不更改权限优先级。

**状态与恢复。** `loading→ready→saving→ready`，失败 `unavailable/conflict/save-failed`；取消确认不写入。启停持久化后在下次运行生效，不拔出当前运行工具、不取消进行中调用、不重写其审批。崩溃只读取上次完整文档；目录错误不能展示假的全部启用空目录。普通授权仍依原语义，不强行套启停快照策略。无宿主不可写；缺插件不影响内置目录。

**接口与验收。** 依赖 S1a 设置／集合／作用域原语，S1b 注册宿主查询和条件保存，运行装配 owner 接 finalizer，S4 只接目录跳转。

1. 关闭实际内置工具后，新运行模型定义与直接执行均不可达；活跃运行保持冻结表，下次运行生效。
2. 用户／工作区隔离、覆盖清除恢复成立；未知工具、非法范围在 RPC 层拒绝，不可配置项不能绕界面停用。
3. 工具启用后未授权操作仍进入原审批／沙箱；停用不删除规则、日志或审批。
4. 目录符合实际平台／沙箱状态，查询无执行／运行／日志副作用；同名冲突仍拒绝，不能误删扩展工具。
5. 规则确认取消不写入，审计失败不报保存成功。变异只过滤模型表、不处理执行入口，用例必须失败，再还原。

### 2.4 C11 壁纸媒体与合成生命周期

**Cindy 对标。** `C/main/wallpaper-video.ts` 有清单 hash／字节数校验、传输去重、真实进度、暂存目录、验证后 ingest 和 finally 清理，失败保留预览。未据此宣称其有本 spec 的取消契约；取消是 Topos 本轮要求。Topos 现有图片格式及 6 MiB 上限保留，视频另设限。

**Owner、形状与存储。** 主题插件拥有媒体与任务；平台只消费通用背景描述，壳报告系统材质能力。复用 `userThemesLocation(...).dir`，其来源已是公开用户 `dataDir('themes')`；新资源仅在本 owner 子目录，不拼平台私有目录。既有配色／字体 `StoredSkin` v1 与 `hero:string|null` 保持兼容；不强改旧 hero 为必填对象。

拟议插件私有 `MediaManifestV1={version:1,assets:[{id,kind:'image'|'video',displayName,mimeType,bytes,sha256,relativePath,posterId?}],selectedId:string|null,playback:'static'|'dynamic',compositions:Record<id,{visibility:number,blurPx:number}>}`，存 `media/index.json` 与媒体文件。建议可见度 0–100、模糊 0–20px，均有限数；属于拟议政策、非原型样本选中值。真实签名／解码校验与安全相对路径必需，本体不塞 JSON 或会话日志。

视频建议独立上限 100 MiB，首期只接本机可解码 MP4；封面为验证过的本地图片。封面可由实际 WebView 解码提取后作为插件资源提交，无法解码则允许用户选择封面并拒绝动态应用，不能静默承诺转码或引入依赖。每个可应用视频必须先有封面；仍可能在后续运行时出现封面丢失，届时退底色并说明。上限待 D5 冻结。

选择／播放偏好属当前用户、当前电脑。构图、遮罩、面板保留既有 `heroComposition`；可见度须通过 S1a 统一合成映射到遮罩，不能在平台／插件各存一份等价遮罩真相。每媒体保存参数，换主题不改用户字号。减少动态或减少透明任一系统／用户要求成立即降级，保留请求值，不以有效值覆盖偏好。Windows 不透桌面但仍支持应用内壁纸；macOS 原生材质以壳报告和真机为准。

**入口、事务和状态。** 设置→外观→集合／导入／移除／恢复背景／主题导入。导入 `idle→selecting→validating→preparing-poster→staged→committing→ready`，分支 `failed/cancelled`。确认前旧背景保持；先写暂存资源并校验，再原子发布索引与活动引用。索引只指向完整资源；崩溃暂存不自动应用，启动回收无引用暂存。失败不能落半份可选主题。

传输任务拟为 `{jobId,generation,assetId,phase,loadedBytes,totalBytes?,errorCode?}`，状态 `queued/transferring/verifying/committing/completed/failed/cancelled`。本轮外部源未连接：79/80 的产品显示未连接，不请求 CDN、不复制百分比；用本地可控源验传输契约不等于外部下载上线。取消中止 IO、删暂存，迟到完成不应用；未知总量用不定进度，验证 hash／格式后才 completed。

播放另有 `poster/loading/playing/paused/failed` 状态；有效暂停原因由用户静态、减少动态、窗口不可见、隐私遮罩、卸载统一投影，解除一个原因不能越过另一个原因恢复。活动背景每个消费窗口最多一个解码实例；跨窗口不能共享 DOM 播放器，但须共享资源状态与引用，不重复下载。装饰视频静音／循环／不抢焦点。错误退封面，封面也失败退底色；重试只作用当前资源。关设置不销毁任务壳正在使用的背景，窗口销毁释放其解码／URL／租约。

移除当前媒体先提交安全回退、释放引用后删无引用字节；非当前媒体移除不改背景。不能删用户源文件、其他主题／预览仍引用的资源；以引用集合／租约回收，不以「关闭设置」代替回收。恢复背景只重置选择与参数，媒体库／主题／字体保留。主题导入／导出复用 schema 校验；JSON 不携媒体，不自动读取任意 URL；路径穿越、非法色板、未来主版本均拒绝，兼容旧 v1 图片。

**缺席与接口。** 无主题贡献回平台默认外观，保留资源；无外观应用端口只能只读目录并说明。沿 `PluginClientAppearanceAccess.read/write/changed` 与 S1a 通用背景描述适配；不规定替代 S1a 类型，不在平台再存媒体选择／播放状态真相。插件自己的 media list/import/remove/cancel control 与 manifest 一致，不让平台硬编码这些方法名。S2 消费背景，其他切片不各写视频逻辑。

**行为验收。**

1. 真实图片／视频导入后重启可用；伪扩展名、损坏、超限、越界路径、校验失败不替换旧背景。
2. 取消／迟到完成不改选择，无暂存泄漏；崩溃恢复索引只指完整文件；无封面不伪报可应用视频。
3. playing 后减少动态实际停止视频解码并用封面，减少透明恢复实底；解除遮罩但仍减少动态不播放。
4. 多窗口不重复下载；反复打开设置不增加解码器；仍在使用的资源不被回收。播放错误、封面失效、显式重试均可恢复。
5. 换主题保留字号，恢复背景不删库，移除失败保持索引／背景一致，用户源文件始终保留。
6. 外部源缺席零下载请求／假百分比；可控源验证真实字节、hash 失败、取消／重试。变异去掉代际判定，取消后迟到完成用例必须失败。
7. 真机核对亮暗、macOS 材质、Windows 实色、失焦／多显示器、窄窗、封面与解码／内存释放；截图不能代替这些行为。

### 2.5 C17 隐私屏、防误触与待重启偏好

**Cindy 与裁决。** `C/main/window-behavior-settings-store.ts` 分开防误触、awayGuard 与 delay；`C/main/remote-desktop/awayGuardService.ts` 涉及原生遮屏、输入监测、系统锁定。Topos 删除系统锁定／认证／防截图承诺。`C/renderer/lib/swallowActivationClick.ts` 只安装于 Windows，其时序窗口不证明 macOS 原生防误触已实现。

**Owner、形状与存储。** 宿主拥有本机请求偏好，壳拥有系统有效值，界面拥有遮罩／焦点临态。拟扩展 `DesktopConfig` 的可选 `windowBehavior:{focusGuardRequested:boolean}`、`privacy:{idleEnabled:boolean,idleMinutes:number}`、`startup:{page:'resume'|'new-task'}`。自动遮罩缺省关闭，建议闲置 5 分钟、范围 1–60；这是拟议默认，不是搬原型样本。继续用 `desktop/config.json`，补原子替换并保留未知字段；Rust 不另存第二份配置，经启动握手取得必要字段。

系统回读拟为每项 `{supported,requested,effective,reason?,requiresRestart}`，防误触 effective 是本进程实际安装值；pending 由 requested/effective 差异计算，不存过期布尔标记。改回原值即清待重启。自启仍以系统登录项为事实，通知权限与应用偏好分开；无能力不显示已生效。机器偏好与 C01 用户默认隔离，通用恢复默认不改用户身份、工作区、外观、模型或任务数据。

隐私临态拟为 `{phase:'visible'|'covered',reason:'manual'|'idle'|null,generation,coveredWindowIds,returnFocusToken}`，本机全部应用内容窗口共用代际；临态不落盘。新窗口／重连先握手再呈现内容，covered 时首帧就遮挡；崩溃重启不续用旧焦点 token，不宣称崩溃后系统安全锁定。偏好与窗口状态完成加载前不展示敏感内容。

**真实入口与恢复。** 通用→立即体验与可选闲置触发，可绑应用内命令，不加系统全局输入监听。遮挡主窗口、设置浮层、预览与任务状态独立窗口的应用内容；原生标题栏系统控件不承诺覆盖。依赖 S1a 最上层遮罩／焦点／任务壳挂载原语，S2 登记新窗口，S1b 接全局入口，不创建跨应用全屏遮罩。

闲置依据所有应用窗口最近有意输入，不监视其他应用、不把流式输出当输入。可信键盘按下、指针按下／触摸或返回按钮恢复，鼠标移动、焦点事件和脚本事件不恢复。消费完整恢复事件序列，不得同时批准／删除／发送底层内容或把恢复按键写草稿。先解除所有遮罩，再归还有效焦点；对象消失回安全任务壳焦点。遮罩不停止后台任务、不自动处理审批；取消录音、暂停视频、通知隐藏正文，均消费同一通用内容隐藏状态。

**防误触。** 仅吞失焦窗口被指针激活对应的完整点击序列；第二次点击正常，不吞键盘切回后的输入，不对已激活窗口每次重置。按窗口跟踪，以原生激活来源为依据，不能靠 focus 后固定延时猜测。不支持平台禁用并说明；壳启动安装成功才报告 effective，不能按原型 platform 参数假装支持。

**重启状态机。** `unchanged→saved-pending→checking→blocked|ready→restarting→applied|failed`。只由明确按钮重启；统一检查宿主活跃运行／待审批、客户端未持久化草稿／上传／录音、未提交媒体操作。存在阻塞保留现场并提供处理路径，不强停、不自动批准、不丢草稿，可稍后重启；S9 更新复用同一忙碌结果。

退出前持久化允许保存的草稿；忙碌检查与退出之间须在实际启动入口建立短期准备屏障或原子再核验，防止检查后新运行被杀。复用并核实 `quit.rs` 的 sidecar／后台语义，不假称已有安全重启命令。写失败无 saved 假成功；取消／壳失败保留请求，重启后依据壳 effective 回读计算 pending。壳失联显示未应用，不自动重试退出。

**通用设置及快捷键（25/96）。**

- 界面语言未核实完整 i18n，首期仅显示实际支持的简体中文，不保存无消费者的 English；回答语言独立属 C01。
- 启动页 resume 只恢复仍属当前用户且可访问的工作区／任务，失效回新任务；不切用户、不改 cwd；后台自启不抢前台。S2/S1b 负责真实启动导航消费。
- 自启／通知／保持唤醒复用既有链。状态浮窗与通知路由由 S2 提供；菜单栏按壳实际能力，不造用量摘要或虚假平台支持。通用恢复默认需真实确认和系统回读，部分系统项失败单列，不能将整组伪报成功。
- 发送键沿 `composerSendShortcut:'enter'|'modifier-enter'` 与现有宿主 RPC，IME 候选确认不发送、Shift+Enter 换行由 S2 消费，快捷键页不复制保存键。
- 快捷键沿 12 个实际 `AppShortcuts` 与规范绑定／none；编辑 `idle→recording→validating→applying→ready|conflict|failed`。录键暂停命令触发，Esc 取消；应用内冲突与系统注册冲突分开，未来贡献通过通用命令目录检测。仅真实原生注册项称为系统全局快捷键。
- 建议桌面迁移为宿主配置 `shortcuts:{version:1,bindings}`；`topos.app-shortcuts.v1` 仅为旧源，宿主无值时导入，写并回读成功才标迁移，多窗口订阅宿主事实。浏览器保留本地模式并说明范围，不伪称同步。原生 `shortcuts.rs` 已有先注册新键再释放旧键、失败回滚的事务，应复用。迁移是否纳入见 D4。

**行为验收。**

1. 遮罩覆盖所有已登记窗口及新窗口首帧；后台运行／审批不变，视频停、录音取消；通知不泄露正文。
2. 有意输入仅恢复一次、不穿透；移动、流式更新、脚本事件不恢复；焦点回原控件或安全退路。可控时钟验证闲置边界，不以固定 sleep 后断言。
3. 防误触只吞激活序列，第二次执行一次；键盘切回与多窗口互不串，不支持平台不能假有效。
4. 修改→待重启→改回消失；磁盘失败无 saved；运行／审批／未落盘草稿／录音任一存在不重启，检查后启动竞争受屏障或再核验保护。
5. 真重启回读 effective，失败／取消保留请求与任务／草稿；S9 与 S7 忙碌判据一致。变异忽略待审批状态，阻塞重启用例必须失败。
6. 快捷键迁移幂等不覆盖宿主已有值；注册失败旧键仍有效、请求键无假成功；冲突／录键／IME 不误发消息或录音。
7. 启动失效对象回退，系统自启／通知未应用可处理；真机核对多窗口恢复、激活点击、菜单栏／托盘、通知与退出重启。

## 3. 公共接口与切片协作

| 接缝                             | owner → 消费者              | 约束                                                                       |
| -------------------------------- | --------------------------- | -------------------------------------------------------------------------- |
| 设置／集合／控件／浮层／任务挂载 | S1a → S7                    | 依赖 S1a 对应原语，接口文档合入后适配，不另造注册表或 token。              |
| 通用背景描述与合成               | S1a ↔ 主题 owner            | S7 提供资源与有效偏好，S1a 唯一合成；平台无媒体私有状态。                  |
| 偏好条件保存与会话冻结           | S7 宿主 → S2/S1b            | 用户范围、revision、首次提交、日志可重建；导出导入通过公开快照语义重映射。 |
| 用途／模型槽选择                 | S3 → 可选贡献               | 实际转写调用者就绪才可用，不扩散凭据，不改 S3 枚举。                       |
| 输入贡献与条件回填               | S2/S1 → 可选贡献            | 草稿身份／revision／输入锁／取消，缺席不影响文本输入。                     |
| 实际内置工具目录与过滤           | core／S7 → 安全页／运行装配 | 工厂同源、不可停用项、next-run 生效；公共导出串行冻结。                    |
| 隐私代际与内容隐藏               | S7／壳 → S1b/S2 窗口        | 新窗口先读状态再画内容，通知、音频、背景共同消费。                         |
| 忙碌与重启准备                   | 宿主＋S2／壳 → S7/S9        | 同一运行／审批／草稿／未提交操作判据及退出准备屏障。                       |
| 桌面配置扩展                     | S7 → S8/S9/S1b              | `desktop-config.ts` 归 S7，其他片交字段需求，不并行各写一份。              |

## 4. 实现计划（后续阶段执行）

核心行为按 Red→Green→Refactor→Wire；非核心静态页面不编写表现层断言，以类型／lint 与人工复验负责。新逻辑拆分至单文件有效代码不超过 500 行；测试镜像 `src/`、import 用 `@/`。下列新增路径均是计划，不宣称已存在；共享文件的接线交 owner，不代表授权本片并行修改。

| 顺序 | 阶段与结果                                                              | 计划修改／新增文件                                                                                                                                                                                                                                                                                                                            |
| ---- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Red：冻结 D1–D5 与 S1a/S3 接口，写用户隔离、快照、条件保存失败用例。    | 新增宿主 `test/task-preferences.test.ts`、`test/task-preferences-snapshot.test.ts`。                                                                                                                                                                                                                                                          |
| 2    | Green：用户默认、原子快照与纯渲染；Refactor 保持称呼职责单一。          | 新增宿主 `src/task-preferences.ts`、`task-preferences-snapshot.ts`、`task-preferences-rpc.ts`、`prompts/07-user-preferences.md`；必要时改 `src/user-prompt.ts` 的模板目录接入，不把偏好塞称呼节。                                                                                                                                             |
| 3    | Wire：个性化真实保存、首次提交、模型请求和 system.prompt。              | 新增 app `features/preferences/model/task-preferences.ts`、`data/task-preferences.ts`、`ui/PersonalizationCenter.tsx`、`DefaultInstructionsDialog.tsx`；原 owner 只改自己的 `src/settings-surface.ts`／`surface/ui/MemoryCenter.tsx`。S2/S1b 集成首次提交／模板变量补丁，缺 Wire 不验收。                                                     |
| 4    | Red→Green：工具目录、继承、执行不可绕过；Refactor 同一工厂投影。        | 新增宿主 `src/builtin-tools.ts`、`builtin-tools-rpc.ts` 与镜像 `test/builtin-tools*.test.ts`。core 必要导出由指定 owner 改 `src/tools/registry.ts`／公开导出和测试，S7 提交需求。                                                                                                                                                             |
| 5    | Wire：26/27/97 接真实目录／规则／审计。                                 | 新增 app `features/security/model/builtin-tools.ts`、`data/builtin-tools.ts`、`ui/BuiltinToolsCenter.tsx`；改 `SecurityCenter.tsx`、`SecurityRulesPane.tsx`、`SecurityRuleCreate.tsx` 与安全端口，宿主仅必要改 `security-rpc.ts`。finalizer 交装配 owner 接入。                                                                               |
| 6    | Red→Green：媒体验证、取消、索引／引用恢复；Refactor 状态与 IO 分开。    | 主题插件新增 `src/media-store.ts`、`media-jobs.ts`、`media-playback.ts` 与镜像测试；改 `hero-media.ts`、`store.ts`、`schema.ts`、`control.ts` 与自身 manifest。                                                                                                                                                                               |
| 7    | Wire：外观真实导入／选择／播放与恢复。                                  | 主题插件新增 `src/surface/AppearanceSettings.tsx`、`MediaImportDialog.tsx`、`MediaRemoveDialog.tsx`、`ThemeImportDialog.tsx`、`AppearanceResetDialog.tsx` 及主题样式；改 `standalone.tsx/embedded.ts`。app 只改 `features/preferences/application/` 适配；合成不改 S1a 文件。                                                                 |
| 8    | Red→Green：配置迁移、遮罩、恢复吞事件、防误触、重启竞争。               | 宿主新增 `src/desktop-preferences-rpc.ts`、`restart-readiness.ts` 与镜像测试，改 `desktop-config.ts`、必要的 `control-appearance-params.ts`；app 新增 `features/preferences/model/privacy-screen.ts`、`restart-preferences.ts` 与镜像测试；壳新增 `src-tauri/src/activation-click.rs`、`restart-preferences.rs`，改 `system_preferences.rs`。 |
| 9    | Refactor→Wire：11/134/171、启动页与通知事实。                           | 改 `GeneralCenter.tsx`、`platform/desktop/desktop-system.ts`；新增 `PrivacyScreen.tsx`、`RestartPreferenceNotice.tsx`。启动／新窗口／退出注册补丁交 S1b/S2／壳 owner；S9 复用 readiness。                                                                                                                                                     |
| 10   | Red→Green→Refactor→Wire：快捷键迁移、冲突及真实命令一次触发。           | 改 app `model/app-shortcuts.ts`、`data/shortcut-storage.ts`、`ui/AppShortcutSettings.tsx/ShortcutRecorder.tsx`；新增宿主 `src/desktop-shortcuts.ts` 与镜像测试。壳 `shortcuts.rs` 的扩展仅经 owner 接入，不在页面写第二份监听。                                                                                                               |
| 11   | Red→Green：语音缺席／权限／取消／过期目标；Refactor 清资源；Wire 贡献。 | D1 后新增可选插件 `src/plugin.ts`、`settings.ts`、`model-slots.ts`、`control.ts`、`capture-session.ts`、`transcription-session.ts`、`surface/VoiceInputSettings.tsx`、镜像测试及自身 manifest；不新增依赖／lockfile，不接外部成功态。S3/S2／壳 owner 集成公共接缝。                                                                           |
| 12   | 验证／变异／人工证据与实施回执。                                        | 实施后才写 `slices/s7.md`；本阶段不创建。按实际改动包的相关用例、typecheck/lint，真机项逐项记录。                                                                                                                                                                                                                                             |

**明确不碰。** S1a 的 `packages/topos-app/src/shared/theme/`、`packages/topos-ui/`、设置／集合／控件基础层；S1b 的 `AppSettings.tsx`、`App.tsx`、全局导航／注册；S2 的 `AppComposer.tsx`、会话创建、草稿、任务壳／浮窗；S3 的 `features/models/`、用途／来源／凭据；S4 插件目录／安装器；S5 技能；S6 自动化／渠道；S8 扫描／清理；S9 关于／诊断／用量。共享 `run-driver.ts/run-wiring.ts`、RPC 分派、Rust `lib.rs/quit.rs` 只交小补丁给 owner 汇聚，不并行抢写。平台／插件守卫不改。

**后续验证。** 仅修改包的受影响 Vitest 文件与该包既有 typecheck/lint；具体命令实施前读 `package.json` 冻结，不虚构已跑命令。会话冻结／恢复／装配依 `control/rules/testing.md` 选对应 BDD，不跑全仓测试，全量联调交指挥。关键逻辑按各节变异用例验证并逐字节恢复。真机需 macOS/Windows 材质、系统自启／通知、麦克风、多窗口隐私／激活点击、快捷键注册、安全重启；未实测不宣称通过。

## 5. 待指挥裁决

| 编号 | 问题                                                 | 推荐选项与影响                                                                                                                                                                                               |
| ---- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1   | 可选语音插件名称、输入贡献端口与本机引擎未确认。     | 接纳候选 `topos-plugin-voice-input`，先完成就绪／取消／贡献契约，缺 provider 禁止录音；不新增依赖。S1/S2 指定通用输入贡献 owner。若本轮要求实际离线转写，需明确可复用引擎与支持范围，不能以 audio 类型代替。 |
| D2   | 偏好新任务冻结还是 next-run 更新；约定开关由谁控制。 | 按首次真实提交冻结，既有任务不追溯；S2/S1b 接快照／模板变量。约定仅经实际注入 owner 控制，缺口先不可写。若改 next-run，必须同步改文案和验收。                                                                |
| D3   | 无副作用内置目录如何共享工厂元数据。                 | 指挥指定 core/host 单 owner 冻结最小中性描述接口；S7 消费并复用 finalizer。若接口不足，先真实只读目录，不上线无接线开关。                                                                                    |
| D4   | 闲置范围、防误触支持、快捷键持久化迁移。             | 应用内闲置、防误触仅开放壳实际支持平台；建议桌面热键迁宿主，浏览器保留本地。S9 共用忙碌查询，S1b/S2 消费启动页；真实翻译到位前不开放 English。                                                               |
| D5   | 视频上限、下载场景与壁纸资产分发。                   | 图片保持 6 MiB，视频暂定 100 MiB；外部源未连接，传输取消／失败用本地可控源验机制。72–74 只有确认随产品分发真实资产时验对应资源，否则使用真实用户素材并记偏离，不复制样本安装／下载状态。                     |

本阶段核对：已只读运行 Sumi task/context；共享状态读取回执因沙箱不可写未记录，需指挥补记，不修环境、不修改其他文件。未运行 `boundary confirm`、`run check`、测试或构建。本文只描述源码与设计证据，不声称产品实现或真机验收完成。

## R25a · 壁纸绘制与稳定布局（2026-11-29）

![R25a 亮暗局部初稿](../../assets/r25a/layout-draft.png)

生成脚本未入库。内置及本机上传图片、视频静态封面共用真实图片铺底，遮罩单独叠加一次；图片须完成解码并实际贡献屏幕像素，不能只核对节点或资源地址。减少透明度、无壁纸及加载/错误沿用既有降级路径，不修改已保存的可见度和对比度规则。

可见度说明始终按同一全文占位，未夹紧时隐藏且不进入辅助树；窄窗自然换行保留空间，百分比固定 4ch 并使用等宽数字。选择「无」时保留禁用滑块并显示 0%；移除壁纸按钮隐藏时保留槽位，避免导入说明重新换行。切换资源、采样完成和拖动不应改变说明行高度。

壁纸像素回归已迁入 `packages/topos-app/test/features/preferences/ui/wallpaper-pixels.browser.test.ts`，随应用包运行。该用例验证背景绘制，不代替说明行高度或原生窗口验收；实际执行及限制见 [R25a](../../slices/r25a.md)、[R25d](../../slices/r25d.md)。

## R25c · audit24 表面与设置残差（2026-11-29）

事前 C1–C4 初稿：[亮色](../../assets/r25c/draft-light.png)、[暗色](../../assets/r25c/draft-dark.png)；生成脚本未入库。审计范围与逐项实现以 [R25c 回执](../../slices/r25c.md) 为准，以下用户裁决覆盖旧的相反约定。

- 暗/亮对话输入框采用与卡片相同的极淡 tint 和 1px 细边框，透出壁纸，可使用背景模糊提升可读性；减少透明度时回退实色，亮色文字保持清晰。
- 图标容器统一为卡片 tint + 1px 描边，暗色单色图标使用浅色资源，无白色方底；资源由各插件 manifest 声明，平台不按插件分支。
- 设置与主导航选中统一浅底 + 1px 描边、同宽，无左侧竖条；非当前项静止时不带浅底，hover/选中仅变色不变尺寸。
- 同行控件同高同中线；同状态使用同一徽标；详情操作到 Tab 保持 24–32px，连接凭据帮助使用链接色和外链图标、左缘对齐输入框，下拉与输入文字左缘对齐。
- 设置分节统一间距，外观选项同高同边框，通知拒绝状态给出可理解的说明和真实可用的后续操作；用量、诊断、安全及模型空态文案按首次使用的企业用户可理解的用途描述。
- 面向用户统一称「对话」，不暴露 MCP、Agent 运行时或内部标识；Token 仅可用于用量单位。插件用途文案在各插件 manifest 修改，不在平台替换。技能/插件页不增加单独标题区域；持续目标按 R25b 删除，U-1 作废，U-12 不做。

亮暗、窄窗、长文、键盘路径及减少动态/透明效果均须覆盖。代码实现不等于原生验收，未实测项保留回执中的限制。
