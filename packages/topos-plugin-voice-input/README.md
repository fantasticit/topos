# @topos/plugin-voice-input — 语音输入

在桌面端任务输入框旁提供语音输入：录音（或载入音频）后，通过用户绑定的语音转写模型转写为文本，用户审阅后填入或直接提交到任务输入框。设置页提供启用开关、识别语言、词汇与转写历史管理。未绑定可用的转写模型时不可录音，键盘输入不受影响。

## 能力

- **控制方法（control）**，共 8 个（`src/control.ts`，数据按用户存放在 `voice-input` 数据目录）：
  - `voice-input.settings.read` — 读取设置，并返回 `availability`（`ready` / `not-connected`）
  - `voice-input.settings.save` — 以 `expectedRevision` 与 `patch` 保存设置；`patch` 只允许 `enabled`、`language`、`shortcut`
  - `voice-input.readiness` — 返回 `ready` / `transcriptionReady`；未就绪时附带 `needsConfig` 提示
  - `voice-input.transcription.start` — 以 `id`、`audioBase64`、`mediaType`、`language` 发起一次转写，返回最终状态与文本
  - `voice-input.transcription.read` — 按 `id` 读取转写记录
  - `voice-input.transcription.cancel` — 按 `id` 取消进行中的转写
  - `voice-input.library.read` — 读取词汇与转写历史
  - `voice-input.library.update` — 以 `expectedRevision` 与 `operation`（`add-term`、`delete-term`、`clear-history`、`set-history`）修改词汇与历史
- **就绪状态（`readiness`）**：清单声明 `status: "voice-input.readiness"`。就绪的判据是宿主提供了模型调用能力且模型槽 `topos.voice-input` 已绑定。
- **界面（surface）**：
  - `voice-input-settings`「语音输入」，slot `settings`，`layout: page`，`settingsPlacement: pane`，归入 `preferences` 分组（`settingsOrder: 110`）。
  - `voice-transcription`「语音输入」，slot `composer-addon`，清单声明 `layout: inline`、`composerPlacement: action`。界面通过宿主的 `composer.captureInput`、`composer.applyInput`、`composer.submitInput`、`composer.presentInput` 与输入框交互。
- **存储**：用户级，数据目录 `voice-input`（`settings.json`、`library.json`、`jobs/<id>.json`）。

## 启用与依赖

- 能力键 `voice-input`；`activation` 未声明，按清单契约取缺省值 `next-run`；`defaultEnabled: true`。
- 发行：仅出现在 `desktop` profile，`removable: true`，不申请本机原生能力（`nativeCapabilities` 为空）。不在 `cli` profile 中。
- 不声明 `requires` 与 `dependencies`。
- `modelSlots`：`topos.voice-input`「语音转写模型」，要求模型满足 `inputModalities: ["audio"]`、`outputModalities: ["text"]`、`purpose: "transcription"`；录音会发送至该槽绑定的模型档案所配置的服务。未绑定时 `voice-input.settings.save` 拒绝把 `enabled` 设为 `true`，转写也无法发起。

## 配置

- 设置（`settings.json`）：`enabled`（缺省 `false`）、`language`（`auto` / `zh-CN` / `en`，缺省 `auto`）、`shortcut`（目前只接受 `none`）。在设置页「语音输入」中修改。
- 转写请求以 `multipart/form-data` 发往绑定模型档案的 `<baseUrl>/audio/transcriptions`，字段为 `model`（取档案的远端模型 ID）、`file`，语言非 `auto` 时附带 `language`（`zh` / `en`）；档案认证方式为 `bearer` 时附带 `Authorization` 头。

## 限制与注意事项

- 支持的音频类型：`audio/wav`、`audio/webm`、`audio/mpeg`、`audio/mp4`、`audio/ogg`；音频不超过 16 MiB，转写响应不超过 1 MiB。界面录音单次最长 5 分钟。
- 每次转写只发出一次请求，取消与失败都不会自动重发。同一 `id` 重复发起时返回已有记录，不会重复请求。
- 录音内容不落盘；`jobs/<id>.json` 只记录 `id`、状态与失败原因。宿主重启后，仍标记为运行中的转写在读取时被改记为 `interrupted`。
- 转写历史缺省关闭；开启后保留最近 100 条，关闭或清空时一并删除。词汇最多 1000 条、每条不超过 200 字符；当前转写请求不携带词汇。
- 失败统一以 `VOICE_*` 错误码返回（如 `VOICE_SETTINGS_CONFLICT`、`VOICE_AUDIO_INVALID`、`VOICE_MODEL_INCOMPATIBLE`、`VOICE_HTTP_<状态码>`）。

## 开发

- 构建：`pnpm -F @topos/plugin-voice-input build`
- 测试：`pnpm -F @topos/plugin-voice-input test`
- 相关设计裁决：`openspec/changes/topos-voice-composer-ux/`、`openspec/changes/topos-voice-task-input/`、`openspec/changes/topos-desktop-ux-v6/`
