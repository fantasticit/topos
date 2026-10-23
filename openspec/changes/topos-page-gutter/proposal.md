# 页面四周那一圈留白收成一个来源

## 为什么

用户原话：「智能体页和知识库页的上下左右间距和我的文件页不一致，改为一致，写入规则。」

三页当时各吃各的：

| 页面     | 左右内边距                                        | 出处                                                            |
| -------- | ------------------------------------------------- | --------------------------------------------------------------- |
| 我的文件 | `--space-page-inline`（`clamp(28px, 4vw, 56px)`） | `layout.module.css` 的 `.body`（宿主那层正文容器）              |
| 知识库   | `--space-pane-inline`（20px）                     | `wiki-pane.module.css`，页面自己出（`SurfaceDefinition.flush`） |
| 智能体   | `34px`                                            | `collaboration-pane.module.css` 的 `.workbench`，写死           |

纵向同理：普通页的「窗口顶沿 → 页标题」是 `calc(26px + var(--titlebar-inset, 0px))`，
智能体页自己写 24px——差 2px，**而且那个写法里没有 `--titlebar-inset`，那一屏压根没给
macOS 红绿灯让位**。

**根因不是那三个数，是它们各有各的出处。** 第二格 token（`--space-pane-inline`）当初的
论证成立——知识库是张自带分栏的工作台，分隔线该拉到窗口两侧，外面再套一圈就是"框里
又一个框"。可**一条只在自己那一屏里成立的论证，撑不起一格全局 token**：token 的作用域
是整个产品，论证的作用域只有一屏。而机检一条都没拦住：既有守卫各盯一条特定声明
（`.ant-tabs-nav` 的 `margin-bottom`、标题带的 `padding-block`），
「又有人自己编了一个页边距」不在它们任何一条的射程里。

## 裁决（用户）

**三页统一吃 `--space-page-inline`，知识库放弃贴边。** 代价用户已知晓并接受：知识库那张
分栏表变窄（阅读区实测少 76px @1200 视口），几条分隔线不再拉到窗口两侧。

## 改什么

- 删掉 `--space-pane-inline`；`SurfaceDefinition.flush` 随之零消费者，连同宿主那三处
  （`.bodyFlush`、`pluginSurfaceFlush`、工作栏的 `[data-workbar-content-flush]` 分支）一并收掉。
- 新立 `--space-page-title-block`（`calc(26px + var(--titlebar-inset, 0px))`）：
  「窗口顶沿 → 页标题」两种页面（工作栏画标题的、`layout: 'workbench'` 自己画标题的）读同一格。
- 智能体页的 `24px 34px 0` 改成 `var(--space-page-title-block) var(--space-page-inline) 0`；
  窄档那条 `padding-inline: 16px` 的容器查询覆盖一并收掉（`clamp()` 与 `tokens.css` 的
  760px 那一档已经治了同一件事，两处各判一次边界上必然分岔）。
- 规则写进 `control/rules/ux-design-principles.md` §4.6。

## 不改什么

三页的**内容与栏内内边距**一个字不动。换的是谁出那一圈、出多少。
