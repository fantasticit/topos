# @topos/plugin-browser-automation — 浏览器自动化

让 agent 在本机一个独立的 Chromium 系浏览器（Chrome、Chromium、Edge、Brave）窗口中打开网页、读取内容并完成点击、输入等操作。浏览器使用本插件专用的资料目录，用户在其中登录过的网站会保持登录。站点按「协议 + 主机 + 端口」逐个审批；需要用户本人完成的步骤（登录、验证码、两步验证）通过接管卡交还给用户。

## 能力

- **工具**：`browser_automation` — 操作浏览器。动作共 11 种：`open`、`navigate`、`tabs`、`close`、`snapshot`、`act`、`read`、`screenshot`、`wait`、`upload`、`handoff`；`screenshot` 截当前视口为 JPEG（内嵌框架一律遮住），以模型可见的图像附件随下一次模型请求发出，单张超过平台图像上限（5 MiB）时报 `BROWSER_SCREENSHOT_TOO_LARGE`，主模型不收图时报 `BROWSER_IMAGE_UNSUPPORTED` 且不截图；`act` 的操作类型为 `click`、`type`、`press`、`select`、`hover`、`scroll`。该工具声明了 `sessionAccess: true`，对认领会话的插件代会话执行方开放。
- **控制方法（control）**，共 9 个：
  - `browser-automation.readiness` — 就绪自报（清单 `declares.readiness.status`），「插件」页列插件时由平台调用；只做定位，不为此启动浏览器
  - `browser-automation.settings.read` / `.save` / `.redetect` / `.open` / `.clear` — 读取浏览器状态、保存浏览器路径、重新检测（会启动一次无界面浏览器确认可用）、把浏览器窗口带到前台、清除浏览数据
  - `browser-automation.handoff.reveal` — 把接管中的标签页带到前台
  - `browser-automation.sites.list` / `browser-automation.sites.revoke` — 列出与撤销由本插件工具审批卡产生的站点授权（工作区范围或任务范围）
- **工具审批规则访问**：`toolApprovalAccess: true`，用于上面两个站点授权方法。
- **界面（surface）**：
  - `browser-automation-settings` — slot `settings`，整页，位于「数据与安全」分组（`settingsGroup: data-security`，`settingsOrder: 120`）
  - `browser-automation-handoff` — slot `input-request`，内联接管卡，提供「完成」与「取消」两个作答
- **生命周期**：`browser-automation-scope`。用户作用域失效（切换用户、停用插件、宿主退出）时关闭该用户的浏览器；会话作用域失效或关闭时收回该会话的标签页，并清除它的站点登记、敏感提交预判与接管状态。
- **数据落点**：用户级数据目录 `browser-automation`，存放设置文档 `settings.json` 与浏览器资料目录 `profile`。

### 运行时约束

- 只允许打开 `http` / `https` 地址；云元数据地址与链路本地地址（`169.254.0.0/16`、`fe80::/10`）一律拒绝；判断只看地址字面，不做域名解析。本机与内网地址与公网一样走站点审批。
- 页面跳转到本次调用未获准的站点时，不返回其内容（`BROWSER_ORIGIN_UNAPPROVED`），需对该标签页再次调用以申请新站点。
- 不能填写密码、一次性验证码与银行卡字段（`BROWSER_FIELD_SENSITIVE`）；提交含密码或银行卡字段的表单每次都需要用户确认。
- `upload` 一次只把工作区内的一个文件放入文件输入框，工作区以外的文件不能上传，每次上传都需用户确认；这一限制与沙箱档位无关。
- 只读沙箱下，交互类动作由插件自行拒绝。

## 启用与依赖

- 能力键 `browser-automation`，`defaultEnabled: true`。本机没有可用浏览器时启用本身不报错、不弹窗、不启动任何进程：「插件」页经就绪自报显示「尚未检测到可用的浏览器」，工具调用返回 `BROWSER_UNAVAILABLE`，其余能力不受影响。
- 发行：仅出现在 `desktop` profile，`removable: true`、`trusted: true`，无 `nativeCapabilities`。
- `requires`、`dependencies`：无。
- `modelSlots`：无。
- 运行前提：本机须有可执行的 Chromium 系浏览器。自动查找顺序为设置中填写的路径、标准安装位置（macOS 的 `/Applications` 与 `~/Applications` 下的 Google Chrome / Chromium / Microsoft Edge / Brave Browser；Windows 的 `Program Files`、`Program Files (x86)` 与 `%LOCALAPPDATA%` 下的 Chrome / Edge / Brave；其他平台的 `/usr/bin/google-chrome` 与 `/usr/bin/chromium`）、`PATH`，同一处按 Chrome → Chromium → Edge → Brave 的顺序。填写了路径但不可用时直接报告该路径不可用，不改用其他浏览器。其余 Chromium 系浏览器需要时在设置中填写路径。

## 配置

配置在「设置 → 数据与安全 → 浏览器自动化」页面，存于本插件用户级数据目录的 `settings.json`：

- `executable` — 浏览器可执行文件的完整绝对路径（最长 4096 字符）；空串表示恢复自动查找。
- `revision` — 版本号，保存时须与当前值一致，否则拒绝。

同一页面提供「清除浏览数据」，会关闭浏览器并清空资料目录（目录本身保留）。

## 限制与注意事项

以下摘自 `openspec/changes/topos-browser-automation/tasks.md`「已知口子」：

- 提示词注入：已授权站点内的恶意页面内容可以诱导模型在站内操作；现有防护只有敏感表单逐次审批与「页面内容不可信」提示两层，不构成边界。
- 敏感表单判定是启发式，存在漏判（如跨域内嵌框架中的支付字段、封闭影子树中的字段）与误判。
- 上传只认可见的文件输入框本身；隐藏的文件输入框与点击后才弹出系统选择器的自定义按钮无法上传；`multiple` 输入框也只设一个文件。
- 接管卡中的「已完成」只是用户的陈述，取回的快照可能仍停在登录页。
- 「打开浏览器」带到前台只在 macOS 上做过探针验证，Windows 未验证；清除资料目录在 Windows 上未验证。

## 开发

- 构建：`pnpm -F @topos/plugin-browser-automation build`（含 TypeScript 编译、设置页与接管卡两个 Vite 构建）
- 测试：`pnpm -F @topos/plugin-browser-automation test`
- 相关设计裁决：`openspec/changes/topos-browser-automation/`
