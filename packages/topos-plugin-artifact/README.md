# @topos/plugin-artifact — 产物

为 agent 提供起草、交付、检索与取回工作产物的能力，并以工作区级资料库持久保留交付物。产物是显式声明的交付物而不是工作区里的所有文件：发布时生成不可变快照，之后改动原文件不影响它；下次会话、下次运行仍可检索取回。用户在对话中的产物卡片与「我的文件」页查看这些产物。

## 产物与工作区文件的区别

|          | 工作区文件             | 产物                                                  |
| -------- | ---------------------- | ----------------------------------------------------- |
| 生命周期 | 随工作区，改了就是改了 | 快照，不可变：发布后改原文件，产物不变                |
| 作用域   | 会话内可见             | 工作区级：后续会话与运行仍可检索                      |
| 存储     | 工作区内               | 索引在工作区数据目录 `library/`，内容在进程级对象存储 |

内容按 SHA-256 摘要寻址，同样的内容跨工作区只存一份；产物本身不跨工作区共享，跨工作区访问会被拒绝。

## 两条产生路径

1. **显式交付（主路）**：`artifact_publish` 把内容写入交付目录（缺省 `out/`，相对工作区根）并同时存入资料库。内容三选一：`contents`；`path`（已存在的工作区文件）；分段写入——同一 `name` 多次调用并带 `append`，最后只给 `name` 调用一次完成交付。
2. **约定输出目录收录（兜底）**：轮次结束时扫描一次交付目录，其中每个普通文件都成为产物。它接住模型用其它工具写进该目录的文件。规则：
   - 在轮次末扫描，不在写入时监听，避免把写到一半的文件快照下来。
   - 不看后缀；但忽略由工具与运行时写下的目录（如 `.git`、`node_modules`、`__pycache__`、`.venv`、`.vscode` 等）与固定文件名（如 `.DS_Store`、`Thumbs.db`）。`dist`、`build`、`out` 不在忽略之列。
   - 单轮最多收录 500 份（`COLLECT_ROUND_LIMIT`），超出时收满即停并发出通知。
   - 内容未变的文件不产生新版本；两条路径按内容摘要合流，同一份字节不会并排出现两条记录。

中间过程的文件用 `artifact_draft` 写入草稿目录（缺省 `drafts/`），不进资料库。

**版本链靠声明，不靠推断。** 唯一的自动串联发生在同一会话内、同名、经输出目录收录这一处；跨会话的取代必须用 `supersedes` 显式声明。资料库缺省只列每条版本链的最新一环，历史版本可显式展开。

## 能力

- **工具**（4 个）
  - `artifact_draft` — 写一份中间过程文件（草稿、脚本、日志、原始数据），返回路径；不进资料库。
  - `artifact_publish` — 交付一份成果，写入交付目录并存入资料库；可带 `description`、标签与 `supersedes`（取代的既有产物标识）。成果会直接显示在对话中。
  - `artifact_search` — 检索本工作区资料库中的产物（含以往会话产出的），只返回元数据：标识、名称、类型、大小、时间、标签与来源运行；可按粗分类与标签筛选，`query` 在名称、描述与标签中做子串匹配。
  - `artifact_read` — 按标识把产物取回当前工作区，取回后即普通文件；产物已过期清理时会明确说明，与「标识不存在」区分。
  - `name` 须带扩展名；只有 PNG、PDF 这类可从内容识别的格式会自动补全。`artifact_draft` 与 `artifact_publish` 不受只读运行的写入限制。
