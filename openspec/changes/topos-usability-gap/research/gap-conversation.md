# 对话区与消息流：Topos vs Cindy 好用度差距

路径缩写：

- `T-app` = /Users/custw/Documents/code/topos/packages/topos-app/src
- `T-ui` = /Users/custw/Documents/code/topos/packages/topos-ui/src
- `C` = /private/tmp/claude-501/s/904744444592/scratchpad/ref/cindy/apps/desktop/src/renderer/components/chat

只读调研，没有实机跑。下文"后果"是从代码机制推出来的，没录屏量过；标了"未实测"的地方要上真机核对。

按用户体感影响从大到小排列。

---

## 1. 流式期间往上翻看会被拽回底部｜有但明显差

- **用户体感后果**：回复还在输出时，用户想往上看一眼前文。滚轮往上滚一格，下一批 token 一到就被拉回最底，只有一次快速甩出 32px 以外才停得住。看起来就是"滚不上去"。
- **Cindy 做法**：解除跟随和恢复跟随用两套信号。解除只看用户的输入意图（向上的 wheel、触摸下拉、PageUp、拖滚动条），滚 1px 也立刻解除，和离底距离无关；恢复要同时满足"距底近"和"方向向下"。见 `C/autoFollowIntent.ts:1-27`（文件头直接记录了"纯距离判定 <100px，一格滚轮永远越不过阈值"这个 bug）、`:78 shouldUnpinOnWheel`，接线在 `C/MessageStream.tsx:5677`。
- **Topos 现状**：
  - 跟随只按距离判，容差 `PIN_TOLERANCE_PX = 32`（`T-app/features/conversation/model/transcript/scroll-pin.ts:1`）。
  - 内容一变高，ResizeObserver 就 `followPinned` 把视图钉回底（`T-app/features/conversation/ui/transcript/scroll-pin.ts:31,43`）。机制和 Cindy 修掉的那个 bug 一样。
  - 另外还有第二套跟随：虚拟器自己用 0.5px 容差判断是否在底，并直接 `pane.scrollTop = pane.scrollHeight`（`T-app/.../transcript/use-transcript-virtualizer.ts:19,204-212`）。两套判据不一致（0.5px 对 32px），却都会写 scrollTop。
  - 没有任何 wheel/key 意图判定。
- **改进方向**：把"是否跟随"收成一个状态源，解除改看用户输入意图、不看距离，恢复要求方向向下且贴底。

## 2. 流式文字成块跳出，没有匀速放出｜有但明显差

- **用户体感后果**：模型和 IPC 送来的文字是成批的（几十到几百字一批），屏幕上就一顿一顿整段冒出来，阅读跟不上。长回复时每批都触发整树重渲，还可能和输入框打字抢帧。
- **Cindy 做法**：`useStreamingReveal` 在"已收到"和"已显示"之间放了一个自适应缓冲。速度跟积压量和到达间隔走；只在词或标点边界截断，表格行整行出现；发布间隔按实测渲染耗时退避（33–400ms）；输入框正在打字时让路。见 `C/streamingReveal.ts:1-22,385`，接线在 `C/MarkdownRenderer.tsx:2449`。
- **Topos 现状**：每个帧信封直接 `startTransition(dispatch)`（`T-app/app/bootstrap/envelope-priority.ts:32`）。注释自己写着"每一帧都让整棵树重渲"。客户端没有 rAF 合并，也没有节奏缓冲。`AssistantText` 拿到什么就渲染什么（`T-app/.../transcript/AppTranscript.tsx:1059`）。
- **改进方向**：在正文渲染层加一个按帧发布的匀速缓冲，按渲染耗时退避，复制和搜索仍读全文。

## 3. 回复收尾那一下闪烁、代码块突然变样｜有但明显差

- **用户体感后果**：整轮结束时：
  - 长回复（超过 2000 字、被分段）会整体卸载再挂载。可能闪一下、选区丢失、高度跳动（未实测）。
  - 代码块在输出过程中一直没有高亮，直到整轮结束才突然变色、换字体和行高，页面跟着跳。
