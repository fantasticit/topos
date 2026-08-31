# 任务

## PR53 评论 6—8 后续修复

本节替代下方前两轮“仅记账”的范围决定；历史验证数字保留，不作为本轮验收证据。

- [x] 6：新增公共 UI 运行库协议与 App Adapter；动态构建按 ABI、精确版本和公开导出共享 React/ReactDOM/Antd，拒绝重复框架与悬空 import，保留旧 bundle 加载兼容。
- [x] 7：按 owner 原子隔离目录提示词的读取、解析、校验与装配错误；健康插件继续，核心/宿主仍严格失败；真实 Agent 记录并发送诊断，模型正文保持可重建。
- [x] 8：定时任务直接导出标准 `owner`；官方 UI 目录统一聚合原模块，移除专项包装。
- [x] README、SDK README、AGENTS 与设计同步；明确公共库共享不等于共享 App 私有 Context，提示词隔离不等于撤销其他能力。
- [x] 最终全仓验证、浏览器冒烟与独立复审；提交与正常推送门禁的最终结果见 PR 回复。

当前可核对的阶段证据（不代替最终全仓验收）：

- 逐个读取当前十四个插件的 `dist/ui/bundle.js` 文件大小，合计 406341 字节；此项仅统计动态插件 JS，未包含 CSS、App 产物或宿主公共库，不据此推断 App 总体体积。
- 提示词单元与真实 Agent 回归共 12 条通过，两个坏输入分别为 frontmatter 和无前缀 id，均最终 `run.finished/status=ok`；模型请求正文与 `system.prompt` 一致，坏来源不进入正文，告警持久化并发出。
- core 完整覆盖率批次：267 文件、2967 条通过、12 条既有跳过；随后兼容性类型调整与终态断言补充后，完整 typecheck、lint 和上述 12 条新回归重新通过。
- 禁用 owner 隔离的变异使 12 条新回归中 9 条变红；`cmp` 与 SHA256 确认逐字节还原。

本轮补充验收：

- 相同文件大小口径下，14 个动态插件 JS 从 7,319,199 降到 406,341 字节（减少 94.45%）；App 全部 `dist` 文件从 16,032,484 增至 16,445,301 字节（增加 412,817）。两者合计从 23,351,683 降至 16,851,642 字节，净减少 6,500,041。此口径不是压缩安装包、网络传输量或启动下载量，也不包含插件 CSS。
- 真实浏览器分别在开发服务与生产构建预览中通过 App 装载器加载 context/artifact 的 HTTP 发行入口，挂载按钮和图标；点击调用真实插件的控制代理，参数为测试工作区/会话；切换外观触发两次订阅通知；卸载后 DOM、样式、订阅、模块全部清空，控制台无 error。只替换静态目录和资源运输端口，不启动宿主或读取用户配置。可复跑 `node packages/topos-app/test/browser/serve-plugin-ui-fixture.mjs`，开发端口 5187、生产端口 5188。
- 独立复审发现并修复两项构建兼容缺陷：开发版 React 命名空间误要求生产不存在的导出（真实库 Red1→Green）；异步枚举时并发消费者绕过依赖版本冲突检查（独立双消费者 Red1→Green）。最终构建器 10 条、工具全量 137 条通过，复审原始真实 Antd 双版本探针确认构建拒绝。
- 插件开发技能同步共享协议与故障隔离边界，并经 `quick_validate.py` 验证；本机缺少 PyYAML，使用 uv 隔离运行，未变更仓库依赖。
- 新增变异：将框架导出枚举切回开发模式使真实 React namespace 用例失败 1 条；删除 automation 标准 owner 导出使激活用例失败 1 条。均等待测试退出后逐字节还原，`cmp` 与 SHA256 一致。未构建或交付变异产物。
- 全仓覆盖率首次执行中，22 包共 9,082 条通过；App 的 1,697 条中仅依赖审计失败，原因是公开 `./shared-runtime` 入口未加入点名表。补充该精确入口及职责说明，没有扩大其他入口或下调阈值；定向 6 条通过，完整 App 验证另行记录。
- App 完整重跑 290 文件、1,697 条通过，覆盖率门槛保持不变；与其余 22 包合计 10,779 条 Vitest 通过、core 既有 12 条跳过。桌面 Rust 48 条通过、1 条既有忽略；工具 137 条和 eval 68 条通过。
- 全仓生产构建、类型与 lint 检查通过；最终稳定源码再次全仓构建，受后续修改影响的 App/tools 类型与 lint 定向重验通过。依赖审计补充与两项构建修复均经独立复核，无剩余 must-fix。差异、格式、占位内容和技能检查通过。

