# @topos/plugin-image-generation — 图像生成

本插件让 agent 根据文字描述生成图片，或基于工作区内的参考图片生成修改版本，并把结果写回当前工作区。生成与编辑分别使用用户另行指派的两个模型槽，未指派时对应工具不会装配。生成的图片在对话中以结果卡呈现；安装了资料库插件时，还会加入该轮的「本轮产物」。本插件不注入提示词节，用法由工具说明承载。

## 能力

- **工具**：
  - `image_generate`（「生成图像」）— 按 `prompt` 生成一张图片，写到工作区内的 `path`，返回最终路径。可选 `size`（形如 `1024x1024`，本端不校验，合法值取决于所配模型）。
  - `image_edit`（「编辑图片」）— 读取工作区内的参考图 `referencePath`，按 `prompt` 修改后写到新的 `path`，不得覆盖源图。必填 `operationId`（`[a-zA-Z0-9_-]{1,64}`）；同一运行内同一 `operationId` 只处理一次，单次运行最多 100 个编辑操作。参考图须为可识别的图片且不超过 16 MiB。
  - 两件工具都是写入类工具：依次经过入参校验、写入模式判定（`guardWriteMode`）、写入路径判定（`guardWritePath`），之后才发出请求。返回图片的扩展名按实际字节格式校正，校正后的路径再过一次路径判定；改名会写进返回给模型的结果。
- **控制方法（control）**：`image-edit.readiness`、`image-edit.start`、`image-edit.cancel` — 供界面发起参考图编辑。`readiness` 报告编辑模型槽是否已绑定；`start` 要求 `operationId` 合法且 `allowUpload: true`，同一用户、工作区与 `operationId` 不允许并发，返回 base64 编码的结果图；`cancel` 中止进行中的同一操作。数据作用域为 `user`。
- **事件**：`plugin.p_QHRvcG9zL3BsdWdpbi1pbWFnZS1nZW5lcmF0aW9u.image`（生成结果卡）与 `plugin.p_QHRvcG9zL3BsdWdpbi1pbWFnZS1nZW5lcmF0aW9u.delivered`（资料库交回的产物帧）。两者都在字节写盘成功之后才发出，并写入会话日志以便重开会话时回放。
- **生命周期**：`image-delivery` — 在用户作用域打开时记下平台签发的插件间调用端口，关闭时撤销；工具按本次运行所属用户取用，用于向资料库交付图片。

## 启用与依赖

- 能力键 `image-generation`；`defaultEnabled: true`。
- 发行：出现在 `distribution/topos-plugin-bundles.json` 的 `cli` 与 `desktop` 两个 profile，均为 `trusted: true`、`removable: false`；不申请 `nativeCapabilities`。
- `requires`：无。`dependencies`：`@topos/plugin-artifact`（`^0.0.1`，`required: false`）。图片写盘后经插件间调用交给其 `library.publish-file`，换回「本轮产物」帧。资料库未安装、被停用或不可达（平台返回 `PLUGIN_PEER_UNDECLARED` / `PLUGIN_PEER_UNAVAILABLE`）时静默降级为只有结果卡；资料库拒收等其它失败会发出一条带码 `topos.image-generation.delivery-failed` 的警告告示，工具结果不受影响。会话日志写入失败时发出 `topos.image-generation.record-failed` 告示。
- `modelSlots`：
  - `topos.image-generation`（「图像生成模型」）：`purpose: image-generation` 或 `purpose: chat`，输入 `text`、输出 `image`。生成请求发送到该档案配置的端点，结果写入当前工作区。
  - `topos.image-edit`（「参考图编辑模型」）：`purpose: image-generation`，输入 `text` + `image`、输出 `image`。参考图与修改要求发送至此模型。`purpose` 为 `chat` 的档案不会装配 `image_edit`。
  - 插件只接收平台按各槽解析好的档案与凭据，不读取配置文件或环境变量。

## 配置

模型指派写在用户级 `config.json` 的 `/models/bindings/topos.image-generation` 与对应编辑槽的绑定中，值为模型档案 id。端点形状由档案决定，不做探测：

- 档案 `purpose` 为 `chat` 且输出含 `image` 时，走 `POST {baseUrl}/chat/completions`；其余走 `POST {baseUrl}/images/generations`。
- 档案 `defaults.purpose` 为 `image-generation` 且设置了 `defaultSize` 时，调用未给 `size` 则使用该值。
- 参考图编辑走 `POST {baseUrl}/images/edits`（multipart）。
- 档案 `auth` 为 `bearer` 时携带 `Authorization` 头。

迁移：插件带有迁移入口（`dist/migrate.js`）。旧配置 `/models/imageGenId` 存在且新绑定缺失时写入 `/models/bindings/topos.image-generation`；对应旧档案未声明 `purpose` 时，在 `/models/migrationClaims` 下补记模态声明，模型名以 `gemini` 开头的记为 chat 出图路线，其余记为专用生图端点路线。

## 限制与注意事项

- chat 出图路线没有 `size` 参数，尺寸以「期望尺寸：…」并入描述文本，端点是否遵循不受本端控制。
- 生成与编辑都没有速率或花销限制。
- 宿主未提供事件出口时不发结果卡；工具照常写盘并返回路径。
- 对话中的参考图编辑界面入口已从清单移除（`declares.surfaces` 为空，见 `openspec/changes/topos-desktop-ux-v6/slices/r17.md`）；包内仍保留界面实现（`src/surface/`），工具与控制方法保留。
- `image_edit` 的 `operationId` 去重与 `image-edit.start` 的并发判定都只在进程内存中，不跨重启保留。

## 开发

- 构建：`pnpm -F @topos/plugin-image-generation build`（`tsc` 后再用 `vite.surface.config.ts` 构建界面产物）
- 测试：`pnpm -F @topos/plugin-image-generation test`
- 相关设计裁决：`openspec/changes/topos-plugin-vision/`、`openspec/changes/topos-desktop-ux-v6/`（参考图编辑相关切片）
