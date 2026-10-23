# 任务：产物的格式认定

## 实现（`@topos/plugin-artifact`）

- [x] Red：`sniff.ts` 的十一条（七种格式 + RIFF 第二段不对不认 + `%PDF-` 后面不是版本号不认 + 文本不认 + 短内容不越界）
- [x] Green：`artifact/sniff.ts`，**九条签名七种格式**（GIF 与 PDF 各两代文件头），容器格式只给 `mediaType`
- [x] Red：`naming.ts` 的十五条（媒体类型名字优先/内容兜底、补名的来源顺序、不可信后缀、版本号尾巴、隐藏文件）
- [x] Green：`artifact/naming.ts` 的 `inferMediaType` / `completeArtifactName` / `hasPlausibleExtension`
- [x] Green：`tools/artifact-naming.ts`——补名接到落点上的那一半（补完重新过闸、拒绝话术、`namingOf`）
- [x] Wire：`snapshotArtifact` 改用 `inferMediaType`——**显式发布与目录收录两条路一起生效**
- [x] Wire：`landArtifactFile` / `landSourceFile` 写盘前补名，补完**重新过一遍 `guardWritePath`**
- [x] Wire：`artifact_publish` 回执（补了说补成什么 / 补不出来说清后果 / 正常交付不出声）
- [x] Wire：`artifact_draft` 回执（只在补了名字时出声）
- [x] Wire：`name` 那一格的说明与 `prompts/62-artifacts.md`
- [x] 端到端用例：`test/artifact-extension-completion.test.ts`（10 条）+ 并入 `test/artifact/collect.test.ts` 一条（收录侧）
- [x] 更新 `test/artifact-name-schema.test.ts`：旧断言只钉「不会补」，与新契约反了

## 验证

- [x] `@topos/plugin-artifact`：**293 passed**。本次新增 37 条——`sniff` 11、`naming` 15、`artifact-extension-completion` 10、并入 `collect` 1。（**不写"改动前多少条"**：那个数只能靠回退基线跑一次才拿得准，本次没跑，写一个推算出来的数就是一句没对过的账。）
- [x] `@topos/core` 3196 passed、`@topos/cli` 1157 passed、`@topos/host` 1461 passed
- [x] `npx tsc --noEmit` 无输出；`npx eslint src test --ext .ts --max-warnings=0` 无输出

> host 那 6 条一开始红过，原因是新 worktree 没构建 dist（`@topos/plugin-automation/dist/node/delivery.js` 找不到），与本改动无关；`pnpm -r build` 之后全绿。

## 变异检验（`control/rules/tdd-workflow.md` 标准动作）

| 改坏哪一处                                                                | 红了几条           |
| ------------------------------------------------------------------------- | ------------------ |
| `completeArtifactName` 去掉「名字已带扩展名就不动」的提前返回（无条件补） | 4                  |
| `inferMediaType` 去掉内容兜底（只按名字）                                 | 3                  |
| `completeTarget` 补了名却不重解析落点（盘上写旧名、库里记新名）           | 4                  |
| `namingNote` 的「没有扩展名」分支返回空串                                 | 2                  |
| 分段写的中间态也参与补名                                                  | **0 → 补用例后 1** |
| `completeTarget` 手工拼出补全后的路径、**跳过那道闸**（路径仍算对）       | **0 → 补用例后 1** |
| `namingOf` 的 `missing` 改回「有没有点」                                  | **0 → 补用例后 1** |
| `extensionOf` 的 `dot <= 0` 改成 `dot < 0`                                | **0 → 补用例后 1** |

后四条如实记：**第一次跑都是一条不红**。

- 「中间态补名」：既有分段用例内容全是普通文本，嗅探认不出，变异体与正确实现行为一致。
- 「跳过那道闸」：spec 里写着 MUST，代码也确实过了闸，但**没有任何用例在守它**——路径算对时行为完全一样，只有落点是一条越界软链时才分得开。
- 「`missing` 判据」与「`dot <= 0`」：都是独立评审用变异实测出来的零防守。

正确反应不是放宽断言，是把断言挪到有区分力的那一层：分段用例的第一段改成以 `%PDF-1.7` 开头；补一条「补出来的名字是一条指向工作区外的软链」的用例；补一条「名字末尾是版本号」的端到端用例；`.gitignore` 那条改用有魔数的内容。

## 独立评审的处理（`control/rules/git-workflow.md` 推送前门禁）

评审结论无阻断项。四条应修 / 五条建议的处置：

- **A1 `missing` 假阴性（已修，第二轮又改了一次）**：`方案 v2.1` 的点后面是 `1`，旧判据把它读成"已经声明过格式了"，于是**既不补名、也不出声**——事故换个名字形态原样复活。修法是把两侧判据**刻意分开**（见 `design.md` D7），并加了端到端用例。
- **A2 「补名后重过闸」零防守（已修）**：补了越界软链用例，变异可杀。
- **A3 验证数字对不上账（已修）**：改成只写数得清的那一半，见上面「验证」。
- **B1 `contents` 路上的 ASCII 魔数误报（已收紧 + 已登记）**：PDF 签名从 `%PDF-` 收紧到 `%PDF-1.` / `%PDF-2.`；剩余风险与"文本一律不嗅探"这句话的准确表述，见 `design.md` D2 与「已知口子」。
- **B2 `.gitignore` 空断言（已修）**：改用有魔数的内容，如实断言 `.gitignore.png`。
- **B3 补名后被拒的话术（已修）**：拒绝里说明那个名字是工具补出来的，否则模型改不动一个它没写过的 `.png`。
- **B4 先覆盖写、后 `append` 会分裂成两个文件（已登记）**：见 `design.md`「已知口子」。
- **B5 `artifact-write.ts` 逼近行数上限（已修）**：补名那一族搬进 `tools/artifact-naming.ts`。
- 文档措辞（九条签名 vs 七种格式、MODIFIED 标题读反、「文本一律不嗅探」）已逐条改准。

### 复核（同一评审者看增量）又抓到两条，都已修

- **`missing` 的语义变了，而回执的措辞没跟上（应修）**：`missing` 从「格式答不出来」被换成「名字看不出格式」，于是 `方案 v2.1` + 一张 PNG 收到的是「格式无法从内容判定、预览不了」——**两句都是假的**，而同一句回执前半段刚报过 `image`。修法是给 `ArtifactNaming` 加一格 `detected`（内容认出来的类型），回执分三种情形说；并补了反向断言（那条用例此前杀不掉这个假话）。变异「把两种情形合成一句」→ 红 1 条。
- **`sniff.test.ts` 里有字面 NUL（应修）**：`'GIF89a\x01\x00'` 写成了字符串，两个原始字节让 `grep` / `rg` 整个文件搜不到东西（`control/rules/tdd-workflow.md` 的 Wire 自检正是靠 grep）。本仓 `.gitattributes` 里记着同一形态的复盘。改成 `Uint8Array`，`file` 现在报 `Unicode text`。
- 建议三条一并处理：`naming.ts` 里「真实扩展名没有纯数字的」这句绝对话改成取舍陈述（man page 的 `.1`、Lotus 的 `.123` 都是真扩展名）；补名被拒的话术去掉「.png 之外的扩展名」这种会误导的说法；本节上面回填了端到端用例那一行。

## 已知口子

逐条记在 `design.md` 的「已知口子」。