## PR53 复评 5473805187 修复

- [x] A：诊断兜底摘要显示精确归属，CLI/App 共用；归属控制字符转义，不把原始事实当正文。
- [x] B：摘要与详情的自然换行折成空格；坏详情独立降级，长度和其他控制字符限制保留，原始事实不变。
- [x] C：插件生成帮助默认最多 78 显示列，适应窄终端，长用法与描述分行且保留内容与续行缩进。
- [x] D：完整诊断列表按名称的中文顺序排列，同名以 key 稳定排序，不随包名改变不同名称的顺序。
- [x] README、插件开发技能与设计规则同步；当轮将 6—8 留作已知事项，现由顶部后续修复替代。
- [x] 新鲜验证与独立复审；最终远端交付和推送门禁结果以 PR53 回复为准。

本轮验证（不复用上一轮数字）：

- 全仓生产构建、typecheck、lint 通过；技能正文同步后单独重构建技能包。首轮 lint 报测试字符串拼接违反 prefer-template，修正后全仓重跑通过。
- doctor 157、CLI 1065、技能包 219 条完整覆盖率测试通过；App 诊断中心及设置页 22 条通过，覆盖率阈值未修改。
- 变异验证：恢复 owner 排序杀 1 条、取消自然换行规范化杀 2 条、移除兜底归属杀 2 条；CLI 取消行宽限制杀 4 条。各次变异均逐字节还原并核对 SHA。
- 独立复审发现兜底归属中的 C1 控制字符仍会原样输出，补充转义与失败回归后复核通过；清单解析到报告的边界探针确认控制字符不再漏出。CLI 窄宽与长参数另经独立探针验证。
- 技能校验脚本通过；本机 Python 缺少 PyYAML，使用 uv 隔离依赖运行，未修改仓库依赖。

下方记录是前轮历史验收，不代替本轮验证。

## PR53 评论 5473241815 修复

- [x] 授信摘要由核心完整注册键驱动，兼容缺省栏位。
- [x] 诊断增加通用纯数据呈现，统计不伪造健康项，原始事实与旧 collect 返回类型兼容。
- [x] CLI 帮助改为结构化行，开关/参数分组，关闭影响复用运行时依赖裁决。
- [x] owner-bound 图标数据、通用 SVG 消费、独立 tone 降级与撤销订阅。
- [x] 宿主开放集合测试与发行目录内容审计归位，新增/移除探针验收。
- [x] 本次修改的新鲜全仓验证及独立审查。远端提交与交付状态以 PR53 回复为准。

本次验收：

- 完整生产构建、全仓 typecheck、全仓 lint 退出 0；修改及新增文件的格式检查、差异空白检查、占位内容扫描通过。
- 全仓覆盖率批次中 22 个包全部通过；App 暴露旧诊断 helper 仍解析已退役 JSON 的 17 条失败。修正 fixture 与等待条件、保留原 20 项行为后，App 完整重跑 289 文件、1695 条通过，未降低覆盖率门槛。最终 23 包合计 10743 条 Vitest 通过，core 既有 12 条跳过。
- 主要包：core 2955、SDK 78、doctor 151、catalog 44、CLI 1061、Host 1061、App 1695。桌面 Vitest 113；Rust 48 通过、1 条既有忽略。工具测试 135、eval 68 通过，ESLint 自定义规则测试通过。
- 有效变异：授信漏 control 杀 2 条；忽略环境关闭杀 1 条；诊断摘要替换常量杀 6 条；图标不订阅撤销杀 2 条；Host 把 owner 猜成能力 id 杀 2 条。全部逐字节还原。MCP 前缀变异因测试启动晚于还原无效，不计入证据；最终在稳定源码上完整重构建。
- 独立审查发现并修正：冒号 owner 的诊断形态误判、旧 collect 的源码兼容、图标降级被误报加载失败、CLI 测试假定所有诊断必有 presentation。发行审计另发现 expert_create 呈现误归属子代理，已归回实际工具生产者团队插件，并验停用子代理不影响该呈现。
- README、SDK README、插件开发技能与设计同步；当轮仅记录评论 6—8，现由顶部后续修复替代。

