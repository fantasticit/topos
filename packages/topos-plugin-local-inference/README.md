# @topos/plugin-local-inference — 本机模型服务管理

为桌面端提供本机推理服务（Ollama）的连接与模型管理能力：探测本机服务是否可达、列出已安装模型并按用途分类、拉取与删除模型，以及跟踪拉取进度。插件本身不注册任何界面，而是通过清单中的 `modelProviders` 声明把 Ollama 作为一个本机模型供应商交给宿主，由宿主的模型设置调用下列控制方法。

## 能力

- **控制方法（control）**，共 13 个，全部在 `src/plugin.ts` 中注册：
  - 供应商操作（`src/node/provider-control.ts`，每次调用都带 `baseUrl` 参数）：
    - `provider.detect` — 探测 `baseUrl` 上的服务是否可达，返回 `connected`、`baseUrl`、`transportBaseUrl`（`<baseUrl>/v1`）以及从已保存配置推出的 `legacyBaseUrls`
    - `provider.listModels` — 列出已安装模型，并按服务回报的能力把每个模型归为 `chat`、`embedding` 或 `unclassified`
    - `provider.pullModel` — 发起模型拉取，立即返回操作记录，拉取在后台进行
    - `provider.status` — 查询拉取进度；不带 `operationId` 时返回当前用户在该 `baseUrl` 上的拉取记录（没有则为 `null`）
    - `provider.cancel` — 取消指定的拉取
    - `provider.removeModel` — 删除模型
  - 本机推理配置与操作（`src/node/control.ts`）：
    - `inference.read` — 读取已保存的服务地址、`revision`、可用性（`configured` / `not-connected`）以及当前用户进行中的拉取（`activePull`）
    - `inference.configure` — 保存服务地址，需提供与当前一致的 `revision`
    - `inference.models` — 列出已配置服务上的模型
    - `inference.pull` — 拉取模型，要求 `confirm: true`
    - `inference.status` / `inference.cancel` — 按 `operationId` 查询或取消拉取
    - `inference.remove` — 删除模型，要求 `confirm: true`
- **模型供应商声明（`modelProviders`）**：`kind: "ollama"`，显示名 `Ollama`，`local: true`，`defaultBaseUrl` 为 `http://127.0.0.1:11434`；`detect` / `listModels` / `pullModel` / `status` / `cancel` / `removeModel` 六项操作分别映射到上面同名的 `provider.*` 方法。
- **存储**：用户级，数据目录 `local-inference`。

## 启用与依赖

- 能力键 `local-inference`；`activation` 未声明，按清单契约取缺省值 `next-run`；`defaultEnabled: false`。
- 发行：仅出现在 `desktop` profile，`removable: true`，不申请本机原生能力（`nativeCapabilities` 为空）。不在 `cli` profile 中。
- 不声明对其它插件的依赖（`dependencies` 为空），不声明 `modelSlots`。

## 配置

- `inference.configure` 写入的配置保存在当前用户的数据文档 `local-inference/config.json`，结构为 `{ revision, endpoint }`。未配置时读取结果为 `{ revision: 0, endpoint: null }`。
- 保存采用修订号比对：传入的 `revision` 与当前值不一致，或当前用户仍有进行中的拉取时，保存被拒绝；保存还要求存储支持原子写（`runExclusive`）。
- `provider.*` 方法不读写该配置，服务地址随每次调用的 `baseUrl` 传入；地址末尾的 `/` 与 `/v1` 会被去掉后再校验。

## 限制与注意事项

- 服务地址只接受 HTTP 回环根地址：主机必须是 `127.0.0.1`、`localhost` 或 `[::1]`，不得带用户名、密码、查询串、片段或路径；`localhost` 统一规范为 `127.0.0.1`。请求拒绝重定向。
- 单次响应上限 4 MiB，单行上限 64 KiB；普通请求 10 秒超时，模型拉取 30 分钟超时。
- 模型名须匹配 `^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,255}$`。
- 每个用户同一时刻只能有一个进行中的拉取。拉取记录只保存在进程内存中，重启后无法再按原 `operationId` 查询；重新拉取同一模型可复用服务端已下载的文件。
- 删除前会先查询服务的运行中模型列表；模型正在运行或无法确认运行状态时拒绝删除。
- 拉取流结束时未收到 `success` 状态视为失败。

## 开发

- 构建：`pnpm -F @topos/plugin-local-inference build`
- 测试：`pnpm -F @topos/plugin-local-inference test`
- 相关设计裁决：`openspec/changes/topos-desktop-ux-v6/`（`slices/q6-catalog-import.md`、`slices/r13d.md`）