- **Cindy 做法**：流式期间就用 rehype-highlight 高亮（限频重解析，`C/MarkdownRenderer.tsx:421` 附近）。流式分块用原文里的稳定起点作 React key（`C/streamingMarkdownChunks.ts:3-7`），收尾时块不会重建。
- **Topos 现状**：
  - 流式期间 `plugins={props.live ? LIVE_PLUGINS : staticPlugins}`，而 `LIVE_PLUGINS = {}`（`T-ui/shared/ui/MarkdownBody.tsx:64,436`），所以代码高亮和 mermaid 要等到不再 live 才挂。
  - live 判定是 `live || props.replying`（`AppTranscript.tsx:1071`），也就是整轮跑完才算结束。
  - 多段时返回 `<div>{segments}</div>`，单段或静态时直接返回 `<MarkdownFlow>`（`MarkdownBody.tsx:350-357`）。根节点类型一变，React 就会整棵重挂。
- **改进方向**：流式期间就挂高亮插件（限频），并让 live 和静态两种状态保持同一棵树结构、同一套 key。

## 4. 失败后没有一键重试，重启后连恢复入口都没了｜缺失

- **用户体感后果**：运行失败时，转录里只有一条红色 Alert。用户得先点输入框上方的"恢复上次指令"，再手动按发送，一共两步，而且不会针对错误类型给出处理办法（比如鉴权失效就去设置）。应用重启或相位变化后，这个恢复入口也消失了。
- **Cindy 做法**：
  - live 错误横幅有 Retry/Cancel，并按错误类型换成对应的恢复动作（同步登录态、打开连接设置、额度用完时显示"继续"），见 `C/ErrorBanner.tsx:22-33,107`，接线在 `C/MessageStream.tsx:8122`。
  - 历史失败卡在尾部时也给 `onRetry`（`C/ErrorMessageCard.tsx:10-13,81`）。
  - 应用退出导致中断时，显示"继续任务 / 忽略"（`C/InterruptedTurnBanner.tsx:1-24`）。
- **Topos 现状**：
  - 转录里的错误是 `NoticeRow` 里一个纯 `<Alert>`，没有任何 action（`AppTranscript.tsx:1006-1043`）。
  - 输入框只有"恢复上次指令"，作用是把文本塞回编辑器（`T-app/.../composer/RestoreFailedPrompt.tsx:20`）。
  - `failedInputText` 只要相位一变就被清掉（`T-app/app/composition/live-session-details.ts:50`）。
  - `SubmitError` 只处理"会话被锁"和"图片模型不可用"两类（`T-app/.../ui/SubmitError.tsx`）。
- **改进方向**：在失败那一轮或输入框上方给出"重试"主按钮，重发原指令；可恢复的错误类型配对应动作；错误恢复信息要能跨重启。

## 5. 长任务运行时过程卡逐条展开刷屏，完成瞬间整体塌缩｜有但明显差

- **用户体感后果**：一轮里有几十个工具调用时，每张卡运行中默认展开，跑完收起，页面高度不停抖。正文被挤到很远。整轮完成那一刻，所有过程卡又折成一个摘要，高度猛缩，阅读位置丢失。
- **Cindy 做法**：运行中就把连续动作聚成稳定的 work_group，默认只露最近 3 条，加一个"正在工作 <用时>"节奏条；完成后默认折叠；展开状态按组记住。见 `C/WorkGroupBlock.tsx` 文件头说明，`C/messageWorkGroups.ts`。
- **Topos 现状**：
  - 每张过程卡 `defaultOpenOf = !(frozen || done)`，运行中就展开（`T-ui/shared/lib/process-names.ts:176`）。
  - 只有整轮 `completed` 且没有未决请求、没有活动行时，才折成 `TurnProcessSummary`（`AppTranscript.tsx:913 completedProcessRowsOf`）。运行期间没有聚合。
- **改进方向**：运行期间就把连续过程行聚成一个组，只露当前和最近几条，折叠状态在运行中和完成后保持一致，不要在收尾时突变。

## 6. 长会话流式每帧做全量派生和强制布局｜有但明显差（性能幅度未实测）

- **用户体感后果**：会话越长，输出越卡，滚动和打字掉帧。
- **Cindy 做法**：`isStreamingTextOnlyUpdate` 判断"只有末尾那条流式正文的 content 变了"，这种情况跳过整段历史的重投影（`C/streamingMessageProjection.ts:27-60`，接线在 `C/messageNavigationProjection.ts:48`）。正文发布频率也按渲染耗时退避（见第 2 条）。
- **Topos 现状**：
  - 每个 delta 都会换行数组，`transcriptLayoutOf` 对全部行重走十来遍（`AppTranscript.tsx:208-225`，注释自己承认"每来一个 delta 照常重算"）。
  - 虚拟器的 MutationObserver 监听 `characterData + subtree`，每次 DOM 变动都在 `flushSync` 里对所有已挂载轮次调用 `getBoundingClientRect`（`use-transcript-virtualizer.ts:268-276`），每个 token 都会触发一次同步布局。
  - `AssistantTurn` 和 `VirtualTurn` 没有 memo，可见区内各轮每帧都重渲。
