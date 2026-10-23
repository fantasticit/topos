# 诊断 · 外部 Agent 改的文件回显不到对话里（「不在本次任务目录中」）

**症状**（用户转录原文，两行连着出现）：

```
⚠ 文件预览未生成：Error: 外部执行引用的文件不在本次任务目录中。
✎ 编辑文件 ⌄
⚠ 文件预览未生成：Error: 外部执行引用的文件不在本次任务目录中。
```

结果是**外部 Agent 改的每一个文件都没有产物、没有预览**，用户无法在对话里看到改动。

## 一、报错从哪一行抛出

`packages/topos-host/src/external-output-files.ts`，`publishExternalFile()` 的开头：

```ts
const root = await realpath(task.directory.cwd);
const target = await realpath(path.resolve(root, file));
const relative = path.relative(root, target);
if (
  !relative ||
  relative.startsWith(`..${path.sep}`) ||
  relative === '..' ||
  path.isAbsolute(relative)
) {
  throw new Error('外部执行引用的文件不在本次任务目录中。');
}
```

调用方是 `packages/topos-host/src/external-presentation.ts` 的 `files()`（`presentationIo` 内），
它对每个候选路径调一次 `publishExternalFile`，抛错就落一条
`{ type: 'notice', level: 'warn', message: \`文件预览未生成：${String(error)}\` }`。
`String(error)`把`Error:` 前缀原样带给了用户，这是文案层的第二个缺陷（见第五节）。

候选路径有**两个来源**，provenance 完全不同：

| 来源                      | 产生处                                                        | 性质                                                                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `projected.files`         | `presentation.ts` 的 `createProviderPresentation().observe()` | **只来自写类工具且执行成功**：Claude 的 `Write`/`Edit`/`MultiEdit` 的 `file_path`、Codex 的 `fileChange`（非 delete）、Gemini 的 `write_file`/`replace`。是「Agent 确实写过这个文件」的证据。 |
| `externalFilePaths(body)` | `file-message.ts`，正则扫模型正文里的 Markdown 链接           | **模型自己写的字**。一句 `[看这里](/Users/x/.ssh/id_rsa)` 就能造出一条候选。                                                                                                                  |

现有实现对两者一视同仁，用同一条「必须在 `task.directory.cwd` 之下」的判据挡住。

## 二、判据成立/不成立的输入档位

`task.directory` 由 `packages/topos-plugin-external-agent/src/node/workspace.ts` 的 `prepare()` 决定，三档：

1. **非 Git 目录** → `{ project: P, cwd: P }`；
2. **Git 仓库但没有 HEAD（零提交）** → `{ project: P, cwd: P }`（本会话新加的降级档）；
3. **正常 Git 仓库** → `{ project: P, cwd: <worktree>/<relativeProject>, git: {...} }`。

**判据本身在三档下都是自洽的**——`publishExternalFile` 读的是 `task.directory.cwd`，
第 2 档下它就是原目录，并没有"仍按隔离目录写"。

> 一开始的假说是「原地执行那一档漏改了判据」。**这条假说被数据证伪**（见第三节）：
> `cwd` 在原地档下取值正确，坏的是判据的**宽度**——它是一个目录，而任务被授权的范围不是。

真正决定"够得着哪儿"的是另外两格：

- `ExternalTask.permission`（今天只有 `'unrestricted-task'` 一个值）——授权对话框原文：
  「执行权限：本任务完全访问。……**工作目录与工作树不构成强制沙箱**。」
- `ExternalTask.access`（`ports.ts` 的 `ExternalAccess`）：`level: 'read-only' | 'workspace-write' | 'full'`
  外加 `extraDirs`——「工作目录之外还够得着哪些目录」，团队成员那条路正是靠它。
  **不给即最宽档**（`ports.ts` 与 `task-types.ts` 都写着「不给即完全放行」）。

于是判据在这两档下**必然不成立**：

- `access.extraDirs` 里的目录：用户授权了，`cwd` 判据一个都不认；
- `access` 不给 / `level: 'full'`：用户在授权框里点了「本任务完全访问」，
  Agent 在任何目录里写的东西，`cwd` 判据一个都不认。

## 三、证据

真实数据（只读）：`/Users/zhaoxu/.topos/`。

**任务记录** `topos.external-agent/users/k-local/tasks/2a76591b-1d1b-4ac3-a160-8b4292fbf2bc.json`：

```json
{
  "workspaceId": "custw",
  "directory": {
    "project": "/Users/zhaoxu/Documents/custw",
    "cwd": "/Users/zhaoxu/Documents/custw"
  },
  "permission": "unrestricted-task",
  "profile": { "provider": "claude", "name": "Claude Code" },
  "status": "completed"
}
```

- `directory` **没有 `git` 字段**，且 `project === cwd` → 走的是第 2 档。
  实测复核：`git -C /Users/zhaoxu/Documents/custw rev-parse --show-toplevel` 退出 0（是仓库），
  `git -C ... rev-parse --verify --quiet HEAD` 无输出（**零提交**）。与第 2 档逐字吻合。
