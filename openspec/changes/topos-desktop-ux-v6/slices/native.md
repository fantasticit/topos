# 原生桥汇聚回执 N

## 开工清单（先记录，后实施）

已逐份读取 S1–S9 回执（含 S1 的接口、设计和资源附录）。边界沿用 design.md「支持范围」，本会话已登记确认。设计依据为场景 142、171 亮暗图和原型字段；独立窗复用 S2 列表与 S7 隐私模型，不引入样本数据。

| 来源              | 原生待续内容                                                 | 处置计划                                                                   |
| ----------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------- |
| S2 C20／142       | 独立置顶窗口、显示器／位置、不抢焦点、关闭与重连、返回任务   | 新建 Tauri 窗口及最小装配，复用宿主状态投影                                |
| S2 C21            | 任务保存和导入选择取消                                       | 通用 JSON 文件桥接入现有入口                                               |
| S3                | 模型配置保存／导入                                           | 同一文件桥；保留既有校验／预览                                             |
| S4／S5            | 本机目录选择                                                 | 已复用 pick_path／FolderPickerProvider；保留并复验相关用例，真机待验       |
| S7 C17／171       | 全内容窗遮罩、首帧遮挡和输入恢复                             | 独立窗接相同宿主隐私握手；同步代际，恢复输入吞并                           |
| S7／134、S8       | 原生重启和统一忙碌屏障                                       | 先核对生产屏障契约；缺少完整参与者时拒绝，不直接 restart                   |
| S7／134           | 原生防误触有效值                                             | 仅可靠支持平台开放；缺原生安装能力继续不可用                               |
| S8／28、151       | 目录／备份选择及打开目录                                     | 选择已接目录桥；补打开目录适配                                             |
| S9／161、164、166 | 诊断／用量保存和打开日志目录                                 | SHA-256 核对后走本机保存；打开真实日志父目录                               |
| S9／162           | 制品令牌、可信验证与安装器                                   | 需要宿主与原生间绑定连接的令牌协议；不提供绕过授权的任意路径 RPC           |
| S9／165           | 可靠异常观测、随包许可、版本                                 | 现有版本 API 保留；异常原因不能从普通断连推断，缺发行资源不伪造            |
| S7／76            | 100 MiB 视频分块读写                                         | 协议消息上限 32 MiB；需媒体 owner 定义分块／资源契约，当前 16 MiB 限制保留 |
| S1–S9             | 亮暗、窄窗、焦点、macOS 材质、Windows 实色、卷故障等真机验证 | 本沙箱无 cargo／图形环境；交指挥完成，自动化结果不替代真机                 |

本轮不提交、不推送、不改依赖或锁文件。设置注册与跨切片业务接线归并行任务，仅改原生调用所需适配。

## 实施结果

### 已接入的原生路径（场景不等同于真机验收）

- **142／C20**：`task-status` 独立 Tauri 窗口，默认关闭，受既有浮窗偏好控制。置顶、屏幕顶部／右下角、真实显示器列表；所选显示器缺席回退到主窗口所在屏幕。macOS 用 `orderFrontRegardless`，Windows 用 `SW_SHOWNOACTIVATE`，避免 Tauri `show()` 的激活行为；两平台窗口均实色。原生句柄在主线程回调中现取，不跨窗口关闭事件缓存。窗口位置以系统工作区域和缩放计算。关闭只销毁浮窗，设置重试或修改后重开；退出门闩关闭时拒绝新开窗口。
- 独立入口 `TaskStatusWindow` 只连接宿主与装配只读状态列表，复用 S2 `task-status.snapshot`、通知状态判据和 S7 隐私 hook。首次连接不显示历史完成提醒；断线通过既有连接监督重新换票。点击按原 workspaceId／sessionId 向主窗口定位。原生管理请求按序串行，迟到开启不能越过后来的关闭请求；桌面端不再同时显示应用内副本。没有复制完整工作台、编辑器或审批逻辑。
- **171／C17**：主窗与浮窗共用宿主隐私代际和广播，任一窗口的有意输入通过既有 RPC 恢复。独立窗握手前／断连时隐藏任务，遮罩期间底层不可交互。补齐共享 hook 的失败关闭：已经恢复后若读取隐私失败，也重新遮挡并按遮挡状态吞并输入；成功回读才恢复。自动化仅证明 DOM／RPC 行为，未证明 OS 合成器首帧或所有设备上的输入序列。
- **S2 导出／导入、S3 配置导出／导入**：真实系统 JSON 文件选择与文本保存。取消不回填、不退回第二个选择器；选择期间目标工作区变化或组件卸载后不交付迟到文件。模型导入仍先读取预览、再由既有确认逻辑写入。任务导入原有目标校验和隐藏发布逻辑保持。
- **S9 161／164**：用量／诊断在原有 SHA-256 核对后走原生保存。取消不显示成功，不触发浏览器下载；保留原预览。浏览器保留下载降级。保存通过用户刚选择的目标排他创建，不覆盖同名文件；上限 32 MiB，Unix 权限 0600，写入及 sync 失败清理本次文件。JSON 读取仅接受普通文件、UTF-8，读取最多 32 MiB + 1 字节后判超限。
- **S9 166**：从真实日志位置打开父目录，Rust 只接受绝对路径、规范化后确认是目录，再交系统文件管理器；没有传入 shell 命令。保留复制路径和错误提示。
- **S5 113、S8 28／151／153**：目录与备份选择原已通过 `FolderPickerProvider → pick_path` 接线，取消不改草稿；本轮不重复造选择器。S8 的查看位置已由 `storage.directory.reveal` 通过宿主已有平台适配执行，本轮保持该入口。
- 新窗口不再进入主窗专属退出／托盘／位置救援事件处理。外观主题设置同步至全部应用窗口；浮窗启动底色使用已有集中主题判据，Windows 不申请材质。未改设置注册和跨切片业务装配。

