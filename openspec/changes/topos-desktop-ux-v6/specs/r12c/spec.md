# R12c 连接契约与验收

2026-11-27，按用户续做裁决覆盖原「连接接口待冻结」结论。平台与具体插件双向边界不变。

## 公开契约

- `toposPlugin.connection`：`kind: oauth | apiKey | endpoint | none`；可选 fields、docsUrl、description。field 为 key/label/secret/placeholder/required；缺省 connection 为 none，界面不显示连接区。label/description 随各插件清单交付，平台没有插件文案表。
- 非 none 声明通过 defineConnection 注册通用连接贡献，包含 status/connect/disconnect 实现，不列入插件 controls；解析器拒绝 controls 占用通用连接保留方法名。字段最多 20 个、键不可重复且拒绝危险对象键；文档 URL 只接受无内嵌凭据的 HTTPS。
- `connection.status` 仅投影闭集 state、account.name/detail、reason；拒绝多余字段，避免意外回传凭据。
- 宿主固定 RPC 为 `plugin.connection.status/connect/disconnect/cancel`。connect 参数为 pluginId/fields，仅转发声明字段；必填和长度在调用插件前校验。返回 status；OAuth 可额外返回 authorizationUrl/attemptId。cancel 是宿主授权尝试的取消，不等于插件账号断开。
- OAuth 开始时宿主产生随机 state、分配 127.0.0.1 随机回调端口；插件初次 connect 收到 state/redirectUri，返回 authorizationUrl。仅接受 HTTPS、相同 state/redirect_uri 且无重复参数的 URL。平台经系统浏览器打开并轮询状态。
- 回调只接受 GET `/callback`、单个正确 state 与单个 code；恒时校验，同一次授权最多交换一次。宿主调用插件 connect 交换 code；code/state 不持久化、不写日志。取消、超时、宿主关闭均关闭回调；取消按 attemptId 匹配，旧尝试不能取消新尝试。
- 本轮未发现 R13c 凭证端口，因此 secret 走用户允许的插件自有保存链。界面只保留输入期间内存，提交/取消清空，不用 localStorage/sessionStorage；后端经插件原有的 peers 配置、验证和私有凭据存储完成。

## 场景与交互

沿用 `assets/r12c/draft-{light,dark}.png` 的详情层级与页头结构，续做前文字设计记录见 design.md「R12c 连接契约续做边界」。新增授权表单没有新增事前图片，不把本机测试或旧结构稿冒充新对话框的真机/事前图验收。

- 34/36：说明下显示连接状态与账号，按状态选择连接/配置/断开；按 fields 生成表单，secret 为密码输入。运行未启用时仍提供既有启用路径；依赖配置可管理消息路由等其他设置。未声明 connection 的插件不显示连接区。
- 31/93：已安装行显示真实连接状态徽标；连接/断开后经页面内通知刷新，与运行启用状态分开。
- 37–42：保留前轮统一页头、搜索展开/关闭、作用域与导入行为。
- 48：保留前轮按钮 token 与空态修复。全高嵌入宿主仍交 R12a，不在本轮改共享外壳。
- unavailable 必须有原因和下一步。现有扫码/CLI 授权尚未适配通用 callback 时明确指向依赖配置，不伪造浏览器授权成功或账号。

## 验收限制

行为用例覆盖声明解析、未声明、三个连接状态、字段过滤、密钥提交、账号/断开、浏览器打开/取消、回调 state/单次使用与关闭。真实第三方授权、真机亮暗/窄窗/键盘仍未实测。

用户最新裁决以通用贡献通道覆盖早先 controls 方案：激活校验声明和实现形状，宿主按同插件活动代取实现，复用在途账本并拒绝撤销后的迟到结果。缺少实现不可用，禁止误取其他插件贡献。5 个相关验收文件 50 条通过，守卫和台账未修改。