前次交付的下方验证数字是历史基线，不代替本次修复门禁。

### 历史记账（评论 6—8，已由顶部后续修复替代）

- 当时自包含 UI bundle 重复携带 React/组件库，评审观测 11 份、约 7.3 MB；现改为公开共享运行库协议，不再接受重复框架作为新构建的发行策略。
- 当时坏提示词 frontmatter 或 id 会打断整次装配；现增加目录贡献的 owner 故障边界，不扩大为任意插件代码都可隔离的承诺。
- 当时定时任务使用历史具名导入包装；现直接导出标准 owner，目录与其余模块一致。

## W0：统一基础设施

- [x] 加深 `KernelPluginRegistry`：runtime/capability/control/CLI/lifecycle/diagnostic/scoped-service
- [x] 全部贡献带 owner，冲突 fail closed，activate 原子回滚，`disposePlugin` 全量撤销
- [x] 建 generic installer 与 host/CLI Adapter
- [x] 建 `@topos/builtin-plugins`，成为唯一官方插件聚合 import 点
- [x] 建 `@topos/ui-extension` 与十二个 slot 的 registry、scope、排序、冲突、订阅、dispose
- [x] 建 `PluginPresentationManifest` 与有限 `SummarySpec`
- [x] 动态 `ui/index.js` 改为显式 `activateUi`，保留同 realm 安全事实与故障隔离
- [x] fixture 同时贡献所有面；除 fixture/catalog 外通用宿主零 diff

## W1：automation 参考纵切

- [x] runtime/tool/prompt/capability 由插件 activate 注册
- [x] RPC、dispatch、outcome、store 与错误翻译归插件 control Implementation
- [x] 调度循环、探针、downtime、结局观察归 process lifecycle
- [x] CLI parse/help/execute/format 归插件 CLI contribution
- [x] health/diagnostic 归插件 diagnostic contribution
- [x] Automation 整屏归插件 `nav.item` + `panes.route`，不进入 App LiveState
- [x] 删除 host automation 专项文件、CLI automation 专项文件和 App automation 硬路由
- [x] deletion test 与 restartRequired 时序用例通过

## W2：轻量运行时插件

- [x] context：prompt/interceptor/config/usage/run lifecycle/呈现
- [x] wiki：prompt/tool/slash/config/呈现
- [x] image-understanding：model slot/tool/呈现
- [x] image-generation：model slot/tool/L0 image/可选 L1 renderer

## W3：管理与持久化插件

- [x] artifact：runtime/CLI/RPC/workspace store/row/turnTail
- [x] skill：runtime/CLI/RPC/doctor/tab/plus/mention
- [x] MCP：CLI/RPC/workspace+run lifecycle/tab/动态工具呈现
- [x] app-theme：runtime/RPC/process watcher/settings
- [x] memory：runtime/RPC/model slots/workspace lifecycle/settings

## W4：工作项地基

- [x] work 发布 scoped store/executor/ownership services
- [x] runtime/RPC/workspace+run lifecycle/work row/assignee/tool 呈现归插件
- [x] 既有消费者通过依赖解析取得服务，不再由 host 手工传表

## W5：派生运行与团队

- [x] subagent：runtime/session lifecycle/executor/专家 tab+plus+mention/row/process
- [x] workflow：runtime/CLI/source/executor/process 呈现
- [x] team：runtime/RPC/workspace+session lifecycle/executor/团队 UI/member row+process

