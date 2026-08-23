/**
 * **沙箱根落到盘上**——每一次打开工作空间都要保证，不是只在新建那一刻。
 *
 * `workspace.scope.root` 有两个身份：agent 可写的那片目录，以及**每一个子进程的
 * 工作目录**。后者才是这条不变式的分量所在。
 *
 * ## 目录不存在时，错误信息在骗人
 *
 * Node 的 `spawn` 在 cwd 不存在时报的是 `ENOENT`，而 `error.path` 指向**可执行
 * 文件**。于是命令工具报出「进程未能启动：spawn /usr/bin/env ENOENT」，查找报出
 * 「查找进程未能启动：spawn /usr/bin/find ENOENT」——两句都在说这台机器上没有
 * `env` / `find`，而那两个文件就在原地好好待着。
 *
 * 代价还不止一句错话：`launch-failed` 的失败分类是 `never-ran`，也就是**终止整轮**
 * （对这一类失败，继续问模型确实没有意义）。用户看见的是"刚说一句话就整轮停了"，
 * 手上拿着的是一条指向错误方向的线索。实测撞到的原话是「工具 Bash 的调用 …
 * 根本没有执行（launch-failed）」，而那个工作空间只是从没有谁往它的 `files/` 里
 * 写过东西，目录因此一直没被顺带建出来。
 *
 * ## 为什么在**打开**时补，而不是只在**新建**时
 *
 * 新建那一刻建一次，只覆盖了工作空间的第一天。此后每次启动走的都是打开那条路，
 * 而这三种情形再普通不过：工作空间建于加上这句之前、用户在文件管理器里把那个
 * 文件夹删了或挪走了、落点在一块没挂上的外部卷上。命令行早就是这么做的——
 * 它在**每次开跑之前**补（`runtime.ts` 与 `repl-session.ts` 各一处），不在建的时候。
 *
 * ## 为什么是宿主的活，不是 `@topos/core` 的
 *
 * 运行时不直接写 `AGENT_HOME`（core 的 design D4）；沙箱根是**部署方**承诺给 agent
 * 的那个目录，承诺的人负责把它变出来。`createWorkspaceScope` 因此明说"`files`
 * 目录尚未创建也能用"——它只解析路径。
 *
 * ## 一定要在**打开之后**
 *
 * 打开那一步会拒绝把日志圈进可写范围的落点（`createWorkspaceScope` 的边界校验）。
 * 反过来先建的话，一个注定被拒的路径会先在盘上留下一个空目录——用户看得到它，
 * 却怎么也打不开那个工作空间。
 */
import { mkdir } from 'node:fs/promises';

import type { WorkspaceContext } from '@topos/core';

/** 新建工作空间时用：**建不出来就是没建成**，用户正等着这个结果，不许咽。 */
export async function ensureSandboxRoot(workspace: WorkspaceContext): Promise<void> {
  await mkdir(workspace.scope.root, { recursive: true });
}

/**
 * 打开已有工作空间时用：**补得上就补，补不上照常打开**。
 *
 * 这里与新建那一处的区别不是疏忽，是两件不同的事。会话日志、清单、产物索引全都
 * 住在 AGENT_HOME 下，**一条也不依赖沙箱根**——落点被占住、权限不够、所在卷没挂
 * 上的时候，这个工作空间仍然列得出、进得去、看得了历史，只是跑不了命令。
 *
 * 而 `listWorkspaces` 是挨个打开的：让失败往外抛，**一个坏掉的工作空间会让用户
 * 一个都看不见**。那比不补更糟，而补齐失败之后的处境与不补**完全相同**——
 * 一次机会性的修补不该有能力让局面变差。
 *
 * **咽掉这个错确实丢了线索**（这一层没有事件出口可报），补不上时症状原样保留：
 * 用户第一次跑命令仍会撞上那句 `launch-failed`。
 *
 * 这句话此前写的是「那条路上的话指向的是同一件事」，那是**错的**，得如实记一笔：
 * `launch-failed` 与 `sandbox-unavailable` 共用同一个运行错误码
 * （`TOOL_EXECUTION_IMPOSSIBLE`，循环对 never-ran 一族只有这一个码），而 `run-driver.ts`
 * 当初只按那个码分流，于是 cwd 没了的时候转录里弹出的是「macOS 上走的是 seatbelt……」
 * ——一个字都没提工作目录。那正是本文件开头痛斥的那类指错方向的线索。
 *
 * 现在分流按 `tool.finished` 上的工具错误码走（`run-remedy.ts` → `@topos/doctor` 的
 * `tool-launch-failed` 那一档），说的确实是工作目录。**但那仍是一句事后的话**：
 * 它出现在整轮已经终止之后，代价是用户白白花掉了一次运行。
 */
export async function restoreSandboxRoot(workspace: WorkspaceContext): Promise<void> {
  await mkdir(workspace.scope.root, { recursive: true }).catch(() => undefined);
}
