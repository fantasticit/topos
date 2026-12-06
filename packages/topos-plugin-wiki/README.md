# @topos/plugin-wiki — 知识库

在工作区的 `wiki/` 目录中建立由模型维护、供人阅读的知识库。知识库分三层：用户所有的约定文件 `wiki/SCHEMA.md`、只增不改的源目录 `wiki/raw/`、仅由模型维护的页面层 `wiki/gen/`（含目录 `gen/index.md` 与时间线 `gen/log.md`）。本插件提供建立、收录、清点与体检四件工具，一节提示词，一条 `/wiki` 命令，以及「插件」页中的知识库阅读页。

## 能力

- **工具**（4 件）：
  - `wiki_init` — 建立知识库：写入 `SCHEMA.md` 与 `gen/` 下的 `index.md`、`log.md`。幂等，已存在的文件不覆盖；`raw/` 在第一次收录时创建。
  - `wiki_ingest` — 把一份源收进 `raw/`。正文用 `content` 给，工作区里已有的文件（含图片）用 `path` 给，二者择一，`title` 必填并决定落盘文件名。不覆盖已有的源，同名时改用带序号的新文件名，同名超过 99 份时不写入。PDF 不支持。
  - `wiki_organize` — 返回尚未整理进 `gen/` 的源作为待办清单，并报告目录与时间线的状态；知识库未建立时失败。它只清点，不自动整理，整理由主模型完成。
  - `wiki_status` — 只读体检，知识库未建立时也可调用：报告源与页面数量、目录与时间线是否已写、哪些源尚未整理。
- **延迟加载组**：清单 `declares.deferred` 把上述四件工具与提示词节 `wiki` 声明为一组（`id: wiki`）。
- **提示词节**：`wiki`（`prompts/54-wiki.md`，order 54，`when: plugin.topos_plugin_wiki`）— 向模型说明三层布局、各层归属与「`raw/` 只增不改」的纪律。
- **控制方法（control）**：
  - `wiki.snapshot` — 读取指定工作区知识库的全部文件，供阅读页渲染；上限 1000 个文件或 8 MB 文本，遇到符号链接拒绝读取。
  - `wiki.image` — 读取知识库中的图片。
  - `wiki.delete` — 删除知识库中的文件（经宿主的工作区访问面，带确认参数 `confirmed`）。
  - `wiki.rename` — 重命名知识库中的文件。
- **界面（surface）**：`wiki`，slot `settings`，`settingsPlacement: plugin` — 知识库阅读页（文章、关系图、图片与文件操作）。
- **应用动作（appActions）**：`wiki` — 斜杠命令 `/wiki <资料或想法>`，展开为一段请模型先读 `SCHEMA.md`、将资料原文收录进 `raw/`、再更新 `gen/` 目录与时间线的输入（`src/commands.ts`）。
- **扩展槽（provided）**：`@topos/plugin-wiki.image-understanding`（`cardinality: many`，`scope: run`）— 图像理解提供方在此登记，只回答本轮是否可用（`isAvailable`）。收录图片时：
  - 无可用提供方：图片字节照常存入 `raw/`，返回中说明内容尚未读取，需在可读取图片的会话中处理；
  - 有可用提供方：图片同样存入，返回中提示先用图像理解工具读取，再把要点写进 `gen/` 下的页面。

## 启用与依赖

- 能力键 `wiki`，`defaultEnabled: true`。
- 发行：出现在 `distribution/topos-plugin-bundles.json` 的 `cli` 与 `desktop` 两个 profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空。
- `requires`、`dependencies` 与 `modelSlots` 均为空。
- 阅读页依赖宿主提供的工作区访问能力；宿主未提供时，control 返回 `WIKI_WORKSPACE_UNAVAILABLE`。

## 限制与注意事项

- `wiki_ingest` 只保证「经它写入时」不覆盖已有的源。通用文件写入、编辑工具与 `Bash` 同样能写到 `wiki/raw/`，「只增不改」对这些路径只是提示词中的纪律，不是强制（`openspec/changes/topos-plugin-wiki/tasks.md`「已知口子」）。
- 整理没有机器保证：`gen/` 与 `raw/` 的一致性只能人工核对，`gen/log.md` 是唯一的人工复核入口。
- `raw/` 没有回收路径：误存的源只能由用户自行在文件系统中删除。
- 知识库位于各工作区之内，多个工作区各有各的知识库，不存在跨工作区的知识库。
- 阅读页的「重命名」只改文件名，不改写正文中指向旧名的 `[[链接]]`；重命名对话框会提示有多少处链接指向该页（`openspec/changes/topos-wiki-visual-ux/tasks.md`）。

## 开发

- 构建：`pnpm -F @topos/plugin-wiki build`（含阅读页界面的两次 vite 构建）；测试：`pnpm -F @topos/plugin-wiki test`。
- 相关设计裁决：
  - `openspec/changes/topos-plugin-wiki/`（立包、三层布局与工具裁决）
  - `openspec/changes/topos-wiki-visual-ux/`（阅读页）
  - `openspec/changes/topos-wiki-filter-and-html-fit/`（阅读页筛选）