## W6：退役旧路径与门禁

- [x] 删除 `CAPABILITY_BLOCKS` 与 CLI 隐式目录
- [x] 删除 host/CLI 逐插件 prompt/tool/flag/config/RPC/diagnostic/lifecycle 接线
- [x] 删除 App 工具、assignee、process、summary、event、route、tab、plus、mention、settings 闭表
- [x] 保留 App 必需恢复入口为宿主固定视图；插件提供其余管理页和设置贡献（裁决见 design.md）
- [x] 静态门禁：core/host/CLI/App 通用层领域零引用
- [x] 每插件真实发行入口与行为回归，以及通用 disable、delete、failure-isolation、L1→L0 降级用例
- [x] 手工变异检验：运行时标志、事件呈现、归属回收、关闭并发、UI 重挂与主题、发行依赖；杀死数量见下方记录
- [x] 全仓 build、typecheck、lint、test:coverage 与真实桌面/CLI 冒烟

## 提交前

- [x] 已同步中心仓；PR51 仍开放且依赖基线未变化，本 PR 基于其分支独立提交
- [x] 全新上下文独立 review，修复全部 must-fix

交付步骤：提交后在稳定 HEAD 上记录 `guard-push-review` 标记，执行完整推送钩子，再创建独立 PR。PR 明确依赖 PR51，后者合并后改 base 为 main；远端交付结果记录在 PR 中。

## 实现期验证记录（持续追加，非全仓通过声明）

- 核心包一次完整回归：257文件，2932通过、12跳过；后续改动仍需最终重跑。
- App通用斜杠菜单/命令执行、摘要更新入口、动态模块摘要URL及工作进度接线：6文件51通过。
- 真实输入框正文后斜杠插入与运行时命令提交：2文件12通过。
- 生命周期失败定位：异步CSS撤销、结果观察者故障与会话监听器异常三项先Red3，再Green；迟到CSS清理纳入真实装载路径。
- React适配器变异：将Fragment generation键改成常量，重挂状态隔离测试失败1条（effect从2降为1）；还原原代码。最初一次变异因命令提前返回而过早还原，结果不计入证据，随后完整等待复测确认杀死。
- 原App技能私有作用域3测试迁到skill插件真实commands贡献：3通过；未仅删除旧断言。

- 14个官方插件的真实发行Node入口独立复制安装、发现、授信、激活与归属卸载：31条通过。
- 14个真实UI bundle经App动态入口加载、CSS资源读取和归属撤销：14条通过；另执行产物图标DOM挂载、上下文面板控制面请求及卸载。
- App旧批次加载被新清单撤销后继续装载的竞态：Red1→Green1；插件导航图标遗漏：Red1→Green1；已打开回放未随呈现撤销刷新：Red1→Green1。
- App插件统计失败提示与会话监听器错误反馈：Red2→Green2；相关资料、历史引用Wire共16条通过。
- skill真实诊断统计变异：移除工具名过滤后2条失败；work blockedRef变异：替换成工作项自身id后4条失败；两项均字节还原。
- context全包173条通过，覆盖率97.51/93.96/98.95（行/分支/函数）；SDK41条通过，95.86/91.30/100。
- memory作用域竞态及异步操作失败：Red5并4条未处理拒绝→Green5；候选与修订的坏数据解析：Red2→Green2。
- CLI真实默认标志与事件呈现变异分别杀3条和2条，均还原；最新105文件1040条通过，覆盖率96.94/91.60/96.53。
- host删除旧专项模块后的新鲜回归：183文件1065条通过，typecheck与lint通过。以上是分包记录，仍须最终统一门禁和独立review。

### 独立审查与最终验收阶段

