# 设计

UX 初稿：`assets/ux-01-loss.png`（现状对照）、`assets/ux-02-proposal.png`（建议形态）。

## D1 判据是「这一格还成不成立」，不是「它属于哪一套输入区」

整条换掉之所以不对，是因为它按"属于哪一套"做了一刀切。真正该问的是每一格：
**在外部运行时上，点它还会发生事情吗？**

## D2 身份留下，并写显示名而不是内部标识

召唤芯片留下，写「<这一位的显示名> · <运行时>」——「这是谁」与「它跑在哪」
一次说清，不必两处各说一遍。

**`props.binding.agent` 不许直接上屏**：它是运行时档案的标识（`codex`）。
这一条独立成立，不依赖本 change 的其余部分——即便别的都不改，它也是个缺陷。

## D3 模型 / 沙箱档位 / 工作区退场

这三格由这位 Agent 的档案与它的运行时自己决定（`AgentProfile.model` / `.access` /
`.workdir`），摆在这里点了不生效。**不摆点了没反应的东西**
（`rules/ux-design-principles.md`）。

## D4 技能退场，附件与 @ 引用留下

- **技能退场**：技能是 Topos 这一侧装配进提示词的，外部运行时带自己的工具。
- **附件与 @ 引用留下**——这一条是核实过的，不是推测：外部会话**收**文件引用，
  通道是**正文里的 Markdown 链接**（`externalFilePaths` 从正文抽路径，宿主在任务
  目录内核验），`external-file-references.test.ts` 守着「切换执行目录时文件引用仍指向
  用户选中的工作区内容」。初稿里这一格写的是"需要核实后再定"，**核实结果比初稿更宽**。

**没有独立的附件数组**：`externalInputSnapshot` 上只有 `sourceText` / `deliveredText`。
因此这两格是"把引用写进正文"，不是"另开一条上传通道"。

### 接线之前的复核：通道认错了一条，而召唤这一路根本没接

**结论（附件与 @ 引用该留下）成立，机制那句话不成立，且这一格今天接不上。**

- `externalFilePaths`（正文里的 Markdown 链接）扫的是**外部运行时答回来的那段正文**，
  由 `external-presentation.ts` 用来把它提到的文件收成产物——那是**进来**的方向，
  不是用户把文件交出去的通道。
- 用户交文件走的是 **`@file{标识|名字}`**：`externalFileReferences` 把它拷成一份交付
  副本、把 mention 换成 `文件引用 {"name":…,"path":…}`。`external-file-references.test.ts`
  守的正是这一条。
- **但它只挂在 `@agent{…}` 那条路上**（`external-conversation-input.ts` →
  `routeConversationInput`）。召唤绑定这一路走的是 `routeExternalInput`，它把
  `input.text` **原样**交给 `runtime.submit`，中途没有任何一处认 `@file{}`。

实测（假 `claude` 架在进程监督器上，召唤一位外部运行方式的自建 Agent 后发一句带引用的话，
读那个命令行收到的正文）：

```
"你是审阅者。\n\n参考 @file{uploads/input.txt|input.txt} 完成检查"
```

外部运行时收到的是**一串它读不懂的 mention 文法**，不是路径，也不报错。因此这一格在
宿主接上之前不许摆到屏幕上：摆出来就是"点了有反应、送过去是乱码"，比不摆更坏。
接法是让 `routeExternalInput` 与 `routeConversationInput` 共用同一段引用准备
（含技能引用与排队快照那两条纪律），那是 `@topos/host` 的改动。

## D5 工作目录留下，但不摆裸绝对路径

现在那一行是完整绝对路径。收成可读的短形式（家目录用 `~`），
完整路径留在 `title` 里供悬停查看。
