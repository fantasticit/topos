## Why

用户把文件放进工作区的 `uploads/` 目录，回到输入框敲 `@`，**挑不到它**。他的原话是
「我明明放进去了」。

查下去比表面深一层：**`@` 的候选根本不是文件系统扫出来的。**

- `topos-app/src/ComposerDock.tsx` 取的是 `sessionFilesOf(library, currentSessionId)`；
- `topos-app/src/session-files.ts` 按 `item.sessionId === sessionId` 过滤；
- `topos-host/src/library-rpc.ts` 里每一行的 `sessionId` 来自 `entry.artifact.origin.sessionId`。

也就是说 library 的条目**全是产物（artifact）记录**。而 `topos-host/src/uploads.ts` 的
`saveUploadTo` 只做 `mkdir` + `writeFile`，**从不登记 artifact**——`uploads/` 这个目录在
整个仓库里只被写过，没有任何一处读过它。

于是有两个后果，**用户只报了第一个**：

1. 手动放进 `uploads/` 的文件没有产物记录 → 不在 library → `@` 看不见；
2. **通过界面上传的文件同样看不见**——上传那条路（`attachments.ts` 的 `uploadAsMention`）
   只是当场往输入框插了一枚芯片，事后再想 `@` 它一样挑不到。

`sessionId` 那道过滤是第二道门。**就算拆掉也不够**：文件压根不在 library 里。

这条缺陷推翻的是 `topos-library-mentions` 的一条既有裁决（「`@` 点选**当前会话文件**」，
以及 D3 里「file 的 id 是**产物 id**」）。那条裁决当初是对的——它要解决的问题是「`@`
文件菜单在，点选却不进文档」，候选来自哪里不是它当时要回答的问题。**它不够用的地方是
它从没设想过「用户自己往工作区里放东西」这条来路。**

## Intent

给 `@` 加**第二类候选**：「工作区文件」，直接扫 `<工作区根>/uploads/`。它与「本会话产物」
在同一张表里分组并列，**不受会话过滤**。

## Scope

- `@topos/host`：新增 `workspace.files` 控制面方法与 `workspace-files.ts`。
- `@topos/app`：候选合并、选择器分组与提示、按需拉取的 port。
- **不改协议事件形状，不动产物语义，不抬 `@topos/core` 主版本。**

## Approach

**方案 A（采纳）：新增一类候选，扫 `uploads/` 目录。**

**方案 B（否决）：上传时登记一件 artifact。** 两条理由：

1. **语义不对。** 产物是**模型的产出**，`uploads/` 是**用户给模型的输入**——这个区别
   在 `topos-host/src/skill-install-rpc.ts` 的「为什么不复用 `workspace.upload`」一节里
   已经表述过。把用户的输入登记成模型的产出，会让资料库、跨空间总览、`delivered` 对账
   三处同时开始说假话。
2. **它修不好缺陷的另一半。** 手动放进去的那些字节**没有经过上传路径**，没有任何一处
   会为它们写记录。方案 B 只能修用户没报的那一半，修不了他真正撞到的那一半。

## What Changes

- 宿主新增 `workspace.files`：列举 `uploads/`，递归子目录、不列符号链接、按修改时间
  倒序、截到上限并把 `truncated` 抬出去。
- 界面新增「工作区文件」分组，与「本会话产物」并列；**会话过滤只作用于后者**。
- 选择器新增四档提示：读取中 / 读不出来 / 已截断 / 有几份名字引用不了。
- 每次打开 `@` 选择器重新拉一次，不缓存。

## Capabilities

### New Capabilities

- （无）行为落在既有 `topos-desktop` 上。

### Modified Capabilities

- `topos-desktop`：`@` 候选由两类合成；工作区文件不受会话过滤。

## Impact

- 改 `packages/topos-app`、`packages/topos-host`。
- **非影响：协议事件、产物语义、`@topos/cli`、模型那一侧。** mention 形状与上传那条路
  逐字一致（`@file{uploads/…|文件名}`），而 mention 从不在服务端展开——详见 `design.md` D7。

## Non-goals

- 不做文件系统监视（那要引一条新接缝，而按需拉取够用）。
- 不给 `uploads/` 加写入能力、不做重命名或删除。
- **不修产物 mention 的 id 是不透明 id 这件事**（见 `design.md` 的已知口子）。