- **提示词节**：`artifacts`（`prompts/62-artifacts.md`，标志 `artifacts`）。
- **控制方法（control）**（13 个）：`library.search`、`library.search-all`、`library.explain`、`library.retrieve`、`library.thumbnail`、`library.attach`、`library.reveal`、`library.delete`、`library.file-list`、`library.file-explain`、`library.publish-file`、`library.restore-versions`、`library.fetch-reference`。其中后三个为 `peerOnlyControls`，只供插件间调用。
- **文件来源**：`library-files`（「我的文件」）— 列表 `library.file-list`、读取 `library.retrieve`、缩略图 `library.thumbnail`、说明 `library.file-explain`、定位 `library.reveal`，支持原文件下载，关联界面 `library`。
- **主题（topic）**：`artifact.library.changed` — 资料库变更推送给界面。
- **界面（surface）**：`library`（「我的文件」）— slot `route`，整页。
- **命令行命令**：`artifact`、`library`（见下文）。
- **拦截器**：`output-collector` — 轮次结束时收录交付目录。
- **运行接线**：`artifact-runtime` — 申请交付目录与草稿目录为可委派的可写根，并把 `artifact_publish`、`artifact_draft` 登记为专家可选工具。
- **运行事件**：发布事件与取代事件为本插件命名空间下的 agent 事件（`published`、`superseded`），不进会话日志。它们的唯一发出点是资料库发布口上的 `announcePublications` 装饰器：两条产生路径都经过发布，因此都会发出；声明了取代关系时在发布事件之后另发取代事件。接了预览接缝时摘要随发布事件一并上线，不接则只发元数据。

## 保留策略

| 维度           | 缺省值（`DEFAULT_RETENTION_POLICY`）   |
| -------------- | -------------------------------------- |
| 时间           | 自创建起 30 天                         |
| 被取代的旧版本 | 3 天（必须不长于常规保留期）           |
| 数量           | 每工作区 500 份，超出时按时间淘汰      |
| 总大小         | 每工作区 2 GiB，超出时按时间淘汰       |
| 标记保留       | 永不自动清理，但照常计入数量与大小统计 |

清理只删内容，索引保留墓碑，因此「已过期清理」与「从来没有过」始终可区分。索引是只追加的记录流。

## 命令行

```
artifact list                 列出本工作区的产物（含已清理的墓碑）
  --run <id>                  只看某次运行产出的
  --kind <k>                  按粗分类筛（document / image / archive / data / code / report / other）
  --label <l>                 按标签筛
  --history                   展开版本链的历史环节（缺省只列每条链的最新一环）
artifact show <id>            详情；可得时附预览摘录；已清理的产物照常显示元数据
artifact get <id>             取回内容到本地
  -o, --out <目录>            落点，缺省当前目录
library [--search <q>]        浏览当前工作区的资料库（含已清理的墓碑）
  --all                       浏览当前用户全部工作区的资料库
```

已清理与不存在的两种答复都来自 `explainLookup`，命令行不另写措辞：

```
产物 <id>（<名称>）已过期清理：……
产物 <id> 不存在：这个标识在本工作区的资料库里从未出现过。
```

`artifact get` 对已清理或不存在的标识以用法错误退出。

## 启用与依赖

- 能力键 `artifact`，`defaultEnabled: true`；声明了部署方环境变量 `TOPOS_ARTIFACT`，但因本插件固定启用而不生效。
- 固定启用：manifest 带 `pinnedReason`（对话中的产物卡片与「我的文件」页均依赖此项），环境变量与用户偏好都无法停用。
- 发行：出现在 `cli` 与 `desktop` 两个 profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空。
- 无 `requires`、无 `dependencies`、无 `modelSlots`。

## 配置

运行配置 `extensions['topos.artifact']`（`ARTIFACT_CONFIG_KEY`）由本插件运行贡献写入空对象，即全部取缺省；它不是用户配置项。可识别的字段：

- `outputDir` — 交付目录名（相对工作区根），缺省 `out`；为 `false` 时不装收录器。
- `draftsDir` — 草稿目录名，缺省 `drafts`。
- `retention` — 保留策略，缺省 `DEFAULT_RETENTION_POLICY`。

## 限制与注意事项

- 把产物导出到工作区之外的 `exportArtifact`（越界判定后走审批，拒绝时不落盘）已实现并导出，但本包内没有调用方。

## 开发

- 构建：`pnpm -F @topos/plugin-artifact build`（含 surface 的 vite 构建）；测试：`pnpm -F @topos/plugin-artifact test`
- 相关设计裁决：`openspec/changes/topos-artifacts/`、`openspec/changes/topos-artifact-collect-guard/`、`openspec/changes/topos-library-scale-guard/`、`openspec/changes/topos-unified-plugin-boundary/`