- 已修复并复核：正式撤权回收 owner 与服务/能力依赖闭包；CLI 安装失败及时释放父资源；关闭中的 scope 保留账目并等待清理结束。后两项独立复验 core 10、CLI 2 条通过；变异分别杀 4、1 条，全部还原。
- 已修复并复核：动态直接贡献遵循能力状态、同 owner 多能力全部有效、UI 停用意图跨迟到安装与重装保留、批准/撤销/移除后能力列表刷新。
- 延期批准覆盖 process/scoped/runtime context 与同批依赖；延期期间变更摘要明确拒绝再次批准，重启后重新审核。真实磁盘与新进程用例验证。
- 新鲜全仓 build/typecheck/lint 通过；核心 265 文件 2954 条通过、12 跳过。覆盖率最终结果见下表。
- 桌面依赖仅导出子路径的包无法用裸入口定位：2 条回归先红；改按 Node 搜索路径定位包根后通过。取消寻址的变异杀 2 条，还原后 2 条通过。
- 真实隔离浏览器已验证 14 个能力卡片、定时任务导航/编辑、资料库、记忆管理、宿主固定设置。浏览器发现的 null 会话错误已修复并复验；独立 React 根通过可选 `./antd` 适配器接收主题快照、订阅和释放，22 个官方挂载根接入。亮色、暗色、液态玻璃均完成界面冒烟，未调用真实模型或修改用户配置。
- App 与插件根共享外观材质映射，真实浅/深色玻璃 token 对照测试 Red2→Green2；忽略方案的变异杀 1 条并还原。旧主题订阅次数断言改为订阅集合清空的行为断言，主题包完整 172 条通过，原覆盖率阈值未降低。
- 插件开发指南已迁移至当前协议、十二个 slot 与自包含 UI 模板；明确动态插件暂不注册顶层 CLI，后台每次执行必须重新检查能力状态。指南验证通过。
- 桌面打包自动遍历 20 个工作区包及 58 条生产依赖边，不再维护另一份插件清单。88 个第三方源包复制 88 份；独立审查比较 275 条实际 Node 解析边，源树与发行树绑定差异为零。菱形依赖、冲突版本、父级遮蔽、子路径导出均有真实 Node 加载回归；删除工作区递归的变异杀 2 条并还原。
- 桌面发行真实后台完成凭据兑换并正常停机（退出码 0）；Node 与 koffi 均为 macOS arm64。sidecar 逻辑大小约 208.6 MiB，另带 Node 约 105.5 MiB；本任务未制作安装器。

### 最终覆盖率与质量门禁

下表汇总完整包级覆盖率命令的最终通过结果。批量回归后，App、主题、技能包在最后修正及变异恢复后分别完整重跑；不把先前失败批次当作成功。所有包保留原有阈值，没有跳过提交或推送钩子。

| 包                         | 通过测试数 |
| -------------------------- | ---------: |
| core                       |       2954 |
| ui-extension               |         45 |
| doctor                     |        142 |
| experts                    |         14 |
| plugin-app-theme           |        172 |
| plugin-artifact            |        360 |
| plugin-automation          |        620 |
| plugin-image-generation    |         47 |
| plugin-image-understanding |         33 |
| plugin-mcp                 |        151 |
| plugin-skill               |        219 |
| plugin-wiki                |        101 |
| plugin-work                |        647 |
| plugin-memory              |        250 |
| plugin-subagent            |        319 |
| plugin-context             |        173 |
| plugin-team                |        364 |
| plugin-workflow            |        115 |
| builtin-plugins            |         36 |
| app                        |       1689 |
| cli                        |       1048 |
| host                       |       1057 |
| desktop（Vitest）          |        113 |

- 共 10669 条 Vitest 测试通过；core 既有 12 条跳过。桌面 Rust 48 条通过、1 条既有忽略（供其他用例调用的 shell stub）。
- 工具测试 127 条通过；eval 68 条通过；全仓占位内容扫描通过。
- `pnpm build`、`pnpm typecheck`、`pnpm lint` 均退出 0；全仓格式检查与差异空白检查通过。
- 独立 reviewer 已复核生命周期、能力开关、真实发行依赖解析、独立 UI 主题上下文和开发指南，没有剩余必须修复项。此结论不替代上述实际验证。
