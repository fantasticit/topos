## Why

`topos-review-gate-scope`（PR #94）把推送门禁的判据从「HEAD SHA 相等」改成「代码树变没变」。**判据本身是对的，但它开出来的口子比它省下的 review 轮次还多。**

那份 change 的 `design.md` 自己记着：真正买到收益的核心只有约 15 行（`isNonCodePath` + 一句 `git diff`），其余（`git log` 腿、`--cc`、并集、去重）**全是放宽本身开出来的口子的补丁**——而每一块补丁都是被独立 review 用实测反例逼出来的：

| 补丁               | 它堵的洞                                            | 谁发现的 |
| ------------------ | --------------------------------------------------- | -------- |
| `--no-renames`     | `git mv src/x.ts control/rules/x.md` 只打印目标路径 | 第 2 轮  |
| `git log` 腿       | 「加了又删」在两棵树的差里等于没做                  | 第 3 轮  |
| `--cc`             | 合并提交自己那份改动 `git log` 默认不展开           | 第 4 轮  |
| 并集（撤了又恢复） | `merge -s ours` 撤销已审修复时 log 看不见           | 第 6 轮  |

**九轮审查，每一轮都找到一个真问题，其中四条是作者在修上一个问题时自己引入的。**

紧接着的 `topos-push-refspec-gate`（未合并）想补上「推另一条未审分支」那一格，三轮下来同样没有收敛——`--all` = `refs/*:refs/*` = `:` = `+:` 是同一件事的四种写法，每堵一个，下一轮就找到下一个同义词。那条路要求作者穷举 git 的 refspec 语义，做不到。

## Intent

**把判据收成一条能一句话说完、且边界能说清楚的规则**，用可控的覆盖面换掉不可控的补丁面。

## Approach

```
marker 必须是 HEAD 的祖先，且 git diff --no-renames marker..HEAD 全是豁免文件 —— 否则阻断。
```

`amend` / `rebase` / 非祖先历史**一律拒绝判定、直接要求重审**，不再试图从改写过的历史里推断「改了什么」。

## What Changes

- 删除 `logArgsFor`、`mergedFileList`、并集逻辑与祖先分档；`changedFilesSince` 变成「非祖先即 `null`」+ 一次 `git diff`。
- 保留：豁免集（`isNonCodePath` / `DOC_DIRS` / `DOC_EXTENSIONS`）、`--no-renames`、`isRecordedSha`、放行留声、「判定不了一律当没审过」。
- 随之**删掉**的用例：只有 `logArgsFor` / `mergedFileList` / `codeChangedFromDiff` 三个已删导出的纯函数用例。**端到端一条都没删。**
- **保留但翻转期望**的两条（变松的那两档，各一条）：「加了又删」与「合并里夹带、下一个合并又删掉」，阻断 → 放行，如实钉住代价。另有「合并夹带」改名为「留在树里」、仍然阻断，与它们成对钉边界。
- **新增**：改写到标记本身之后（标记非祖先）阻断。

## 这不是「纯增强」——权衡如实写在这里

| 情形                           | 现在（main）           | 简化后         |
| ------------------------------ | ---------------------- | -------------- |
| `amend` / `rebase` 之后        | **放行**（退回树对比） | **阻断**       |
| 线性档「加了又删」             | 阻断（log 腿）         | **放行**       |
| 合并夹带后又删掉（净变化为零） | 阻断（`--cc`）         | **放行**       |
| 合并夹带（留在树里）           | 阻断                   | 阻断           |
| `merge -s ours` 撤销已审修复   | 阻断                   | 阻断（树变了） |
| refspec 的等价写法             | 不覆盖                 | 不覆盖         |

两档变松、一档变严。**换来的是判据能一句话说完**，而那两档变松的共同点是：推上去的中间提交里有内容，但 HEAD 的树里没有——要拿到它得去翻中间提交。这道门禁本来就是「提醒，不是控制」（`topos-review-gate-scope/design.md` 开篇），这个交换与它的定位一致。

## Scope

- `tools/guard-push-review.mjs` 与它的用例。
- `control/rules/git-workflow.md` 与 `topos-review-gate-scope/design.md` 里描述旧判据的段落。
- 不动 `guard-git-branch.mjs`，不动产品代码，不改 `ALLOW_UNREVIEWED_PUSH`。

## Non-goals

- **不做 refspec 判定**：`chore/push-refspec-gate` 那条分支封存，不合并。简化之后「推另一条分支」仍不覆盖，如实登记；真要堵，正确的方向多半不是解析命令行。
- 不收回豁免集，不引入 CI。
