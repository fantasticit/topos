# 任务：把推送门禁的判据收成一条

## 实现（以删减为主）

- [x] Red：`amend` 之后必须阻断（此前放行）
- [x] Green：`changedFilesSince` 收成「非祖先即 `null`」+ 一次 `git diff`
- [x] 删除 `logArgsFor`、`mergedFileList`、并集与祖先分档；`--cc` 随 `logArgsFor` 一起消失
- [x] 保留：豁免集、`--no-renames`、`isRecordedSha`、放行留声、「判定不了一律当没审过」
- [x] 文件头「判定不了只有两档」改成三档（`amend` / `rebase` 现在是其中一档）

## 用例

- [x] 删掉随判据消失的：`logArgsFor` / `mergedFileList` 的纯函数用例、`merge -s ours`、合并夹带后又删掉
- [x] 新增：`amend` 之后阻断
- [x] **变松的两档改成如实断言 + 成对钉边界**：「先提交代码再删掉：放行（简化后的已知代价）」与「合并提交里夹带的代码留在树里：仍然阻断」

## 验证

- [x] `tools/guard-push-review.test.ts` **31 条全绿**（main 上 37 条；净 −6：纯删 7 条、纯增 1 条，另有 2 条原地翻转期望）
- [x] 脚本 371 → 311 行；判据核心 9 行
- [x] `tools/` 五份用例全绿；`npx eslint tools/ --max-warnings=0`、`npx prettier --check` 改动文件：干净
- [x] **变异检验十处，全部被杀死。记形态，不记条数**——

  | 把这一处改成                                                         | 结果 |
  | -------------------------------------------------------------------- | ---- |
  | 删掉 `merge-base --is-ancestor` 那道判定（回到 main 的形状）         | 杀死 |
  | `--is-ancestor` 的两个参数对调                                       | 杀死 |
  | `diffArgsFor` 里删掉 `--no-renames`                                  | 杀死 |
  | 主流程 `files === null ? null : …` 改成 `codeChangedIn(files ?? [])` | 杀死 |
  | 删掉 `process.stderr.write(notice)`                                  | 杀死 |
  | `isNonCodePath` 退回整目录前缀豁免                                   | 杀死 |
  | `isRecordedSha` 去掉 40 位十六进制校验                               | 杀死 |
  | `diffArgsFor` 的两点改三点                                           | 杀死 |
  | `diffArgsFor` 的方向反转成 `HEAD..标记`                              | 杀死 |
  | `reviewStillValid` 的 `=== false` 放宽成 `!== true`                  | 杀死 |

  **为什么不写红了几条**：同一处有多种改法，条数随改法而变——把 `--no-renames` 改成一个
  **无效选项**会让 `git diff` 整个失败、全线阻断（红 5，其中三条是误阻断），而**删掉**它
  才是这个开关真正的语义（红 3）。这张表上的数字被独立 review 抓到过**四次**，每次都是
  「抄了上一版」或「变异构造与描述不符」。记形态可复跑、可证伪；记条数只是给下一个人
  一个对不上的数。

## 连带

- [x] `rules/git-workflow.md` 两处描述对齐到新判据（含「判定不了」由两档改三档）
- [x] `topos-review-gate-scope/design.md` 顶部标注取代：**被取代的只是「怎么算出改了哪些文件」那一段**，豁免集 / `--no-renames` / 判定不了当没审过 / 放行留声 / 「提醒不是控制」全部原样生效；原文一字未删

## 第一轮独立 review 的处理

- [x] **Major**：`changedFilesSince` 的 JSDoc 还是旧判据的说明，**方向还是反的**（说线性档挡得住「加了又删」，现在正相反），`null` 成因也漏了本次新增的「非祖先」。我在本文件里勾了「两档改三档」却只改了文件头——同一个函数的 JSDoc 没跟上
- [x] **Major**：旧 change 顶部的「被取代」标注**划漏两条活句子**：D2 的「`amend` 与 `rebase` 不属于判定不了」（现在正相反）、已知口子里「`amend`/`rebase` 那一档挡不住加了又删」（方向整个反）。banner 扩到四处
- [x] Minor：「`amend` / `rebase` 之后一律重审」是**绝对化表述**——改写标记**之后**的提交时标记仍是祖先，走正常判定并可能放行（reviewer 实测）。改成按「标记还是不是祖先」说；**第一版只改了三处、漏了三处**（`rules` 的第二处、测试注释、`proposal`），第二轮 review 用 grep 全扫出来才补齐
- [x] Minor：删掉并集时代的 `join('\n')` → split 往返，连同只为它存在的 `codeChangedFromDiff`；测试注释里那套「`git log` 会为每个提交各打印一次、所以要去重」的死机制一并清掉
- [x] Minor：变异表数字按最终 HEAD 整表重跑改对

## 已知口子

见 `design.md`。核心两条：线性档「加了又删」与「合并夹带后又删掉」现在放行（各有用例钉着）；refspec 的等价写法仍不覆盖，`chore/push-refspec-gate` 封存不合并。
