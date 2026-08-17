## Why

资料库顶栏是「当前空间 / 所有空间」段控，产物按会话分组。对照要的是漏斗类型筛选、宽搜索、扁表。技能 / 专家芯片在 Tiptap **外面**，提交时把 `/${skillId}` 拼到正文前面——模型分不清这是技能还是用户打的斜杠，历史只能靠 `skillCapsuleOf` 猜。`@` 文件菜单在，点选却不进文档。

## Intent

资料库改成跨空间扁表；技能 / 专家 / 文件以可解析 token 进 Tiptap，输入框与用户历史共用一套节点。提交给模型的字符串就是日志里那串字。

## Scope

- `@topos/app`：资料库 UI、composer、转录用户行。
- 不改协议事件形状，不抬 `@topos/core` 主版本。

## Approach

方案 A：同一套 Tiptap Mention 节点。纯函数编解码是唯一文法；Node 的 `renderText` / `getText()` 吐同一串 token。composer 插入节点并提交该字符串。历史对含 token（或旧 `/skill `）的用户行挂只读 editor。资料库去掉空间段控，永远 `library.search-all`。

## What Changes

- 删除资料库空间段控、会话组头、`groupLibrary` 的界面入口。
- 拆掉 composer 外置 `data-skill-chip` / `data-expert-chip` 和提交前拼 `/${skillId}`。
- 新增 mention 文法与共用芯片；`+` / `/` / `@` 插入节点。
- 用户历史 hydrate 同一套节点；旧斜杠技能胶囊兼容，不改盘上旧事件。

## Capabilities

### New Capabilities

- （无）行为落在既有 `topos-desktop` 上。

### Modified Capabilities

- `topos-desktop`: 资料库扁表永远跨空间；composer/历史 mention 节点；提交文本即 token 串。

## Impact

- 改 `packages/topos-app`。若直依 `@tiptap/core`，写入 `package.json` 并加入依赖审计 ALLOW。
- 非影响：协议事件、host 控制面方法集、CLI。

## Non-goals

- 语音、收藏、任务树、协议新事件。
- GUI 写黑板、第三种请求类型、把过程行塞进 Tiptap。
- 发明「任务」分组、收藏、「更新人」列（数据里没有）。
