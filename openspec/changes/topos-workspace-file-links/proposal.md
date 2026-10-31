# 提案：正文里的工作区文件链接

## Why

模型在回复里写 `[查看新图片](out/修仙美女-生图版.png)`，转录里显示成「查看新图片 [blocked]」：
英文内部指示文字，点不动，也不说为什么。用户报告的就是这一条。

模型写工作区相对路径是正常行为：它的工具缺省工作目录就是工作区根（`bash.ts` 的 `cwd`
描述：「省略时取会话默认目录（工作区根）」），交付文件的返回里也写的是这种路径。界面却
对这类引用没有任何可用的呈现。

## 根因（实测，复现脚本见 design.md D1）

1. `@topos/ui` 的 `MarkdownBody` 没有传 `rehypePlugins`，用的是 Streamdown 默认链
   `raw → sanitize → harden`，harden 配置为 `defaultOrigin: undefined`。
2. `rehype-harden@1.1.8` 的 `parseUrl` 先试 `new URL(url)`；裸相对路径会抛错，而没有
   `defaultOrigin` 时只有以 `/`、`./`、`../` 开头的路径会补一个哑基址，其余返回 `null`，
   于是被判为拦截。缺省的 `indicator` 策略把链接换成 `<span title="Blocked URL: …">` 并追加
   文本 ` [blocked]`；图片换成 `[Image blocked: 替代文字]`。
3. 即使不被拦，`./a.png`、`../a.png`、`../../etc/passwd` 都被改写成根相对路径
   （`/a.png`、`/etc/passwd`），原始信息丢失；`MarkdownLink` 也只有「外链」一条分支，桌面壳里
   交给 `open_external`，被壳的协议白名单拒绝，点了没有任何反应。

## 用户裁决（2026-10-30）

正文里指向工作区文件的链接：

- 不再显示 `[blocked]`；
- 点击后在右栏用已有的文件预览打开，与点击文件列表里的文件一致；
- 文件不存在时给出提示。

## What

- 在 `@topos/ui` 的 rehype 链里，sanitize 之后、harden 之前识别「本地引用」（没有协议的
  路径），把它从 harden 手里拿出来，交给一个注入的「本地引用解析器」。`@topos/ui` 不认识
  工作区。
- `@topos/app` 在会话正文处注入解析器：判定路径是否落在当前工作区内；落在内的渲染成文件
  链接，点击打开右栏「工作区文件」页签并预览该文件；不在内的渲染为纯文本加原路径。
- harden 剩下的拦截（`javascript:`、`file:`、`data:` 链接等）改为 `text-only` 策略，界面上
  不再出现任何英文拦截指示。
- 宿主为「文件不存在」给出独立错误码，界面按码给三段式提示，不再透出含本机绝对路径的系统原文。

## 不做

- 不内联渲染工作区图片（理由见 design.md D5）。
- 本期不支持绝对路径、`file:` 协议指向工作区内的文件（理由见 design.md D3，列为待确认）。
- 不改外链的外观与打开路径。

## 影响范围

`@topos/ui`（Markdown 管线与一个新的上下文接口）、`@topos/app`（解析器、右栏打开入口、
错误文案）、`@topos/host`（工作区浏览的「不存在」错误码）。不涉及任何插件，不改协议。
