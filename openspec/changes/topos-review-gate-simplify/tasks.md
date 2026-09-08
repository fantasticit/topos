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

- [x] `tools/guard-push-review.test.ts` **34 条全绿**（main 上 37 条；净 −3：删 5 条、增 2 条）
- [x] 脚本 371 → 326 行；判据核心 9 行
- [x] `tools/` 五份用例全绿；`npx eslint tools/ --max-warnings=0`、`npx prettier --check` 改动文件：干净
- [x] **变异检验十处，全部被杀死**：去掉祖先判定（回到 main 的形状）→ 红 1；祖先判定方向反转 → 红 3；去掉 `--no-renames` → 红 5；判定不了改成放行 → 红 3；删掉 stderr 留声 → 红 2；退回整目录豁免 → 红 2；去掉 SHA 校验 → 红 1；两点改三点 → 红 1；diff 方向反转 → 红 1；`reviewStillValid` 放宽 → 红 3

## 连带

- [x] `rules/git-workflow.md` 两处描述对齐到新判据（含「判定不了」由两档改三档）
- [x] `topos-review-gate-scope/design.md` 顶部标注取代：**被取代的只是「怎么算出改了哪些文件」那一段**，豁免集 / `--no-renames` / 判定不了当没审过 / 放行留声 / 「提醒不是控制」全部原样生效；原文一字未删

## 已知口子

见 `design.md`。核心两条：线性档「加了又删」与「合并夹带后又删掉」现在放行（各有用例钉着）；refspec 的等价写法仍不覆盖，`chore/push-refspec-gate` 封存不合并。
