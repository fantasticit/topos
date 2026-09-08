# 任务：产物的格式认定

## 实现（`@topos/plugin-artifact`）

- [x] Red：`sniff.ts` 的十条（七种格式 + RIFF 第二段不对不认 + 文本不认 + 短内容不越界）
- [x] Green：`artifact/sniff.ts`，魔数表七条，容器格式只给 `mediaType`
- [x] Red：`naming.ts` 的十二条（媒体类型名字优先/内容兜底、补名四条来源顺序、不可信来源后缀、隐藏文件）
- [x] Green：`artifact/naming.ts` 的 `inferMediaType` 与 `completeArtifactName`
- [x] Wire：`snapshotArtifact` 改用 `inferMediaType`——**显式发布与目录收录两条路一起生效**
- [x] Wire：`landArtifactFile` / `landSourceFile` 写盘前补名，补完**重新过一遍 `guardWritePath`**
- [x] Wire：`artifact_publish` 回执（补了说补成什么 / 补不出来说清后果 / 正常交付不出声）
- [x] Wire：`artifact_draft` 回执（只在补了名字时出声）
- [x] Wire：`name` 那一格的说明与 `prompts/62-artifacts.md`
- [x] 端到端用例：`test/artifact-extension-completion.test.ts`（8 条）+ 收录侧一条（`test/artifact/collect.test.ts`）
- [x] 更新 `test/artifact-name-schema.test.ts`：旧断言只钉「不会补」，与新契约反了

## 验证

- [x] `pnpm --filter @topos/plugin-artifact test`：287 passed（改动前 286，新增 21 条、并入既有文件 1 条）
- [x] `npx tsc --noEmit` 无输出
- [x] `npx eslint src test --ext .ts --max-warnings=0` 无输出

## 变异检验（`rules/tdd-workflow.md` 标准动作）

| 改坏哪一处                                                                | 红了几条           |
| ------------------------------------------------------------------------- | ------------------ |
| `completeArtifactName` 去掉「名字已带扩展名就不动」的提前返回（无条件补） | 4                  |
| `inferMediaType` 去掉内容兜底（只按名字）                                 | 3                  |
| `completeTarget` 补了名却不重解析落点（盘上写旧名、库里记新名）           | 4                  |
| `namingNote` 的「没有扩展名」分支返回空串                                 | 2                  |
| 分段写的中间态也参与补名                                                  | **0 → 补用例后 1** |

最后一条如实记：第一次跑**一条都没红**——既有的分段用例内容全是普通文本，嗅探认不出，变异体与正确实现行为一致。正确反应不是放宽断言，是把断言挪到有区分力的那一层：新用例让第一段以 `%PDF-` 开头，中间态一旦参与补名，落点与 `AppendLedger` 的键立刻分家（推导见 `design.md` D3）。

## 已知口子

逐条记在 `design.md` 的「已知口子」：分段写成的东西补不了名（D4）、魔数表只有七条、来源后缀采信是词法判断、界面侧未改（本来就不该改）。
