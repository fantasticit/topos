# 会话引擎 UX 规格 v3

2026-12-01。功能路线已裁决；本轮只审批P0–P3具体表达，共34条（14项元素/删除表达、20条新增文字）。[approval.md](../../approval.md)按屏给出出现时机；沿用文字与示例不计待批。P4后续阶段，暂不审批。v1已被退回，不作为本轮通过证据。

## Requirement: 必须在真实组件上画增量

### Scenario: 基线与增量比较

- Given 当前工作区源码与脱敏内存数据。
- When 用Vite挂载S00及本轮场景。
- Then 壳必须是AppShell/AppSidebar，会话区必须是ConversationWorkspace，正文是AppTranscript，输入区是AppComposer，模型与权限均使用真实控件。
- And 新元素只在设计夹具装饰层补上，以虚线及编号标注；不能用自画近似壳、复制HTML或改主题去“还原”。
- And 真实组件窄窗或挂点失败必须如实报告，不用近似控件隐藏差异。

## Requirement: 模型优先且保持原菜单（S01）

### Scenario: 打开真实模型菜单

- Given 已有模型列表与选中模型，来源由插件贡献。
- When 点击AppComposer里的真实ComposerModel按钮。
- Then 原搜索、筛选、来源组、选择行与模型设置沿用，仅新增M01行内引擎身份、M02选中按钮引擎图标；N01/N02为待批名称表达。
- And 不新建引擎分组、rail或“梅莉”伪模型行；已有普通模型路径不可被来源品牌劫持。
- And 本机@派发入口删除表达D01待批，文件等既有@引用与历史保留。

## Requirement: 权限四档是已裁决功能，控件只做增量（S02/S10）

### Scenario: 权限菜单与危险档确认

- Given 原有ComposerPermission控件及其安全说明。
- When 打开菜单。
- Then P01只替换具体档名，原只读文字沿用；P02在原菜单增加自动档与N06说明，N03—N06待批。
- And 默认越界询问，原生自动能力不受支持则该档不可执行，不能变为完全放行。
- When 选择完全放行。
- Then 沿用现有二次确认、危险说明与“了解风险，关闭沙箱”动作；首次点击不直接切换，取消仍保持原权限。S10没有独立新增待批文字。

## Requirement: 复用宿主审批与approvalMode（S03）

### Scenario: 真实权限请求成为队头

- Given 冻结命令、工作目录、approvalMode及仅一次允许候选。
- When ConversationWorkspace提供请求上下文，AppComposer显示审批。
- Then 必须使用真实ComposerRequest/ComposerAnswer/ComposerPermissionAnswer；卡片布局、标题、范围解释、标准审批等文字沿用formatter。
- And 只新增R01请求引擎身份，名称复用N01；不另写“授权范围：仅本次操作”。
- And 只有“允许一次”与“取消审批”，不并列重复的拒绝本次；取消不执行并记录取消语义。
- And 不同approvalMode、严格保护与原生候选范围仍由宿主契约决定，不能借少一个按钮扩大权限或假造审批成功。

## Requirement: 实时输出在处理记录既有工具行内（S04）

### Scenario: 两段输出更新同一工具详情

- Given AppTranscript已经渲染callId对应的ProcessCard和ProcessShell。
- When 命令未结束，第二段真实输出到达。
- Then 只更新该工具详情的原始输出，保留现有标题、状态、原文说明、停止与折叠；O01具体更新方式待批，没有新增文案。
- And 不额外造任务列表、执行命令块、命令输出标题或正在接收输出状态条，不模拟打字；“跟随最新输出”只列未要求建议G01，不实现。
- And 上一轮已结束的处理记录保持原有折叠，不受本轮增量或状态影响。

### Scenario: 设计夹具验证与真实能力验证分开

- Given 夹具用显式信号追加第二段模拟输出。
- When 截图脚本等待同一ProcessShell出现第二段。
- Then 只能证明本设计使用真实工具详情，不证明CLI输出通道已接通；实际增量协议仍须design.md V06实测。

## Requirement: 额度只补来源数据与锚定详情（S05，S01复用组头）

### Scenario: 切换菜单、底部与详情

