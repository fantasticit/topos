# Notion 与腾讯会议连接器

## UX 事前设计

S1 目录、S2 Notion 接入、S3 腾讯会议授权；v1，2026-09-07，初稿（未声称用户确认）。在界面实现前生成，源文件 [ux.html](assets/ux.html)。沿用连接器现有组件、主题与卡片结构，不改变消息助理。

![亮色初稿](assets/ux-light.png)
![暗色初稿](assets/ux-dark.png)

目录保留飞书，新增两张真实接入卡片。Notion 保存停用配置后进入已有 MCP 管理页，通过测试并启用触发浏览器官方授权。腾讯会议进入安装、账号授权、检测连接流程，提供官方授权链接、取消、失败重试和完成。已配置可管理；腾讯会议可重新授权。错误显示在所属页面，加载期间避免重复提交。关闭中断未提交操作，迟到结果不得启用连接。提交已经开始时等待提交真实结果。

S1 在宽屏双列/多列、窄窗口单列，卡片不截断操作；S2/S3 复用 AppModal，内容内部滚动，Tab 可遍历按钮，关闭后焦点回到入口。亮暗主题均采用现有 token。验收覆盖未配置、配置停用、已启用、断网、取消、旧授权结果及长文案。

## 接入裁决

- Notion：官方 `https://mcp.notion.com/mcp`，复用已随包的 mcp-remote 0.8.3 与受管 MCP 工厂；凭据目录按提供方与实例隔离。保持 Canva 既有配置兼容。不增加 API token 表单，不假设登录等于启用成功。
- 腾讯会议：官方 `@tencentcloud/tmeet` 1.0.16，MIT。npm 归档 SHA-256 固定为 `1f71a692203f28e9ad632da167445a777d1246419fe83b8bbaeb74332500135a`。从官方 npm 归档中只提取目标系统二进制，不执行 npm 脚本；macOS arm64/x64、Windows x64、Linux arm64/x64，其他架构明确不支持。先校验完整性、探测版本，再原子切换。
- CLI 的 `auth login --no-browser` 返回授权页面，宿主仅提取 `meeting.tencent.com/marketplace/tencentmeeting-cli-auth.html` 的 HTTPS 链接。状态只提取账号与有效期，不转发原始授权输出。每次尝试使用独立配置/数据目录，不改用户 HOME。
- 会议工具使用固定版本的命令与参数白名单，JSON Schema 描述能力，不接受任意 argv、shell、安装/授权/日志导出命令。支持会议创建、查询、修改、取消和受邀成员管理。会议详情、列表、受邀成员查询为只读，其余按现有 MCP 审批处理。登录后通过真实列表查询检测远端连通性，调用前校验身份；写入超时不自动重试。
- 用户级 `topos.mcp` 是唯一配置源。配置快照、启停代际、运行会话、工具审批及审计沿用现有链路；保存前复核原配置和能力启用状态。宿主关闭、停用能力中止授权。移除关闭在途客户端并清理本实例本地目录。
- 腾讯会议 Windows 凭据保存在官方固定注册表项，目录覆盖不隔离注册表。不得通过 auth logout 清理而误删同账号全局 CLI 凭据；仅清理本实例目录，不承诺撤销平台授权或删除官方共享凭据。

## 官方依据