- **改进方向**：只有末尾正文变化时走快路径，跳过历史派生；测量改成每帧合并一次，不要每次 mutation 都 flushSync。

## 7. 找不到、跳不回：搜索不能定位，对话目录零调用者｜缺失 / 未接线

- **用户体感后果**：
  - "对话内搜索"只在弹窗里列出匹配文本，点结果跳不到原消息。
  - 转录是虚拟化的，屏幕外内容不在 DOM 里，浏览器原生查找也找不到。
  - 长对话没有按轮跳转的导航。
- **Cindy 做法**：
  - FindInPageBar 加 pageTextAccess 租约：查找期间让虚拟化把正文全部挂出来，命中后交给滚动协调器定位（`C/../../lib/pageTextAccess.ts`、`C/useMessageViewport.ts:51`、`C/../find-in-page/FindInPageBar.tsx`）。
  - 有消息导航轨 MessageNavRail（`C/MessageStream.tsx:7747`）。
- **Topos 现状**：
  - `ConversationSearch` 的结果是 `<details>` 列表，没有跳转（`T-app/.../transcript/ConversationSearch.tsx:42`）。
  - `ConversationOutline.tsx`（342 行）全仓没有调用者，`index.ts` 也没导出。
  - 虚拟器已经算好并返回的 `scrollToKey` / `activeKey`（`use-transcript-virtualizer.ts` 末尾）在 `AppTranscript` 里没人用。这正是 CLAUDE.md 说的"有实现、零调用者"。
- **改进方向**：把搜索结果接到虚拟器的 `scrollToKey`，在接线和放弃之间对现成的目录做裁决。

## 8. 数学公式不渲染｜缺失

- **用户体感后果**：模型输出的 `$...$` / `$$...$$` 原样显示成源码。理工、数据类回答几乎没法读。
- **Cindy 做法**：用 `remark-math` + `rehype-katex`，另有 `remarkStrictInlineMath` 防止把美元金额误判成公式（`C/MarkdownRenderer.tsx:36-40,235`，`C/remarkStrictInlineMath.ts`）。
- **Topos 现状**：streamdown v2 的核心包不带 math（`node_modules/streamdown/dist` 里没有 remark-math）。`T-ui/package.json` 只装了 `@streamdown/code` 和 `@streamdown/mermaid`，全仓搜不到 katex。
- **改进方向**：接入 streamdown 的 math 插件或 katex，并在流式时防止把行内 `$` 误判成公式。

## 9. "回到底部"按钮不告诉你错过了什么｜有但差

- **用户体感后果**：离开底部后，按钮一直是同一个下箭头，看不出下面有没有新内容；点了之后瞬移到底，没有过渡。
- **Cindy 做法**：离底期间累计未读数，同一轮只算一条；按钮只在"离底且有未读"时出现；点击后平滑滚动（`C/MessageStream.tsx:5348-5354,5936,7726`）。
- **Topos 现状**：只要不在底就显示按钮，没有计数，`pinToBottom` 直接赋值 scrollTop（`T-app/.../transcript/ScrollToLatest.tsx:73`，`scroll-pin.ts`）。
- **改进方向**：按轮统计未读并显示在按钮上，滚动降级遵守"减少动态效果"设置。

## 10. 回复正文里的图片不能点开放大｜缺失

- **用户体感后果**：模型贴出的截图或图表只能看缩略尺寸，看不清细节。
- **Cindy 做法**：Markdown 图片可以点击，打开 ImageLightbox（缩放和手势），见 `C/MarkdownRenderer.tsx:135,1578`、`C/markdownImageTargets.ts`。
- **Topos 现状**：`MarkdownImage` 只渲染 `ProgressiveImage`，没有点击行为（`T-ui/shared/ui/MarkdownImage.tsx:45`）。灯箱只接在文件网格上（`ImageFileGrid.tsx`），而 `T-ui/shared/ui/ImageLightbox.tsx` 已经现成。
- **改进方向**：Markdown 图片复用现有灯箱。

## 11. 工具详情只显示入参或输出之一，改文件看不到 diff，回退不能恢复文件｜有但明显差