### 公共接口

无新增宿主 RPC、插件契约或依赖；新增壳 invoke，并同步 Rust／TS 白名单：

| 命令                      | 参数／返回                               | 真实调用者                      |
| ------------------------- | ---------------------------------------- | ------------------------------- |
| `read_json_file`          | 无参数；`null` 或 `{name,text}`          | `JsonFileInput` → S2、S3        |
| `save_text_file`          | `{name,text}`；保存 `true`／取消 `false` | S2 任务、S3 配置、S9 用量与诊断 |
| `open_directory`          | `{path,parent:boolean}`；成功无值        | S9 日志位置                     |
| `configure_status_window` | `{enabled,position,display:string        | null}`；等待原生显示交接        | S2 浮窗偏好适配 |
| `status_window_displays`  | 无参数；真实 `{id,name}[]`               | S2 显示器选择                   |
| `open_task_window`        | `{workspaceId,sessionId}`                | 独立窗任务按钮 → 主窗口定位     |

`JsonFileInput` 新增可选 `scopeKey`，目标改变即撤销旧选择结果。`saveTextFile` 返回 `saved/cancelled/downloaded`；诊断的既有 `Promise<void>` 端口在取消时以 `AbortError` 拒绝，界面不把取消当故障或发布。原生读取／写入失败明确报错，桌面旧壳缺命令时不伪造成功。

## 未完成与阻塞（需要指挥继续，不是仅补附件）

1. **S7／134、S8 实际重启未实现。** 当前生产树中 `registerRestartParticipant` 仅有定义／导出，没有生产调用；`prepareRestart` 没有可由 Rust 消费的准备令牌 RPC。缺全窗口草稿／在途输入与后台操作的生产准备屏障，不能用一次 readiness 查询后直接 `AppHandle::restart`、杀宿主或空参与者绕过。需要并行接线 owner 提供完整聚合及绑定当前连接、可撤销且有有效期的重启准备交接，再接原生停止后台／重开窗口。当前保留不可用，不会忙时重启。
2. **S7／134 主窗口防误触未实现。** Tauri macOS 有构造期 `accept_first_mouse`，但现有主窗口是在 setup 前按配置创建，尚无从 S7 requested 到建窗有效值的生产握手；Windows 没有已安装的等效适配器。当前设置继续显示不可用，不声称支持。浮窗的 macOS `accept_first_mouse(false)` 仅是该新窗的固定安全行为，不冒充主窗偏好已完成。
3. **100 MiB 视频**：需要媒体 owner 先冻结分块上传和资源流式读取契约；非通用文件选择可解决，当前 16 MiB UI 上限保留，没有放宽 32 MiB 协议上限。
4. **S9 162／165**：制品令牌解析与宿主连接授权、可信验证／安装器、可靠异常退出观测和完整随包许可目录仍缺。通用文件桥不能冒充这些授权与发行能力；不执行安装、不伪造异常原因。应用版本既有真实 API 保留。
5. **原生编译和真机未验**：本轮遵守无 cargo 的环境限制，没有运行 Rust 编译、cargo check 或桌面端完整用例。已用现有 rustfmt 解析／格式化新增 Rust 文件，但这不是类型检查。没有产品运行截图；设计图、静态 detector、jsdom 不能替代真机。

