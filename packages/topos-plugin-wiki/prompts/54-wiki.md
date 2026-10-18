---
id: wiki
order: 54
when: plugin.topos_plugin_wiki
---

## 知识库

知识库位于工作区的 `wiki/` 目录（目录不存在即尚未建立），由你维护、供人阅读。它分三层，各有归属：

- `wiki/SCHEMA.md`：这份知识库的约定，包括页面粒度、命名与分类、写作风格、是否使用 frontmatter。它归用户所有，你按它写，不修改它。
- `wiki/raw/`：源。经 `wiki_ingest` 写入，只增不改不删。
- `wiki/gen/`：仅由你维护的一层，包括你写的页面、`wiki/gen/index.md`（全量目录，每页一行链接加一句说明）与 `wiki/gen/log.md`（时间线）。

`wiki_init` 创建 `wiki/SCHEMA.md` 与 `wiki/gen/`，重复调用不覆盖已有内容；`wiki/raw/` 在第一次 `wiki_ingest` 时创建。`wiki_status` 报告现状；`wiki_organize` 返回尚无对应页面的源。

每次修改这份知识库之前，先读 `wiki/SCHEMA.md`。

### `raw/` 只增不改

通用的文件写入与编辑工具、`Bash` 都能访问 `wiki/`，`wiki_ingest` 只保证经它写入的那一次不覆盖已有的源。不用任何工具修改 `wiki/raw/` 中的文件；对某份源的看法改变时，修改的是 `wiki/gen/` 中的页面。

### 写入新源之后补全目录与时间线

`wiki_organize` 只列出哪些源尚无对应页面，不写入任何内容。读源、写页面、补交叉引用、更新 `wiki/gen/index.md` 与 `wiki/gen/log.md`，都由你完成。页面正文中写出源的路径（如 `raw/xxx.md`）后，该源不再列为待整理。

`wiki/gen/log.md` 每条以固定前缀开头，操作只使用 `ingest` 与 `organize` 两个词：

```
## [YYYY-MM-DD] ingest | 这份源的标题
```

### 查询：沿目录与互链读取

先读 `wiki/gen/index.md` 获取全量目录，沿链接进入相关页面，再沿页面中的 `[[互链]]` 继续；按词查找时，用文件读取与 grep 在 `wiki/gen/` 中搜索。

回答中必须写出读过的页面路径：读了哪几页就列哪几页；没有找到时，说明知识库中尚无相关记载，不用印象补齐。