- **用户体感后果**：
  - 看不出 agent 改了什么。工具卡要么只显示输出，要么只显示入参，编辑类操作没有增删对照。
  - 回退对话时，"同时恢复文件"是灰的，用户不敢回退。
- **Cindy 做法**：
  - Edit 类工具卡直接渲染 DiffView（`C/ToolCallCard.tsx:9,125,222`）。
  - 每轮有 TurnChangesCard，汇总本轮改动并支持撤销和重做（`C/TurnChangesCard.tsx:155-166`）。
- **Topos 现状**：
  - `detailBody` 对 tool 行是"有 preview 就显示 preview，否则显示 argsText"，二选一（`T-ui/shared/ui/ProcessCard.tsx:245`）。
  - diff 只出现在文件产物的内联预览里（`InlineFilePreview.tsx:199`）。
  - 回退弹窗里写着 `Checkbox disabled 同时恢复文件（当前不可用）`（`MessageHistoryActions.tsx:258`）。
  - 注意：平台必须领域无关，diff 应该由行或视图契约携带"前后文本"，不能在平台里认工具名。
- **改进方向**：给过程行一个通用的"改动前/后"字段，由平台统一渲染 diff；回退时恢复文件属于后续能力，需要单独立项。

## 12. 消息菜单每次都要和宿主往返，经常报"位置暂不可确认"｜有但差（失败频率未实测）

- **用户体感后果**：点"…"选分叉、回退、删除或编辑，都要先等一次 `task.history.read` 往返。只要转录里的用户行和历史里的问题对不齐，就报"消息位置暂不可确认，请等待当前轮结束后重新打开任务"。对不齐的场景包括：运行中、有插入的外部发言、本地补的乐观用户行、回放差异。
- **Cindy 做法**：分叉和回退按消息自己的 clientId 直接发起（`C/useForkAtMessage.ts`），并有进行中的图标状态（`C/MessageActionBar.tsx:218-310`）。编辑最后一条时可以在运行中点，点"发送"时才中断（`C/UserMessageEditBox.tsx:1-25`）。
- **Topos 现状**：`choose()` 先 `task.history.read`（`MessageHistoryActions.tsx:55`）；`historyMessageFor` 要求用户行数量和文本跟历史逐条严格相等，否则返回 undefined，然后抛出上述报错（`T-app/.../model/history-actions.ts:53`，`MessageHistoryActions.tsx:61`）。
- **改进方向**：给转录行带上历史锚点（seq / messageId），不要每次点击都现场做文本对齐。

## 13. 排队追加输入｜持平

- Topos：`ComposerQueue` 支持拖拽排序、提前、编辑、撤下（`T-app/.../queue/ComposerQueue.tsx:132-159`）。
- Cindy：`C/PendingQueueBubble.tsx` 有上移/下移、编辑、暂停、删除。
- 结论：基本持平，没必要优先投入。

## 14. 复制｜持平，Topos 略好

- Topos 的复制按钮三态齐全，失败时不谎报，乱序决议只认最后一次（`MessageCopyButton.tsx`），代码块也有复制。
- Cindy 另有"选区复制转 Markdown"（`C/chatSelectionClipboard.ts`），Topos 没有。体感影响小。

## 15. 编辑后重发｜持平

- 两边都只能编辑最后一条用户消息（Topos `MessageHistoryActions.tsx` 的 `edit-last`，Cindy `UserMessageEditBox.tsx` 文件头）。
- 两边都没有"重新生成助手回复"。
- 差距在第 12 条的可靠性上，不在功能覆盖上。

---

## 最该先修的 3 条

1. **自动跟随与流式渲染稳定性（第 1 + 3 条）**：先把跟随收成单一状态源，改按用户意图解除；流式期间就挂代码高亮，live 和静态保持同一棵树。这两条决定"看输出时屏幕稳不稳"，是用户每一轮都会碰到的。
2. **失败一键重试（第 4 条）**：在失败那一轮或输入框上方给"重试"主按钮，按错误类型给对应动作，并让恢复信息跨重启保留。现在失败后要两步手动操作，重启后入口还会消失。
3. **流式节奏和长会话性能（第 2 + 6 条）**：加匀速放出缓冲，按渲染耗时退避；末尾正文变化时走快路径，跳过全量派生；把每次 mutation 都 flushSync 的测量改成每帧合并一次。这决定长任务时卡不卡、文字是不是成块跳。
