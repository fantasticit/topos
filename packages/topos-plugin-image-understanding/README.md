# @topos/plugin-image-understanding — 图像理解

当会话模型无法直接读取工作区图片时，本插件把指定的图片发送给用户另行指派的备用模型，取回逐张的文字描述。它只提供一件只读工具 `image_describe`，不写工作区文件，也不注入提示词节；工具说明本身承载全部用法。未指派模型时该工具不会装配，模型不会拿到一条必然失败的调用路径。

## 能力

- **工具**：`image_describe`（显示名「理解图像」）— 读取工作区内 1–6 张图片，按顺序发送给备用模型，返回逐张的文字描述。
  - 入参：`paths`（1–6 个路径，按顺序编号）、`path`（只看一张时可替代 `paths`）、`question`（可选，具体要问的内容；不给时描述整张图并原样列出图中文字）。
  - 格式按文件头识别，不按扩展名：PNG / JPEG / GIF / BMP / WebP。
  - 单张上限 8 MiB，超限在本端拒绝，不发出请求。
  - 多张时原图作为多个分片放入同一次请求；合计超过 20 MiB 时退回为一张带序号的缩略联系表（仅 PNG / JPEG 可拼），仍超限则拒绝。回答按序号拆回每张图。
  - 路径经平台的受限读取判定（`guardConfinedReadPath`）；工具只读，因此不受只读运行模式限制。读取的字节不登记为「本次运行已读」，不会放开后续对该文件的覆盖写。
  - 会话模型本身支持图片输入时，工具描述会提示模型优先用 `Read` 直接查看。
- **扩展槽（consumed）**：`@topos/plugin-wiki.image-understanding` — 向知识库插件提供一个可用性判定：本插件的模型槽已绑定时报告「可用」。只判断是否已绑定，不交出端点或凭据。

## 启用与依赖

- 能力键 `image-understanding`；`defaultEnabled: true`。
- 发行：出现在 `distribution/topos-plugin-bundles.json` 的 `cli` 与 `desktop` 两个 profile，均为 `trusted: true`、`removable: false`；不申请 `nativeCapabilities`。
- `requires`：无。`dependencies`：`@topos/plugin-wiki`（`^0.0.1`，`required: false`）。知识库缺席时上述扩展槽无人消费，`image_describe` 本身不受影响。
- `modelSlots`：`topos.image-understanding`（「备用图片理解模型」），要求 `purpose: chat`、输入含 `image`、输出 `text` 的模型档案。被查看的图片会发送到该档案配置的端点。插件只接收平台按本槽解析好的档案与凭据，不读取配置文件或环境变量。

## 配置

模型指派写在用户级 `config.json` 的 `/models/bindings/topos.image-understanding`，值为模型档案 id。请求以 OpenAI 兼容的 `POST {baseUrl}/chat/completions` 发出，图片以 `data:` URL 附带；档案 `auth` 为 `bearer` 时携带 `Authorization` 头。

迁移：插件带有迁移入口（`dist/migrate.js`）。旧配置 `/models/visionId` 存在且新绑定缺失时，把它写入 `/models/bindings/topos.image-understanding`；对应的旧档案未声明 `purpose` 时，在 `/models/migrationClaims` 下补记其模态声明（`chat`，输入 `text` + `image`，输出 `text`）。

## 限制与注意事项

- 8 MiB 单张上限为本端硬编码，与实际端点的请求体上限无关；端点上限更小时仍需一次失败的往返才能得知。
- 端点失败统一以 `command-failed` 返回，并提示用户检查为图像理解指定的模型档案及其额度；换路径重试无效。
- 本插件不识别「用户刚上传的图片」，只在入参说明中提示上传文件位于工作区 `uploads/` 下。
- 回答拆分依赖模型按序号作答；拆不开时原样返回并附序号与路径的对照。

## 开发

- 构建：`pnpm -F @topos/plugin-image-understanding build`
- 测试：`pnpm -F @topos/plugin-image-understanding test`
- 相关设计裁决：`openspec/changes/topos-plugin-vision/`
