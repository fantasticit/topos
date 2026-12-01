# 诊断：图片没进对话流，反而发去了微信

用户原话：

> 我想看图片，对话消息看不到，它反而给我发到了微信，这也是不对，我根本在对话历史预览不到文件。

现场是会话 `fe059e27-e9b1-41d7-ae15-ff530b48a033`（工作区 `<user>`）第 7463–7491 号事件那一轮。
**两个毛病根因不同，分两节写。**

本文所有结论都由真实日志与真实渲染跑出来，证据逐条附在原地。
**两个先立后破的假设写在最后一节**——它们都被实验证伪了，留着是为了让下一个人别再走一遍。

---

## 事实台账（先把这一轮到底发生了什么摆清楚）

`~/.topos/users/local/workspaces/<user>/sessions/fe059e27-.../events-00000.jsonl`：

| seq  | 事件                           | 内容                                                                               |
| ---- | ------------------------------ | ---------------------------------------------------------------------------------- |
| 7463 | `user.message`                 | 「把真机图片发给我看看看」                                                         |
| 7467 | `tool.result` Bash             | 四张 PNG 都在，2342×1318，1.3–1.9 MB                                               |
| 7476 | `tool.result` `connector_send` | **失败**：「附件未发送。请确认文件位于当前工作区……」（target `ece2bd…`，相对路径） |
| 7480 | `tool.result` `connector_send` | **失败**：同一句话（target `ece2bd…`，绝对路径，单张）                             |
| 7484 | `tool.result` `connector_send` | **成功**：target `f1767a…`，`{"state":"pending"}`                                  |
| 7488 | `tool.result` `connector_send` | **成功**：其余三张，`{"state":"accepted"}`                                         |
| 7489 | `assistant.message`            | 「四张真机截图已经发过去了」                                                       |
| 7491 | `run.settled`                  | `runId = 86f25ee0-c4d2-4e75-a470-c0299076323b`                                     |

`~/.topos/users/local/workspaces/<user>/library/index/events-00000.jsonl` 第 61177–61180 条：

```json
{
  "op": "publish",
  "artifact": {
    "id": "9fb86d6b2db240559dd4587fb840e8e9",
    "origin": { "sessionId": "fe059e27-…", "runId": "86f25ee0-…", "via": "output-dir" },
    "name": "nslide-e2e-shots/page-99.png",
    "kind": "image",
    "mediaType": "image/png",
    "bytes": 1921492,
    "createdAt": 1789038802110
  }
}
```

**四张图全都入库了**，`via: output-dir`（轮次末收录器），归属这一轮的 `runId`，
时间戳 1789038802 夹在最后一次 `connector_send`（…783）与 `run.settled`（…815）之间。

> **本会话新加的收录忽略规则与单轮上限没有误伤。**
> `COLLECT_IGNORED_DIRS` / `COLLECT_IGNORED_NAMES` 里没有一项命中 `out/nslide-e2e-shots/`；
> 这一轮只发布 4 份，离 `COLLECT_ROUND_LIMIT = 500` 差两个数量级。这条先排除掉。

盘上四个文件也都在：`~/Documents/<user>/out/nslide-e2e-shots/{page-52,page-99,page-99-selected,page-100}.png`。

---

## 毛病一：交付通道选错——**工具面里根本没有「贴进对话」这一格**

### 结论

**这不是模型的判断失误，是工具面与提示词共同把它推过去的。** 三条证据叠起来，
模型手上没有第二个选项：

**（1）唯一一个把「把文件交给人」写进描述的工具，是 `connector_send`。**
`packages/topos-host/src/connectors/tools.ts:20-23`：

> 向已经绑定的消息会话发送文字或工作区文件。最终文字答复会自动回传当前会话，普通回复无需调用本工具。
> 本工具用于主动发送消息或文件。……可用目标：`[{...}]`

「最终文字答复会自动回传当前会话」这句**只覆盖文字**。**文件走哪条路，全仓没有任何一处告诉过模型。**

**（2）`artifact_publish` 事实上就是「贴进对话」那条路，但它的描述里一个字都没提。**
桌面端的转录确实会为每一件 `artifact.published` 画出一行内嵌文件卡
（`ArtifactShelf.tsx` → `InlineFilePreview.tsx`，图片档已支持）。而工具描述
（`packages/topos-plugin-artifact/src/tools/artifact-publish.ts:167-177`）只说：

> 工具把内容写进工作区的交付目录、同时存进工作区资料库。……后续会话也能检索并取回。

「交付目录」「资料库」「后续会话」——**没有一句是「用户会在这次对话里当场看到它」**。
`artifact_draft` 的描述（`artifact-draft.ts:44-48`）更是反向强化：「用户也不会在**成果**里看到它」，
说的仍是资料库那一栏，不是对话。

