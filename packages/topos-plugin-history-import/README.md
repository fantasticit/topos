# @topos/plugin-history-import — 历史导入

在桌面端设置中提供「其他工具历史」面板：在用户明确选择的本机目录里扫描其他编程助手留下的对话记录文件，解析并预览其中的对话，再在确认后提交导入。解析结果只包含用户与助手的对话文本，以及作为只读证据保留的其余记录；不恢复来源工具的执行状态、授权、工具请求或系统提示。

## 能力

- **控制方法（control）**，共 6 个（`src/node/control.ts`，每个用户在每个运行时内各有一个独立的导入器）：
  - `history-import.sources` — 返回来源列表 `HISTORY_SOURCES`
  - `history-import.scan` — 以 `sourceId` 与绝对路径 `directory` 扫描候选文件，返回候选列表与 `phase`（`ready` / `empty`）
  - `history-import.preview` — 读取 `candidateId` 对应的文件，返回 `previewId`、内容摘要 `digest`、规范化后的历史与 `publisher` 可用性
  - `history-import.commit` — 以 `previewId`、`requestId` 提交导入；提交前重新读取文件并核对摘要
  - `history-import.status` — 返回发布能力状态
  - `history-import.cancel` — 中止当前操作并清空候选与预览
- **界面（surface）**：`history-import-settings`「其他工具历史」，slot `settings`，`layout: panel`，`settingsPlacement: pane`，归入 `data-security` 分组（`settingsOrder: 70`）。
- **存储**：用户级，数据目录 `history-import`。

来源列表（`src/node/adapters.ts`）：

| `id`        | 名称             | 格式              | `availability`       |
| ----------- | ---------------- | ----------------- | -------------------- |
| `claude`    | Claude Code      | JSONL             | `available`          |
| `codex`     | Codex            | JSONL             | `available`          |
| `pi`        | Pi               | JSONL v3          | `available`          |
| `cursor`    | Cursor CLI       | JSONL             | `available`          |
| `qwen`      | Qwen Code        | JSONL             | `available`          |
| `gemini`    | Gemini CLI       | JSON 快照         | `available`          |
| `opencode`  | OpenCode         | JSON / SQLite     | `unsupported-format` |
| `kimi`      | Kimi             | JSON / JSONL      | `unsupported-format` |
| `deepseek`  | DeepSeek Harness | JSONL / Zstandard | `unsupported-format` |
| `factory`   | Factory          | JSONL             | `unconfirmed`        |
| `workbuddy` | WorkBuddy        | JSONL             | `unconfirmed`        |

只有 `available` 的来源可以扫描与解析。

## 启用与依赖

- 能力键 `history-import`；`activation` 未声明，按清单契约取缺省值 `next-run`；`defaultEnabled: false`。
- 发行：仅出现在 `desktop` profile，`removable: true`，不申请本机原生能力（`nativeCapabilities` 为空）。不在 `cli` profile 中。
- 不声明对其它插件的依赖（`dependencies` 为空），不声明 `modelSlots`。

## 限制与注意事项

- **当前无法真正写入导入结果。** 组合根创建导入器时没有接入任务种子发布端口（`HistoryPublisher`），因此 `history-import.preview` 返回 `publisher: "unavailable"`，`history-import.commit` 一律拒绝，`history-import.status` 返回 `{ publisher: "unavailable", reason: "task-seed-port-unavailable" }`；界面中的导入按钮相应禁用。该口子记录在 `openspec/changes/topos-desktop-ux-v6/slices/q6-catalog-import.md`。
- 扫描：目录须为绝对路径；最多递归 8 层、检查 10000 个条目；跳过名为 `subagents`、`node_modules`、`.git` 的目录。`gemini` 只收 `session-*.json`，其余来源只收 `*.jsonl`。
- 读取：单个文件不超过 32 MiB，以不跟随符号链接的方式打开；读取期间路径、inode 或修改时间发生变化即报错。单行不超过 4 MiB，记录不超过 10000 条，必须是有效 UTF-8。
- 解析规则：`pi` 只支持第三版会话格式；`gemini` 只支持完整 JSON 快照，不支持增量补丁；`pi` 与 `qwen` 沿父记录链还原当前分支，遇到循环或缺失祖先即拒绝；`codex` 历史引用外部祖先（`history_base`）时拒绝；单条证据不超过 64 KiB；没有可读对话的文件不会生成任务。
- 规范化结果固定附带两条损失说明：未迁入执行状态、授权和原生续做信息；附件未迁入。
- 扫描候选与预览只保存在进程内存中，预览最多保留 20 份；重新扫描或取消会使已有候选与预览失效。

## 开发

- 构建：`pnpm -F @topos/plugin-history-import build`
- 测试：`pnpm -F @topos/plugin-history-import test`
- 相关设计裁决：`openspec/changes/topos-desktop-ux-v6/`（`specs/q6-catalog-import/`、`slices/q6-catalog-import.md`、`slices/q6-catalog-import-ui.md`）