- **`access` 字段不存在** → 最宽档（完全放行）。

**会话日志** `users/local/workspaces/custw/sessions/fe059e27-…--external-5a0c95c0-…/events-00000.jsonl`
（`topos.external-agent.frame` 帧统计）：

| 项                                  | 值    |
| ----------------------------------- | ----- |
| `tool.started`                      | 90    |
| 其中 `kind: "write"` 的去重目标文件 | 8     |
| `notice`（全部是本条警告）          | 24    |
| `artifact.published`                | **0** |

8 个写目标**全部**在 `/Users/zhaoxu/Documents/code/nslide/packages/sdk/…` 之下，例如
`…/src/canvas-renderer/paint/three-d-camera.ts`（写 8 次）、
`…/src/canvas-renderer/shape-cache.ts`（写 2 次）。

`seq 1155` 的 `tool.started` 入参 `file_path` 就是
`/Users/zhaoxu/Documents/code/nslide/packages/sdk/src/canvas-renderer/shape-cache.ts`，
下一帧 `tool.progress` 是 Claude 的成功回执，再下一帧（`seq 1158`）就是这条警告。

**结论（逐字可核）**：`path.relative('/Users/zhaoxu/Documents/custw',
'/Users/zhaoxu/Documents/code/nslide/…')` 以 `../` 开头 → 判据判否 → 抛错。
用户让这位 Agent 去改的是**另一个仓库**，而他在授权框里点的是「本任务完全访问」。
24 条警告、0 件产物，与「每个写目标都被判否」完全对上。

## 四、根因（一句话）

**认领判据的宽度 ≠ 任务被授权的宽度。**
`publishExternalFile` 把「可预览」钉死在单个 `task.directory.cwd` 上，
而任务的授权范围由 `permission` + `access.level` + `access.extraDirs` 三格共同决定，
其中两格（`extraDirs`、`full`/缺省档）根本没有参与这条判据。
任何在授权范围内、但落在 `cwd` 之外的写入，都被判成"不在本次任务目录中"。

这一条**与隔离档无关**：正常 Git 仓库那一档里，Agent 如果被授权去改 `extraDirs` 里的另一个目录，
同样一条都回显不出来。原地执行那一档只是让它在最常见的用法上必然触发。

## 五、附带缺陷（同一条链上，一并记）

1. **文案把内部判据吐给用户**。`文件预览未生成：Error: 外部执行引用的文件不在本次任务目录中。`
   —— `Error:` 是 `String(error)` 的产物；「本次任务目录」是内部概念，用户手上没有这个词，
   读完不知道下一步该做什么。按 `control/rules/user-facing-copy.md` 三段式重写。
2. **一个文件写 8 次就报 8 条警告**。`files()` 每次调用都新落一条 notice，不去重。
3. **正文里提到的路径与真写过的文件同权**。放宽认领范围时若不区分 provenance，
   等于让模型只要在正文里写一个 Markdown 链接，就能把机器上任意文件抄进工作区产物库。
   修复必须保留这条区分（见 `topos-team-external-convergence/design.md` D3 的同类顾虑）。

## 六、修复方向（判据，不是实现细节）

认领范围 = **任务被授权的目录集合**，而不是单个 `cwd`：

- 根集合 = `task.directory.cwd` ∪ `task.directory.project` ∪ `task.access.extraDirs`；
- `access` 缺省或 `level: 'full'`（用户点过「本任务完全访问」）时，**写类工具证据**的路径不再受根集合约束；
- **正文里扫出来的路径永远只在根集合内认领**，一格都不放宽。

**更正（独立评审指出，属实）：执行授权没有放宽，但认领范围放宽了——两件事不是一回事。**

- **执行授权**（外部程序能读写什么）由 `--permission-mode` 与沙箱档位决定，本次一字未动。
- **认领范围**（哪些文件会被抄进工作区产物库）确实放宽了：旧实现只认
  `realpath(task.directory.cwd)` 一个目录、越界一律拒绝；现在是根集合**外加**
  完全访问档下写类工具证据的任意路径。而 `@` 直接指派那条路不传 `access`，
  `unrestricted` 在那里**恒为真**。

后果不是"它能动的东西变多了"，而是**跨信任域的搬运**：被认领的文件进 `BlobStore`、
上转录、进「我的文件」，并因此对后续会话的主模型（`artifact_search` / `artifact_read`）
与 `connector_send` 可见。Agent 在完全放开档下改一次 `~/.ssh/config`，那份文件就自动进库了——
这在旧实现下不会发生。

仍然守住的那一条：**正文里扫出来的路径永远只在根集合内认领**，放宽只发生在
`write` 这一档，也就是协议事实，不是模型的说辞。

**这一格是否该保持现状，是用户的裁决**；本次只把措辞改成如实的。