**（3）内置提示词把对话流明确降了级。**
`packages/topos-core/prompts/00-identity.md:10`：

> 结论与交付物要落到工作区或产物里，**不能只写在对话中**。

`packages/topos-plugin-artifact/prompts/62-artifacts.md` 整节讲交付，落点是
「交付目录 / 资料库 / 界面」，**没有「对话流」三个字**。
`packages/*/prompts/*.md` 里**没有任何一节挂在 `connectors` 上**——
模型关于连接器的全部知识，就是上面那一行 description。

### 模型当时的推理原文（seq 7468 / 7473 的 `reasoning`）

> "For FILES, connector_send is needed."
> "Given ambiguity, the risk: sending to the wrong target = leaking to a different chat."

它**察觉到了风险，找不到第二条路**。这正是工具面缺一格的形态。

### 附带的三处放大器（各自独立成立，都不是根因）

- **`connector_send` 在桌面端的普通会话里也会进工具面。**
  `packages/topos-host/src/run-host-tools.ts:73-75` 只看能力块开关，
  工作区里但凡还留着一条 binding，这颗工具就在模型手上。
- **「当前会话是哪个 target」明明算得出来，却没交给模型。**
  `Binding` 带 `sessionId`（`packages/topos-plugin-assistant-channels/src/types.ts:131-136`），
  `connectorTools` 也拿到了 `sessionId`（`tools.ts:12`），
  但 description 只 `map` 出 `{id, conversation, group}`（`tools.ts:23`）——**`sessionId` 被丢掉了**。
  于是模型看到三个不透明的 hex，其中两个 `conversation` 一模一样，只能猜。
  （`tools.ts:40-45` 的 `sameRecipient` 会在后台把猜错的那个悄悄换成同一收件人下属于当前会话的那条，
  所以「分不清」这件事本身从来没浮到水面上过。）
- **附件失败的真原因被 bare catch 吃掉了。**
  `tools.ts:66-72` 是 `catch {}`，五种截然不同的失败
  （越界路径 / 文件不存在 / 超 100 MB / 连接器不支持该类型 / 对象库写入失败，
  见 `packages/topos-host/src/connectors/files.ts:41-68`）**全部塌成同一句话**。
  seq 7476 与 7480 那两次失败因此无法定因，模型只能靠换目标去试——
  它试出来的「第二通道通了」是运气，不是诊断。

---

## 毛病二：对话里预览不到文件——**折叠行不按名字判类型**

### 结论

产物行**在**，位置**也对**（两个更省事的假设都被证伪了，见最后一节）。真正断掉的是这一步：

**`previewModeOf` 认不出图片扩展名，于是一张 `page-99.png` 在取回内容之前被判成 `degraded`。**

`packages/topos-app/src/features/library/model/library-preview.ts` 的 `filenameModeOf`
只有 `MARKDOWN_EXTENSIONS`、`TEXT_EXTENSIONS`、HTML 三档，**一个图片扩展名都没有**。
而内嵌文件卡的档位是这么算的（`InlineFilePreview.tsx`）：

```ts
const mode = previewModeOf(shown?.mediaType ?? '', props.name);
```

折叠态 `shown === null`，媒体类型是空串，只剩名字可依据——名字这条路认不出 `.png`，
于是 `iconOf(mode)` 走到 `degraded` 那一档，画出的是**问号图标**（`FileQuestion`）。

用户看到的是四行「不知道是什么的文件」，没有缩略、没有类型、点开才知道是图。
对一个刚说完「把真机图片发给我看看看」的人，这就是「预览不到文件」。

### 同一条根因的另一面：展开再收起回不到原样

`mode` 依赖 `shown`，而 `shown` 依赖「内容取没取回来」——**同一个文件在两个时刻长得不一样**：

| 时刻       | `shown?.mediaType` | `mode`     | 图标 |
| ---------- | ------------------ | ---------- | ---- |
| 初次折叠   | `''`               | `degraded` | 问号 |
| 展开后收起 | `'image/png'`      | `image`    | 图片 |

这被一条断言逮住了：折叠态的 `outerHTML` 在展开前后不一致，差异正是
`lucide-file-question` → `lucide-file-image`（用例：
`packages/topos-app/test/features/conversation/ui/inline-file-echo.test.tsx`
「收起之后正文不再留在布局里，整张卡的结构与展开前逐字节一致」）。

### 还有一层：内容自称未知类型时图画不出来

`LibraryPreviewBody` 把媒体类型直接拼进 `data:` URL：

