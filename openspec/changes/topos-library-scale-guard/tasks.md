# 任务：资料库的体量护栏

## UX 初稿与 spec

- [x] 屏 1 初稿（亮 / 暗）落在 `assets/`，设计源 `ux-01-truncation-notice.html` 随仓
- [x] `design.md` 与 `specs/topos-desktop/spec.md` 内嵌图片，标明屏号 / 版本 / 日期 / 状态
- [x] 交互约定与验收映射写在 `design.md`
- [ ] **未决**：初稿未经用户评审。这里只写「初稿已生成」，不冒充「用户已确认」

> **过程记录（如实）**：本次是**先出图再实现**，但**提交由调用方统一做**，
> 因此 `control/rules/ux-design-workflow.md` 要求的「初稿与 spec 单独成一个提交、先后由 git 历史
> 证明」这一条**本次证明不了**。这是流程上的实际状态，不是通过。

## 收录侧（`@topos/plugin-artifact`）

- [x] `src/artifact/collect-policy.ts`：忽略清单（两处常量 + 判据注释）、`COLLECT_ROUND_LIMIT`、通知文案
- [x] `collectOutputDir` 削候选 → 收满即停，返回 `CollectOutcome { collected, skipped }`
- [x] `register.ts` **Wire**：`skipped > 0` 时经 `config.events` 发 `topos.artifact.collect-limited`
- [x] 用例 `test/artifact/collect-policy.test.ts`（9 条）与 `test/collect-guard-wire.test.ts`（3 条）
- [x] 既有 6 处调用点随返回形状更新

## 宿主侧（`@topos/host`）

- [x] `optionalCount`：正整数校验，非法当场拒（不静默塌成一页空白）
- [x] `artifactQueryOf` 收 `limit`；`searchQueryOf` 把它摘掉再下发检索
- [x] `libraryPageOf`：全局按时间倒序 → 截断 → `{ items, total }`
- [x] `library-control.ts` **Wire**：`library.search-all` 回信封
- [x] 用例 `test/library-page-limit.test.ts`（5 条）；两处既有用例随信封更新

## 客户端（`@topos/app`）

- [x] `asLibraryPage`：信封与老 sidecar 的裸数组都认
- [x] `SESSION_LIBRARY_LIMIT = 200` / `LIBRARY_PAGE_LIMIT = 2000`，三处取数点各自带上
- [x] `LiveState.libraryOmitted`
- [x] `LibraryTruncationNotice`（两处共用一份）
- [x] **Wire**：`AppWorkspace → ConversationWorkspace → TranscriptPane` 与
      `AppWorkspace → WorkspaceRoutes → LibraryPane` 两条都接上了
- [x] `library-index.ts`：按标识查一条走表；两处重复的 `libraryItemOf` 收口
- [x] `sessionArtifactsOf` 那一遍线性扫描按「表 + 会话」记忆
- [x] 用例：`library-page.test.ts`（5）、`library-index.test.ts`（3）、`library-truncation.test.tsx`（7）

## 变异检验（实测记录）

| #   | 变异                                         | 红了几条 | 哪些                                                   |
| --- | -------------------------------------------- | -------- | ------------------------------------------------------ |
| 1   | `collectOutputDir` 的有效上限改成 `Infinity` | **4**    | 收满即停 3 条 + Wire 那条通知                          |
| 2   | 删掉忽略规则那一句 filter                    | **4**    | 忽略清单 2 条 + "剩下几份不算忽略掉的" + Wire 忽略那条 |
| 3   | `libraryPageOf` 无视 `limit`，恒回整份       | **3**    | 上限、最近优先、上限与会话同给                         |
| 4   | `LibraryTruncationNotice` 恒 `return null`   | **4**    | 两处交代各 2 条（含两条 Wire）                         |
| 5   | 索引改成"后到覆盖先到"                       | **1**    | 同标识先到优先                                         |

**全部五处改回后逐字节还原**（SHA-256 与基线相同，五个文件全对上）。

**杀不死的，如实说**：把 `COLLECT_ROUND_LIMIT` 从 500 改成别的**具体数字**（比如 800）
一条都杀不死——用例只钉「≥ 300」这个下界（`limit-default` 那条），不钉具体取值。
这是**有意的**：钉住 500 的用例会把一次正常的调参变成一片红，而那个数字的来路是
`design.md` 的 D3，属于裁决不属于断言。同理，`SESSION_LIBRARY_LIMIT` 与
`LIBRARY_PAGE_LIMIT` 的具体值也杀不死，用例守的是「这个参数真的进了线上请求」。

## 已知口子

- **存量那 61,090 条不清理**（裁决与既有出路见 `design.md` 的 D6）：索引仍是 40 MB，
  宿主每次列举仍要整份重放；只追加索引没有压缩能力，这是明知的欠账。
- **超限通知每轮都会说一次**（不做抑制，理由见 D3b）：用户一直不整理时会连出多条。
- **忽略清单只挡已知的那几类**：一棵没有任何忽略特征的大目录仍会撞上单轮上限，
  而那一道是"收满即停 + 通知"，不是"不收"。
- **「我的文件」的名称搜索仍只在拉回来的那 2000 行上做**：真正的服务端搜索是另一件事。
- **UX 初稿未经用户评审**（见上）。
