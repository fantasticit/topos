# 交接：让召唤绑定那条路也认「附件与 @ 引用」

写给**全新上下文**的实现者。本文只记**已验证的事实**与**已裁决的约束**；凡属推测的地方
都明写着「未验证」。动手前请读 `design.md`（D1–D5 用户确认过）与
`/Users/custw/Documents/code/topos/CLAUDE.md`、`rules/` 全部规则。

工作树：`/Users/custw/Documents/code/topos-worktrees/fix-desktop-ui-batch`，
分支 `fix/desktop-ui-batch`（已推送，PR #164）。**请另开 worktree 与分支做这件事**
（`rules/git-workflow.md`：一任务一 worktree 一分支一 PR）。

---

## 一、要做什么（一句话）

会话绑定外部运行时之后，输入框里的 `@ 引用文件` 与 `＋ 附件` 今天**送过去是乱码**。
让那条路与既有的 `@agent{…}` 那条路**共用同一段引用准备**。

## 二、现状：两条输入路，只有一条认引用

### 认的那一条（`@agent{…}` 直接派活）

```
用户输入
  → routeConversationInput          (external-conversation.ts)
  → prepareConversationInput        (external-conversation-input.ts:20)
      ├─ externalSkillReferences(owner, text)      ← 技能引用展开
      └─ externalFileReferences(owner, …, userId)  ← 文件引用：拷贝交付副本 + 换成
                                                      `文件引用 {"name":…,"path":…}`
  → 带着 deliveredText 与 snapshot 往下走
```

### 不认的那一条（召唤绑定，本批新加）

```
用户输入
  → routeExternalInput              (external-agent-session.ts:84)
  → runtime.submit(sessionId, workspaceId, input.text, …)   ← external-agent-session.ts:164
                                     ^^^^^^^^^^
                                     原样。中途没有任何一处认 @file{} / @skill{}
```

**已验证**：`externalFileReferences` 全仓**只有一个调用者**，就是
`external-conversation-input.ts:62`。（`grep -rn externalFileReferences packages --include=*.ts`
排除 dist 与 test 之后只剩定义处与那一行。）

**已验证（实验）**：假 `claude` 架在 `mixedSupervisor` 上，召唤一位外部运行方式的自建
Agent，发一句带引用的话，读那个命令行进程收到的正文，结果是

```
"你是审阅者。\n\n参考 @file{uploads/input.txt|input.txt} 完成检查"
```

外部运行时收到的是**一串它读不懂的 mention 文法，而且不报错**。

## 三、一个容易读错的地方（我读错过，写在这儿免得你重蹈）

`plugin-external-agent/src/file-message.ts` 里的 `externalFilePaths`
**不是**用户交文件的通道。它扫的是**外部运行时答回来**的那段正文，
`external-presentation.ts` 用它把模型提到的文件收成产物——**进来**的方向。

我当初读了它就下结论说「附件与 @ 引用这条路是通的，核实过」，**那是错的**。
两个方向不是一件事。

## 四、必须原样搬过去的三条纪律

这三条都写在 `external-conversation-input.ts:44-57` 的注释里，**理由比代码长，请先读**：

1. **技能那一步每次都跑，哪怕快照命中。** 文件引用可以复用快照，因为那一步把字节
   **物理拷贝**成了交付副本（spec 明文裁过「排队期间原文件被改或被删，不影响已经形成的
   副本」）；技能那一侧**没有副本，交出去的是一条活路径**——排队期间用户删了或改了名，
   重放时既不报错也不重解析，外部 Agent 拿到一条死路径。
2. **顺序是先技能后文件。** 技能校验廉价，且能挡下「技能名打错一个字母」，
   避免白写一份最多 64 MiB 的文件副本。
3. **`externalInputSnapshot` 的语义**（`types.ts:96`）：只有
   `{ sessionId, workspaceId, sourceText, deliveredText }`，**没有附件数组**。
   命中条件是三格全等（见 `external-conversation-input.ts:59-63`）。
   排队重放要靠它，别绕过。

## 五、建议的落点（未验证，你自己判断）

把 `prepareConversationInput` 里「算 deliveredText」那一段抽成一个**不含
`openSession` / `projectDirectory` / 档案校验**的纯步骤，两条路各自调它。
`routeExternalInput` 已经有 `binding.workspaceId`，但**没有 `owner`（`ExternalSessionOwner`）**
——那是 `runtime.openSession(workspaceId, sessionId)` 的产物，`externalFileReferences`
要用它。**这一步开销多大、能不能在那条路上复用，我没验证**，是你要先弄清的第一件事。

## 六、几个硬约束（违反会被机检当场拦下）

- **协议 v1 已冻结**：主版本拒收、次版本照收、未知事件走逃生舱；加东西只准抬次版本。
- **「模型可见即已记录」**：凡进入模型请求的东西都要能从会话日志重建，
  **投影不得凭空拼接**。召唤那一路已经把 `instructions` 写进
  `topos.external-agent.binding` 事件（`summon-external-runtime.ts:311-332`），
  引用展开之后的正文同理——别只写原文不写展开结果，或反之。
- **横向依赖只有三条**（CLAUDE.md）：`team → external-agent` 不在其中，组合只发生在宿主。
- **禁止断言文案**（`topos/no-presentation-assertion`）、**禁止只断 `toBeDefined`**
  （`topos/no-weak-test`），两条都是机检。
- **变异检验是标准动作**：改坏一处 → 跑 → 记红了几条 → **`cp` 备份 + `shasum` 逐字节还原**。
  **绝对不要用 `git checkout --`** 还原——未提交的实现会被一并抹掉（我自己踩过）。
  注意分辨**假变异**（改的东西根本没生效，看起来与「杀不死」一样）。

## 七、验证怎么跑（这台机器上的实测参数）

```bash
VITEST_MAX_FORKS=2 VITEST_MIN_FORKS=1 pnpm -F @topos/host run test:coverage
```

fork 开多了会撞 vitest worker 的 RPC 超时；2 个 fork 比默认快 3.6 倍且不超时。
**别去连 dev server 验**：后台服务一次只支持一个客户端，用户的窗口占着，你会停在
「正在启动」。

## 八、做完之后

`specs/agent-collaboration/spec.md` 里那句「附件与 @ 引用保留」**现在是目标态**，
`tasks.md` 的「已知口子」记着它今天接不上。实现之后把那条口子划掉。

## 九、相关文件一览

| 文件                                                  | 是什么                         |
| ----------------------------------------------------- | ------------------------------ |
| `topos-host/src/external-agent-session.ts:84,164`     | 召唤绑定那条路（要改的地方）   |
| `topos-host/src/external-conversation-input.ts:20-75` | 认引用的那一段（要共用的东西） |
| `topos-host/src/external-file-references.ts`          | 文件引用：拷副本 + 换文法      |
| `topos-host/src/external-skill-references.ts`         | 技能引用展开                   |
| `topos-host/src/types.ts:96`                          | `externalInputSnapshot` 的形状 |
| `topos-host/test/external-file-references.test.ts`    | 现成的用例，形状可抄           |
| `topos-plugin-external-agent/src/file-message.ts`     | **反方向**，别读错（见第三节） |