需在沙箱外编译的 Rust 文件：

- `packages/topos-desktop/src-tauri/src/lib.rs`
- `packages/topos-desktop/src-tauri/src/file-dialogs.rs`（新增）
- `packages/topos-desktop/src-tauri/src/status-window.rs`（新增）

另有 `capabilities/default.json` 增加 `task-status` 窗口；复验应用／窗口控制能力与多窗口生命周期。指挥运行 `cargo check` 后如有编译错误，按错误续修；本机链接若遇已知 SDK 问题，使用仓库说明中的 `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk`，不固化到脚本。

## 验证证据

- 取消发布、隐私回读失败、选择器迟到回填、窗口管理乱序各先观察到 1 条行为用例失败，再修正。没有通过文案／颜色断言证明行为。
- 隐私变异：临时移除 hook 的 `error ||` 遮挡条件，独立窗用例 **1 条失败**；finally 逐字节恢复。还原前后 SHA-256 均为 `6a7e535e7efe3de24d6bd3d1d09a5b74da41f47102de30cd6d9b92df8c187408`。机器日志 `/tmp/native-privacy-mutation.log`。
- 核心用例映射仅向 `control/rules/core-modules.json` 追加，不放宽任何守卫或基线。最终命令和结果在下方补录。

### 真机验收步骤

1. macOS 与 Windows 从设置启用浮窗：确认初次显示、任务更新和位置／显示器改变均不抢当前应用焦点；Windows 首帧及亮暗切换实色、系统装饰一致。跨 DPI、显示器拔插、窄工作区域、窗口手动调整后重新定位需实测。
2. 关闭浮窗不退出主应用／宿主；重试重新打开；禁用后不得被迟到请求重新开启。后台隐藏主窗后，点击原任务恢复正确工作区与任务，任何遮罩恢复点击不得穿透。
3. 两窗同时打开，手动与闲置遮罩覆盖所有任务内容；新开／重连窗口首帧不泄漏；任一窗非修饰键或点击恢复全部窗口。确认按下／释放／点击序列吞并、IME、失败重试和重新连入。
4. 任务、模型、诊断和用量：取消、换名、同名拒绝、拒写、磁盘不足、路径含空格／中文、UTF-8 文件、超限输入；保存字节与原预览一致。S8／S5 目录取消及离线卷路径也需从真实产品入口复验。打开日志目录不能执行文件或命令。

### 最终受影响验证

以下均退出 0，没有运行全仓测试或 cargo：

```sh
pnpm --filter @topos/app exec vitest run test/app/composition/task-status-window.test.tsx test/platform/desktop/json-file-input.test.tsx test/platform/desktop/status-window.test.ts test/features/diagnostics/data/system-port.test.ts test/features/models/ui/model-exchange-dialog.test.tsx test/features/preferences/ui/preference-runtime.test.tsx test/features/conversation/model/task-island-state.test.ts
# 7 文件、12 条通过；变异还原后的新鲜运行。
pnpm --filter topos-desktop exec vitest run test/shell.test.ts
# 1 文件、5 条通过；不等同于 Rust 测试。
pnpm --filter @topos/app typecheck
pnpm --filter @topos/app lint
pnpm --filter topos-desktop typecheck
pnpm --filter topos-desktop lint
# 四项均退出 0。
git diff --check
# 无空白错误。
```

Impeccable detector 针对浮窗、原生入口、JSON 选择与日志位置适配执行一次，输出 `[]`；只代表静态检查。新 Rust 文件 rustfmt 成功，未编译。Sumi 最终结果见补录。

Sumi 补录：`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 退出 0，`PASS check#r20261127013940979-4fee80 tier=delta`。5 项均为 control 变更信息，无失败；除本片追加核心用例映射外，其余清单信息来自已汇聚切片。此补录落盘后再跑同命令，仅确认文档落盘未破坏检查，不继续追加循环回执。未提交／推送，未修改 lockfile 或新增依赖。