- [Notion 官方接入](https://developers.notion.com/guides/mcp/get-started-with-mcp)
- [腾讯会议官方源码](https://github.com/TencentCloud/tencentmeeting-cli/tree/v1.0.16)：核对 login/status、命令标志、配置与密钥存储；源码检出 `069867f7af86fef4f80cd9e9662bfef3886c92eb`。
- [固定版本归档](https://registry.npmjs.org/@tencentcloud/tmeet/-/tmeet-1.0.16.tgz)：已下载核对哈希，macOS arm64 二进制版本输出 `tmeet version v1.0.16`。

真实账号授权、读写和 Windows 安装包端到端验收需要单独记录，自动化模拟不能代替。

## v4：品牌资产、网易邮箱与 GitHub（2026-09-08，界面实现前）

用户提供的三张图片按实际内容分别用于腾讯会议、网易邮箱与 Notion。目录卡片使用提供方声明的内嵌品牌图，不从外部图像服务器加载；图像保持方形比例并以 `object-fit: cover` 适配现有 42px 标识位。GitHub 使用本地矢量标识。页面信息架构、卡片层级和亮暗主题保持 v3，不进行视觉重设计。

![v4 UX 初稿](assets/ux-v4.png)

S9 为五个随包连接器的目录：飞书、Notion、腾讯会议、网易邮箱、GitHub；窄窗口改单列，长文案不挤压操作。S10 为网易邮箱通用凭据表单，包含邮箱地址和客户端授权码，支持 `163.com`、`126.com`、`yeah.net`，提交前说明需开启 IMAP/SMTP，秘密字段离开输入态后不得回显。S11 为 GitHub 细粒度访问令牌表单，明确仓库范围与操作权限由令牌决定。两个表单都提供取消、字段校验、提交中禁用、连接失败原位提示，以及保存后进入现有“测试并启用”流程。

网易邮箱使用 TLS 的 IMAP/SMTP 官方客户端协议：按邮箱后缀选择 `imap.*:993` 与 `smtp.*:465`，客户端授权码作为密码；提供邮箱文件夹列举、邮件搜索、邮件读取和发送，默认写操作仍需审批，不提供删除或移动邮件。此轮不支持网易企业邮箱的自定义域名。GitHub 使用官方远程 MCP 地址 `https://api.githubcopilot.com/mcp/`，通过 Bearer 令牌接入；不在桌面客户端内嵌 OAuth 应用秘密，也不宣称令牌范围之外的能力。

v4 初稿源文件为 [ux-v4.html](assets/ux-v4.html)，状态为初稿，未声称用户确认。验收覆盖三张提供图片的正确映射、五个提供方可见、亮暗主题、430px 窗口、键盘焦点、秘密字段不回显、无效邮箱后缀、错误授权码、GitHub 401/403 及连接取消。

### v4 实际界面对照

[亮色](assets/implementation-v4-light.png)、[暗色](assets/implementation-v4-dark.png)与
[窄窗口](assets/implementation-v4-narrow.png)来自真实通用连接器页面和五个提供方声明。
[网易邮箱凭据表单](assets/implementation-v4-mail-form.png)与
[GitHub 凭据表单](assets/implementation-v4-github-form.png)使用真实通用凭据组件及提供方元数据；
表单没有提交真实账号凭据，因此不代表远端授权成功。

## v5：补齐 Canva 目录与授权体验（2026-09-08，界面实现前）

Canva 已有独立连接器包和官方 MCP 地址，但提供方声明为不公开列出，导致宿主在目录接口过滤它；用户无法从连接器页进入已有配置流程。本轮保持通用目录和 OAuth 弹窗不变，只补齐提供方元数据与品牌标识，不在 app 中增加 Canva 标识分支。

![v5 Canva UX 初稿](assets/ux-v5.png)

S9 从五个随包连接器补为六个，Canva 与同类受管连接器保持相同卡片层级和“配置连接”入口。S12 复用现有 OAuth 配置弹窗：先保存默认停用的连接，再由管理页“测试并启用”触发浏览器授权；授权取消、失败或工具检测失败均不得启用。Canva 按个人账号授权，可用工具受账号方案、内容权限及服务端开放范围约束。

初稿源文件为 [ux-v5.html](assets/ux-v5.html)，状态为初稿，未声称用户确认。验收覆盖 Canva 目录可见、品牌标识内嵌与失败降级、键盘进入配置、取消不保存、保存空字段配置、既有配置进入管理，以及亮色、暗色和 430px 窗口。

### v5 实际界面对照

[亮色](assets/implementation-v5-light.png)、[暗色](assets/implementation-v5-dark.png)与
[窄窗口](assets/implementation-v5-narrow.png)来自真实宿主目录和 Canva 提供方声明；
[Canva OAuth 配置](assets/implementation-v5-canva-oauth.png)来自真实通用弹窗。
自动化未提交真实 Canva 账号授权，因此不代表服务端已允许当前客户端完成 OAuth。

协议与授权边界以 [Canva MCP 官方文档](https://www.canva.dev/docs/mcp/) 为准：远程地址为
`https://mcp.canva.com/mcp`，每位用户单独授权，DCR 仅作为向后兼容方式保留。

## v2：独立评审后的写入重试裁决（2026-09-07）

官方 v1.0.16 的 RequestProxy 对写请求亦会重试。真实 HTTP 超时负向用例确认 POST/PUT/DELETE 各发送 4 次。为使会议创建不因响应丢失而重复，本版本采用固定官方源码的最小补丁构建：仅将非 GET 的 MaxAttempts 设为 0；不改认证、API、账号与权限协议。组件版本为 `1.0.16-topos.1`，明确是象外补丁构建，不称官方原版制品。

本节替代前文运行时下载 npm 归档的安装裁决。应用随包附带各支持平台的压缩二进制、MIT 许可、构建清单和源码复现脚本 `tools/build-tencent-meeting.mjs`；客户端只校验和解包，不需要网络、npm 或 Go。发行构建由开发者运行 Go 编译，源码必须是固定提交；脚本导出该提交再施加补丁，不混入工作树其他改动。安装前核验归档及目标二进制哈希，缓存再次使用也先验二进制，再执行版本探测。

S1–S3 的 v1 图片与交互仍适用，仅 S3 安装阶段文字改为“首次使用需要准备连接器组件，正在校验并安装…”。腾讯会议修改会议工具不接收邀请人字段，成员变更由独立添加/移除工具负责，避免官方 CLI 要求额外 invitees-type 的无效参数组合。

## v3：连接器插件化（2026-09-08，界面实现前）

用户要求将连接器插件化，并迁移既有飞书。此前的受管 MCP 接入没有提供连接器扩展边界，本节替代 host/app 内按提供方分支的实现裁决。

契约归 @topos/plugin-mcp/connectors：可序列化的目录、授权步骤与状态，加客户端、配置、清理和授权执行体。提供方独立为 @topos/connector-feishu、@topos/connector-notion、@topos/connector-tencent-meeting；既有 Canva 兼容逻辑也迁移到独立提供方。宿主组合根登记随包提供方；授信插件通过 addMcpConnector 注册，清单必须声明 registers.mcpConnectors。未声明、失败加载、重复标识/命令不得覆盖已注册能力；撤销插件收回授权和在途客户端。消息通道的 registers.connectors 不混入此契约。

host 保留用户配置的原子提交、版本/代际、能力启停与客户端生命周期；不保存平台协议或授权文案。app 仅消费通用目录与 connect/status/cancel 接口，按提供方声明的步骤渲染现有授权界面，不维护平台枚举。Notion 继续保存停用配置再检测，飞书保留创建应用与二维码授权，腾讯会议保留浏览器授权。已有配置标识、凭据路径不变；旧专用控制面迁移到通用接口。资产随提供方包发布，桌面按依赖包通用规则复制。

v3 初稿沿用 v1 的卡片与弹窗布局，源文件 ux-plugin.html；本次不是视觉重设计。移除特定提供方分支后，目录空态由已注册提供方决定，流程步骤数量和文字完全来自其声明。亮暗、窄窗口仍按现有 token。飞书四步与腾讯三步的差异由元数据表达。

![插件化界面初稿](assets/ux-plugin.png)

验收：测试提供方仅通过注册，即可出现在目录并完成授权、调用与清理；移除后目录与工具同步消失。三个实际提供方原行为回归；宿主/app通用目录与RPC不得出现它们的特判；提供方不得反向依赖host/app。新平台只新增提供方包、组合根登记与依赖，不修改通用RPC/界面/打包脚本。

随包提供方由组合根调用与外部插件相同的 activate 注册口，发行选择可经 HostOptions.mcpConnectors 注入；外部插件走现有授信、加载与撤销。此轮不新增随包组件的在线安装/卸载商店；连接启停继续使用现有 MCP 管理。

### v3 与主干打包修复的接合

已同步主干 `77986b93` 的依赖图去重装配。本次 `SIDECAR_PACKAGES` 由宿主 workspace
依赖自动生成，因此将包自带的 `topos.runtimeDependencies` 同时用于 workspace 依赖选择；
未声明时沿用完整 dependencies，声明时只取其中列出的依赖。知识库与定时任务包补列
后台入口使用的 `@topos/core`，避免自动遍历把浏览器专用 `@topos/ui` 带进 sidecar。
外部依赖复制算法完全复用主干，不另建一套。

### v3 实际界面对照

[亮色](assets/implementation-plugin-light.png)、[暗色](assets/implementation-plugin-dark.png)、
[窄窗口](assets/implementation-plugin-narrow.png) 来自真实宿主目录与通用页面。
[授权流程预览](assets/implementation-plugin-flow-preview.png) 使用真实通用弹窗及插件元数据，
仅授权状态由验收 fixture 模拟；没有进行真实账号授权。飞书品牌图标随提供方输出。