```tsx
src={`data:${props.item.mediaType};base64,${props.item.bytes}`}
```

取回的内容若自称 `application/octet-stream`，得到的是一张**永远画不出来的图**——
而文件名早就说了它是什么。

---

## 毛病二的设计缺口（不是 bug，是这一屏本来就没设计过）

即使上面两条都修好，**图片在转录里仍然只是一行文件名，必须点一次才看得到**。
用户要的是「看图片」，让他先点一次才看得到，是失败的设计。

现成件盘过一遍：

- `InlineFilePreview`（`.../transcript/InlineFilePreview.tsx`）——有图片档，但**默认折叠**，正文点开才取。
- `LibraryPreviewBody`（`.../library/ui/LibraryPreviewBody.tsx`）——「我的文件」那一份预览正文，图片走 `ZoomableImage`。
- `ArtifactShelf`（`.../transcript/ArtifactShelf.tsx`）——`display: flex; flex-wrap: wrap` 的一列行。
- **`preview.seam`**——`ArtifactPreviewInput` 早就有 `thumbnail` 与 `resource` 两格
  （`packages/topos-plugin-artifact/src/artifact/view.ts:32-37`），`artifact.published`
  也早就能把它带上线（`announce.ts`）。**但没有任何一个提供方认识图片。**

  > **【2026-09-10 更正】** 这一条原文写的是「全仓没有任何一个提供方，`PreviewSeam`
  > 只在 `library-rpc.ts:261` 作为形参类型出现过」——**说过头了**。接缝上一直有三个
  > 提供方：`pdf-direct@1` 与 `libreoffice-pdf@1`（`topos-host/src/office-preview.ts`，
  > 由 `host-process.ts` 装上）、以及命令行那一侧的文本摘录
  > （`runtime-scopes.ts` 的 `createTextExcerptProvider`）。**缺的只是认识图片的那一个**，
  > 已由 `topos-host/src/image-preview.ts` 补上（裁决见 `design.md` 的 D4b）。

也就是说「转录里那张缩略图」的接缝**已经铺好了、没人接**。这条是缩略图那一屏该走的路，
而不是在转录里再拉一次 1.9 MB 的原图（`library.retrieve` 回的是整份 base64，
见 `library-rpc.ts:258-301`）。

---

## 两个被证伪的假设（留着，别再走一遍）

**假设 A：四张图没进资料库，被本轮新加的收录忽略规则误伤了。**
证伪：库索引第 61177–61180 条四条 `publish` 齐全，`via: output-dir`，字节数与盘上一致。
忽略表里没有一项命中，单轮上限差两个数量级。

**假设 B：历史回放把产物挂错了轮次，`historicalRunIds` 与助手块序号对不齐。**
这个假设有很强的表面证据：`foldSessionReplay` 对这份日志只折出 **2 次运行**
（`b95e40fa` / `86f25ee0`），而转录有 **11 个助手块**——十一个格子只有两个填得上，
其余回落到块自己的 `runId`，而历史回放给每一行盖的都是 `replay-<sessionId>`
（`packages/topos-host/src/history-replay.ts:29-31`），**匹配不到任何一件产物**。

证伪：拿真实日志跑一遍宿主同一套投影（`replayEvents` + `projectConversationReplay`），
再喂给 `applyFrame` / `groupTurns`，逐块打印它实际拿去取产物的 `runId`：

```
[user] 把真机图片发给我看看看
[assistant #0] 本块runId=replay-fe059  → 取产物用的runId=b95e40fa-c12f-432c-9
[assistant #1] 本块runId=replay-fe059  → 取产物用的runId=86f25ee0-c4d2-4e75-a   ← 四张图挂这里
[assistant #2] 本块runId=baa58968-d92  → 取产物用的runId=baa58968-d925-49f6-a
…
```

两个主 agent 的助手块**恰好**排在最前两位（外部 agent 那九块的行都排在它们之后），
序号因此对上了；外部 agent 那九块自己带着真实 `runId`，回落那条路也各自对得上。
把真实的 26 条库记录连同 7507 帧一起渲染出来数卡片：**17 张，四张 PNG 全在**。

> 但这条**只对这一份日志成立**，是巧合不是设计：`historicalRunIds` 按助手块序号定位，
> 而 `useHistoryRuns` 只数得出主 agent 的运行。**外部 agent 的块一旦排到主 agent 的块之前，
> 就会整体错位。** 这是一颗还没炸的雷，另立一份处理。
>
> 同一次跑还顺手暴露了另一件事：这份转录里 **15 条用户消息全部排在最前、11 个助手块全部排在其后**。
> 时间线整个散了。它与本文两个毛病都无关，但比它们都严重，同样另立一份。
