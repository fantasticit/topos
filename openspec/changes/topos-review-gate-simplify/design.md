# 设计：把推送门禁的判据收成一条

## D1. 判据

```
marker 必须是 HEAD 的祖先，且 git diff --no-renames marker..HEAD 全是豁免文件 —— 否则阻断。
```

实现是九行：

```js
function changedFilesSince(markerSha, globalArgs = []) {
  if (!isRecordedSha(markerSha)) return null;
  if (!gitSucceeds(['merge-base', '--is-ancestor', markerSha, 'HEAD'], globalArgs)) return null;
  const out = gitOutput(diffArgsFor(markerSha), globalArgs);
  return out === null ? null : out.split('\n').filter((line) => line.length > 0);
}
```

`amend` / `rebase` / 非祖先历史落进第二个 `return null`，与「标记非法」「提交被回收」走同一条路：**判定不了一律当没审过**。

## D2. 为什么不再从改写过的历史里推断

`topos-review-gate-scope` 的判据在 `amend` / `rebase` 档退回「两棵树的差」，而树差天然只看得见净变化。为了从这份残缺信息里把「碰过什么」推出来，那份 change 依次叠了四块补丁，**每一块都是被独立 review 用实测反例逼出来的**：

| 补丁               | 它堵的洞                                  | 轮次 |
| ------------------ | ----------------------------------------- | ---- |
| `--no-renames`     | 改名只打印目标路径                        | 2    |
| `git log` 腿       | 「加了又删」在树差里等于没做              | 3    |
| `--cc`             | 合并提交自己那份改动 `git log` 默认不展开 | 4    |
| 并集（撤了又恢复） | `merge -s ours` 撤销已审修复时 log 看不见 | 6    |

九轮审查每轮都找到一个真问题，**其中四条是作者在修上一个问题时自己引入的**。这不是「再仔细一点」能解决的：判据要求作者穷举 git 在改写历史后还能怎样表达「变化」，而那个集合作者列不全。

紧接着的 `topos-push-refspec-gate` 是同一个形状的第二次：三轮下来 `--all` / `refs/*:refs/*` / `:` / `+:` 一个个被找出来，同样没收敛。那条分支**封存不合并**。

**收成一条判据之后这一整族问题消失**，因为不再有「从残缺信息里推断」这个动作。

## D3. 权衡如实写在这里——不是纯增强

| 情形                           | `topos-review-gate-scope` | 本 change                   |
| ------------------------------ | ------------------------- | --------------------------- |
| `amend` / `rebase` 之后        | 放行（退回树对比）        | **阻断**                    |
| 线性档「加了又删」             | 阻断（log 腿）            | **放行**                    |
| 合并夹带后又删掉（净变化为零） | 阻断（`--cc`）            | **放行**                    |
| 合并夹带、留在树里             | 阻断                      | 阻断                        |
| `merge -s ours` 撤销已审修复   | 阻断                      | 阻断（树变了）              |
| 改名把代码搬进 `rules/`        | 阻断                      | 阻断（`--no-renames` 保留） |
| refspec 的等价写法             | 不覆盖                    | 不覆盖                      |

**两档变松、一档变严。** 变松的两档共同点是「内容只在中间提交里，`HEAD` 的树里没有」——要拿到它得去翻中间提交。这道门禁的定位本来就是**提醒，不是控制**（`topos-review-gate-scope/design.md` 开篇），这个交换与定位一致。

变严的那一档（`amend` / `rebase` 后重审）恰恰是「你要推的东西真的变了」的情形，多审一轮不冤。

## D4. 变松的两档写成用例，不只写进文档

`先提交代码再删掉：放行（简化后的已知代价）` 与 `合并提交里夹带的代码留在树里：仍然阻断` 成对存在：前者钉住代价、后者钉住边界（区别只在「有没有被后来的提交删掉」）。

只写进「已知口子」的话，哪天判据变回去、这一档跟着变，没有任何东西会响。

## 已知口子

- **线性档的「加了又删」与「合并夹带后又删掉」放行**（D3，有用例钉着）。
- **refspec 的等价写法不覆盖**：`git push origin 另一条分支` / `--all` / `refs/*:refs/*` / `:` / `+:` 都只按 `HEAD` 判。`chore/push-refspec-gate` 那条分支实现过按 refspec 判定，三轮 review 没收敛，封存不合并；真要堵，正确的方向多半不是解析命令行。
- **解析器认不出的几种写法**（括号子 shell、`bash -c`、`GIT_DIR=` 前缀、管道下游的 `-n`、一段里的第二个 git、`cd` 相对路径、同一条命令里「先改状态再推送」）——全在 `topos-review-gate-scope/design.md` 那张表上，本 change 未动 `guard-git-branch.mjs`。
- **治理这道门禁的文件本身在豁免集里**：审查通过后可以改 `rules/` 与 `AGENTS.md` 再推。同上，未变。