- Given 有当前来源的有效周快照。
- When 模型菜单打开。
- Then Q01在真实来源组头显示N07与条形，底部摘要隐藏。
- When 菜单关闭并点击Q02摘要。
- Then 同源详情显示N08—N10，触发器不重复百分比；关闭后恢复摘要。
- And N11/N12/N13分别替代未知、过期和非订阅信息；无有效窗口不能显示0%，本轮token用量不作为订阅百分比。
- And 所有N07—N13新增文字待批，基础Popover/Progress/Button沿用。

## Requirement: 失败态用已有组件表达真实原因（S06—S09）

### Scenario Outline: 原因与恢复一致

- Given <原因> 阻断当前选择。
- When 显示既有Alert/Button。
- Then 新增提示与恢复动作按 <文字>，保留草稿、只禁用发送。
- And 重检不自动安装、升级或登录；换模型打开真实ComposerModel；程序授权动作进入既有授权流程。

| 原因                   | 文字（待批）             |
| ---------------------- | ------------------------ |
| 程序未安装             | N14；N15重检、N16换模型  |
| 版本过低或必要能力不足 | N17，恢复按钮复用N15/N16 |
| 程序摘要授权失效       | N18/N19，换模型复用N16   |
| CLI登录失效            | N20，恢复按钮复用N15/N16 |

## Requirement: 会话头替换单独审批（S13）

### Scenario: 默认保留现状

- Given S00—S10任一主屏。
- When 用户查看会话头、任务标题与梅莉的转录头像身份。
- Then 按真实组件现有数据渲染，不默认改成Codex或引擎标志。

### Scenario: 用户审阅独立替换候选

- Given S13-H01独立候选。
- When 提供真实PluginSessionIdentity并截图。
- Then 展示真实WorkspaceHeader/SessionIdentityHeader的结果，标清独立待批；不将其套到其余屏。
- And 当前identity导致composer隐藏上下文控件的真实联动必须可见，不能在夹具里伪造“既替换头又保留全部控件”的行为；后续如需改联动必须另出设计审批。

## Requirement: 运动、窄窗和键盘沿用真实组件

### Scenario: 亮暗、430px与减少动态效果

- Given 真实AppShell和现有token。
- When 改变主题、窗口与媒体偏好。
- Then 使用真实compact/collapsed分支和原组件motion/焦点；新增标记不改变现有布局规则，不另造减少动态效果控件。
- And 模型搜索、Esc还焦点、权限确认、处理记录与工具详情开合均操作真实组件；若新增动画须另补三帧与减少动态版本，本轮未授权新增。

## Requirement: P4 后续阶段，暂不审批

### Scenario: 用户只审本轮P0–P3

- Given S11交接、交还普通模型、S12斜杠命令与附件接线。
- When 汇总审批或默认render。
- Then 不计待批、不生成新P4控件；可选--include-p4只显示真实基线和“后续阶段，暂不审批”的设计标注。
- And v1的“梅莉”模型行、重叠交接卡、旧模型触发器与新选择相矛盾的状态全部撤回，不能作为P4实现依据。

图稿与源码对应见 [assets/index.md](../../assets/index.md)、[design.md §7](../../design.md#7-v3-真实组件初稿与本轮审批)。所有图仍是设计夹具，不是原生桌面验收。

## Requirement: 截图必须是稳定终态

### Scenario: 标准与减少动态的浮层截图

- Given 模型菜单、权限菜单或额度详情刚挂载。
- When 生成设计PNG。
- Then 等待有限动画结束、所有可见浮层合成opacity至少0.99、位置尺寸连续三个渲染帧不变，再测量截图。
- And 不能仅以visible为依据，不禁用动画来代替终态，也不使用固定sleep。

### Scenario: 权限四档与窄窗边界

- Given 430px窄窗且权限菜单打开，或危险档等待二次确认。
- When 读取菜单及四行的真实几何。
- Then 菜单和内容不越过视口，四行左/右边相齐、不重叠，虚线在内部，自动说明属于自动行；只读沿用文字也有同组比较框。
- And 旧clipped检查保持，新增内容横向裁切检查；任何失败计issues。

### Scenario: 额度展开与收起都可见

- Given 有有效周额度快照。
- When 截S05展开与S05收起两屏。
- Then 展开必须可见来源、百分比、额度条和窗口信息；收起必须可见底部剩余，同一时刻不重复数字。
- And 不允许只凭详情节点已经挂载就说内容已呈现。
