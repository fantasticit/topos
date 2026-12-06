# @topos/plugin-calendar — 日历

为用户与 agent 提供一份全局的个人日历：管理带计划日期、优先级、截止时间与提醒的事项，并可从 Windows 经典版 Outlook 的默认日历同步会议。agent 通过三件工具读取与维护事项，用于每日或月度回顾与后续规划；用户在「日历」页面管理事项，到点的提醒以应用内提醒卡呈现。

## 能力

- **工具**（3 件）：
  - `calendar_list` — 读取个人日历；可按计划日期（`from` / `to`）、状态（`open` / `done`）、`workspaceId` 以及实际完成时间（`completedMonth`，或 `completedFrom` / `completedTo`，左闭右开）筛选，可传 IANA `timeZone`；返回的时刻均为带时区的 ISO 日期时间文本
  - `calendar_save` — 创建或更新事项；创建需要 `title` 与 `date`，更新需先读取 `id` / `revision`，未提供的字段保留；优先级 `high` / `normal` / `low`，缺省 `normal`；截止与提醒时间只接受带时区的 ISO 日期时间，不接受数字时间戳
  - `calendar_remove` — 删除事项，需要 `id` 与 `revision`
- **控制方法（control）**，共 9 个：
  - 事项：`calendar.list`、`calendar.save`、`calendar.remove`、`calendar.reminders`（列出到点且未读的提醒）、`calendar.receipt`（记录提醒 `acknowledged` 或 `notified`）
  - 同步：`calendar.sync.status`、`calendar.sync.connect`、`calendar.sync.disconnect`、`calendar.sync.now`；参数 `provider` 目前只接受 `outlook`
  - 插件停用时，所有 control 返回 `CALENDAR_DISABLED`；工具返回停用提示。
- **界面（surface）**：
  - `personal-calendar` — slot `route`，整页「日历」
  - `calendar-reminders` — slot `app-feedback`，内联「事项提醒」
- **后台服务**：`calendar-sync`。已连接时每 5 分钟同步一次（每 5 秒检查是否到期）；单次同步超时 180 秒；同步窗口为过去 90 天至未来 365 天。
- **数据落点**：用户级数据目录 `calendar`，事项存于 `items.json`，Outlook 连接状态存于 `outlook-local-sync.json`。
- **迁移**：旧停用偏好 `capabilities/disabled.json` 的 `/ids` 中若含 `calendar`，替换为 `personal-calendar` 并去重，其他插件的偏好保持不变。

## 启用与依赖

- 能力键 `personal-calendar`，`defaultEnabled: true`。
- 发行：仅出现在 `desktop` profile，`removable: true`、`trusted: true`，无 `nativeCapabilities`。
- `requires`、`dependencies`：无。
- `modelSlots`：无。
- Outlook 同步只在 Windows 上可用：通过宿主进程运行器执行固定的 `powershell.exe` 脚本，经 COM 读取经典版 Outlook 的默认日历。前提是已安装经典版 Outlook 并配置账号；读取失败时给出提示，不影响本地事项。

## 限制与注意事项

- 从 Outlook 同步来的会议为只读：在本插件中修改或删除会被拒绝，须在来源日历中操作。
- 连接后若 Outlook 默认日历更换了账号，同步会报错，需断开后重新连接。
- 提醒只在应用运行时送达；应用退出后再次启动时补提醒。
- 同步窗口之外的会议不会导入。
- 事项与连接状态分别写入，连接状态写入失败不会回滚已写入的事项；此时同步报告失败，同步时间保持旧值（`openspec/changes/topos-calendar-outlook-classic/tasks.md`「已知口子」）。
- 会议正文只提取 RTF 中封装的 HTML，不做原生 RTF 排版转换；旧记录需重新同步才能恢复格式（`openspec/changes/topos-calendar-rich-body/tasks.md`「已知口子」）。

## 开发

- 构建：`pnpm -F @topos/plugin-calendar build`
- 测试：`pnpm -F @topos/plugin-calendar test`
- 相关设计裁决：
  - `openspec/changes/topos-calendar-planner/`
  - `openspec/changes/topos-calendar-outlook-classic/`
  - `openspec/changes/topos-calendar-rich-body/`
  - `openspec/changes/topos-calendar-reminder-recovery/`
  - `openspec/changes/topos-calendar-notification-preference/`
  - `openspec/changes/topos-calendar-peer-credentials/`
  - `openspec/changes/topos-calendar-style-alignment/`
  - `openspec/changes/topos-calendar-title-contrast/`
