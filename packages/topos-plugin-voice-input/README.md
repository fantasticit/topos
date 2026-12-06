# @topos/plugin-voice-input — 语音输入

在桌面端任务输入框旁提供语音输入：点麦克风录音，「完成」后经已配置模型来源的转写接口转成文本，插入草稿光标处；选「转写并发送任务」则转写完成后直接发送。录音中、麦克风不可用或转写失败时也可改选音频文件转写。来源由宿主自动挑选（当前对话所用来源支持转写就用它，否则用排在最前的可转写来源；槽若显式绑定则用绑定的），录音中标明由哪个来源转写。没有可转写来源时点麦克风只给出指引、不录音；转写失败时录音保留，可重试或放弃。设置页提供识别语言、词汇与转写历史管理。

## 能力

- **控制方法（control）**，共 8 个（`src/control.ts`，数据按用户存放在 `voice-input` 数据目录）：
  - `voice-input.settings.read` — 读取设置，并返回 `availability`（`ready` / `not-connected`）
  - `voice-input.settings.save` — 以 `expectedRevision` 与 `patch` 保存设置；`patch` 只允许 `enabled`、`language`、`shortcut`
  - `voice-input.readiness` — 返回 `ready` / `transcriptionReady`，就绪时带 `source`（来源展示名）；未就绪时附带 `needsConfig` 提示
  - `voice-input.transcription.start` — 以 `id`、`audioBase64`、`mediaType`、`language` 发起一次转写，返回最终状态、文本与 `source`；失败时附带来源返回的原文 `detail`（回显的凭据已抹掉，不落盘）
  - `voice-input.transcription.read` — 按 `id` 读取转写记录
  - `voice-input.transcription.cancel` — 按 `id` 取消进行中的转写
  - `voice-input.library.read` — 读取词汇与转写历史
  - `voice-input.library.update` — 以 `expectedRevision` 与 `operation`（`add-term`、`delete-term`、`clear-history`、`set-history`）修改词汇与历史
- **就绪状态（`readiness`）**：清单声明 `status: "voice-input.readiness"`。就绪的判据是宿主经 `modelCalls.selectSource` 为模型槽 `topos.voice-input` 挑得出来源（显式绑定优先，否则按槽要求自动挑选）。
- **界面（surface）**：
  - `voice-input-settings`「语音输入」，slot `settings`，`layout: page`，`settingsPlacement: pane`，归入 `preferences` 分组（`settingsOrder: 110`）。
  - `voice-transcription`「语音输入」，slot `composer-addon`，清单声明 `layout: inline`、`composerPlacement: action`。界面通过宿主的 `composer.captureInput`、`composer.applyInput`、`composer.submitInput`、`composer.presentInput` 与输入框交互；经 `navigation.targets` 的 `configureModel` 打开「设置 → 模型」，经 `system.openSettings`（`section: microphone`）打开系统麦克风权限页。
- **存储**：用户级，数据目录 `voice-input`（`settings.json`、`library.json`、`jobs/<id>.json`）。

## 启用与依赖

- 能力键 `voice-input`；`activation` 未声明，按清单契约取缺省值 `next-run`；`defaultEnabled: true`。
- 发行：仅出现在 `desktop` profile，`removable: true`，不申请本机原生能力（`nativeCapabilities` 为空）。不在 `cli` profile 中。
- 不声明 `requires` 与 `dependencies`。
- `modelSlots`：`topos.voice-input`「语音转写模型」，要求模型满足 `inputModalities: ["audio"]`、`outputModalities: ["text"]`、`purpose: "transcription"`；录音会发送至宿主为该槽挑中的来源（显式绑定优先；否则按上面的自动挑选规则，来源内先用已添加的满足要求的模型，再用模型资料库识别出的该来源转写模型）。挑不出来源时 `voice-input.settings.save` 拒绝把 `enabled` 设为 `true`，转写也无法发起。

## 配置

- 设置（`settings.json`）：`enabled`（缺省 `false`）、`language`（`auto` / `zh-CN` / `en`，缺省 `auto`）、`shortcut`（目前只接受 `none`）。在设置页「语音输入」中修改。
- 转写请求以 `multipart/form-data` 发往挑中模型所在来源的 `<baseUrl>/audio/transcriptions`，字段为 `model`（取档案的远端模型 ID）、`file`，语言非 `auto` 时附带 `language`（`zh` / `en`）；档案认证方式为 `bearer` 时附带 `Authorization` 头。

## 限制与注意事项

- 支持的音频类型：`audio/wav`、`audio/webm`、`audio/mpeg`、`audio/mp4`、`audio/ogg`；音频不超过 16 MiB，转写响应不超过 1 MiB。界面录音单次最长 10 分钟（码率 64 kbps），到点自动结束并开始转写。
- 每次转写只发出一次请求，取消与失败都不会自动重发。同一 `id` 重复发起时返回已有记录，不会重复请求。
- 录音内容不落盘；`jobs/<id>.json` 只记录 `id`、状态与失败原因。宿主重启后，仍标记为运行中的转写在读取时被改记为 `interrupted`。
- 转写历史缺省关闭；开启后保留最近 100 条，关闭或清空时一并删除。词汇最多 1000 条、每条不超过 200 字符；当前转写请求不携带词汇。
- 失败统一以 `VOICE_*` 错误码返回（如 `VOICE_SETTINGS_CONFLICT`、`VOICE_AUDIO_INVALID`、`VOICE_MODEL_INCOMPATIBLE`、`VOICE_HTTP_<状态码>`）。

## 开发

- 构建：`pnpm -F @topos/plugin-voice-input build`
- 测试：`pnpm -F @topos/plugin-voice-input test`
- 相关设计裁决：`openspec/changes/topos-voice-composer-ux/`、`openspec/changes/topos-voice-task-input/`、`openspec/changes/topos-desktop-ux-v6/`
