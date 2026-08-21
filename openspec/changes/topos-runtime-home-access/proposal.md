## Why

`.topos`（运行时数据根）此前对模型**只读、且只开一个目录**：`runtimeReadableRoots(scope)` 硬编码返回 `[<ws>/sessions]`，`Read` 的 `scope: 'runtime'` 走它；`Write` / `Edit` 只认工作区边界，没有任何写路径。

那份只读是**一条写下来的裁决**（`scope/workspace.ts` 旧注释），理由两条：会话日志是审计链的根；且「不需要黑名单，因为这条路上根本没有写入」。

用户要求把写打开——原话是「.topos 要开放可写给模型，这样模型能写入新主题等」，同时「拒绝模型删除 .topos 中 sidecar、exe 等必要文件」。第一条理由（审计链）没有被推翻，第二条理由的前提没了：**一旦有写入，"不需要黑名单"就不再成立**。

本 change 记录这次推翻，以及换上去的那个形态。不写下来的话，下一个读到旧注释的人会以为「只读」仍是现行裁决。

## Intent

把 `.topos` 底下**由用户与模型共同拥有的那部分**（今天是主题目录）开放为可写，同时让运行时必需的落点在**构造期**就进不了可写清单。

## Scope

- core：`scope/runtime-access.ts`（判定的唯一真相来源）、`tools/fs-scope.ts`、`tools/guard.ts` 的 `assertRuntimeWriteAccess` / `guardRuntimeWritePath`、`composition/tools.ts` 的 `ToolSuiteConfig.runtimeWritableRoots`。
- host：`boundary.ts` 第三条（破坏性命令触碰必需路径 → 审批）、`run-driver.ts` 的接线。

## Approach

**不是黑名单，是两层。**

1. **主保护是结构性排除**：可写根是一份**列举**清单（今天只有主题目录），`bin` / `plugins` / `users` / `config.json` 从未被包含。漏一个不会让全线洞开——它们压根不在名单上。
2. **次保护是判定名单**：`runtimeCriticalReason(home, target)` 在**构造期**拒绝任何把必需落点圈进来的配置（相对路径、文件系统根、本身是必需目录、圈住了任一必需落点）。

判定只有一份实现，从 `@topos/core/deploy` 转出（不走根入口——`src/index.ts` 已顶到 `max-lines` 500，与 `./skills` / `./deploy` 同一先例）。宿主的边界表与工具面问的是同一个函数：宿主自己写一份的下场不报错，`.topos` 布局改一次两份判定安静分叉，而分叉的表现是某天一条 `rm` 把捆绑的 Node 删了，应用再也起不来。

拒绝时给**中文可读理由**，不是 permission denied：模型读不出"这个文件是运行时必需的"就会反复重试。

## What Changes

- 退役 `runtimeReadableRoots(scope)` 的单参数形态：可写根一律同时可读，否则覆盖前的「先读后写」永远过不了。
- `Write` / `Edit` 新增 `scope: 'runtime'`；`Read` 的 runtime 路也登记 ledger（否则改不动既有主题）。
- 顺带修一个多根引入的真 bug：`guardReadablePath` 对不存在的相对路径总是命中第一个根，改为优先挑真的存在的那个。
- `theme_list` 交出**读不出来的那些**（id + 具体哪一项不对）。开放裸写之后，模型绕开 `theme_save` 写出的 `theme.json` 不过校验，此前会被静默丢弃——盘上有文件、清单里没有它、没有任何一句话，而模型只会把同样的东西再写一遍。

## Capabilities

### Modified Capabilities

- `topos-core`：运行时数据根的读写边界；`ToolSuiteConfig` 多一个具体化点。
- `topos-host`：桌面边界表对破坏性命令多问一句。

## Impact

**这次改动扩大了模型的写入面。** 收益是用户要的能力（模型能自己配主题、读运行日志），代价是下面「已知口子」那几条——它们都不是实现疏漏，是这条路本身带来的，必须被看见。
