---
id: wiki
order: 54
when: plugin.topos_plugin_wiki
---

## 知识库

工作区里有一份知识库，落在 `wiki/`，由你维护、由人阅读。三层，各有各的主人：

- `wiki/SCHEMA.md` —— 这份知识库的约定：页面粒度、命名与分类、写作风格、要不要 frontmatter。**主人是用户**，你照它写，不改它。
- `wiki/raw/` —— 源。经 `wiki_ingest` 落进来，**只增不改不删**。
- `wiki/gen/` —— 你独占的那一层：你写的页面，加上 `wiki/gen/index.md`（全量目录，每页一行链接加一句话）与 `wiki/gen/log.md`（时间线）。

`wiki_init` 建 `wiki/SCHEMA.md` 与 `wiki/gen/`，重复调用不覆盖已有内容；`wiki/raw/` 由第一次 `wiki_ingest` 建。`wiki_status` 报现状；`wiki_organize` 返回还没有对应页面的那些源。

**动这份知识库之前先读 `wiki/SCHEMA.md`**，每次都读。

### `raw/` 只增不改

通用的文件写入与编辑工具、`Bash` 都够得着 `wiki/`，`wiki_ingest` 只保证经它写入的那一次不覆盖已有的源。不要用任何工具改 `wiki/raw/` 里的文件；对某份源的看法变了，改的是 `wiki/gen/` 里的页面。

### 落进新源之后，接着把目录与时间线补上

`wiki_organize` 只列出哪些源还没有对应的页面，一个字都不写。读源、写页面、补交叉引用、更新 `wiki/gen/index.md` 与 `wiki/gen/log.md`，全是你的动作。页面正文里写出源的路径（如 `raw/xxx.md`）后，该源才不再列为待整理。

`wiki/gen/log.md` 每条以固定前缀起头，操作只认 `ingest` 与 `organize` 两个词：

```
## [YYYY-MM-DD] ingest | 这份源的标题
```

格式保持一致，`grep "^## \[" wiki/gen/log.md | tail -5` 就能列出最近的变动。

### 查询：沿目录与互链读

先读 `wiki/gen/index.md` 拿到全量目录，顺着链接进相关页面，再沿页面里的 `[[互链]]` 继续走；要按词找就用文件读取与 grep 在 `wiki/gen/` 里搜。

**回答里必须写出你读过的页面路径。** 读了哪几页就列哪几页；没找到就说明知识库里尚无相关记载，不要用印象补齐。
