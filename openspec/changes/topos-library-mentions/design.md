## Context

见 `proposal.md`。叠在 `topos-desktop-client` 与 `topos-desktop-runtime-ux` 之上。不变量「模型可见即已记录」在这里的意思是：提交文本、写入用户消息、历史 hydrate **必须是同一串字**。投影不得另包「技能：xxx」。

## Goals / Non-Goals

**Goals:**

- 资料库打开即跨空间扁表。
- 技能 / 专家 / 文件是文档节点，不是 composer 旁边的外置条。
- token 种类闭集，非法形态当文本留下。

**Non-Goals:**

- 协议新事件、麦克风、魔法改写、收藏。

## Decisions

### D1. 资料库永远跨空间

打开即 `library.search-all`（失败 `[]`）。删除「当前空间 / 所有空间」段控。切工作区**不**把列表裁回单空间。不发明「任务」分组、不发明收藏、不加「更新人」列。

备选：默认当前空间、可选全部 —— 否决。段控是第二套过滤，和类型漏斗抢同一条顶栏，而且「当前空间」在多工作区产物里正好把人要找的藏掉。

扁表：一行一个产物。组头退出 UI。`groupLibrary` 无调用者则删除。

### D2. 同一套 Tiptap Mention 节点

输入框可编辑；历史里每条含芯片的用户消息一个只读 editor。整条转录不做一份大文档。一条消息多个芯片，与正文混排。种类闭集：`skill` | `expert` | `file`。

备选：外置芯片 + 提交前拼接 —— 现状，模型与历史对不上。备选：用 markdown 图片语法 —— 否决，那不是给人看的，也不是模型能稳定解析的。

### D3. Token 文法

提交 / 日志 / hydrate 同一串：

```
@skill{research} 设计个网页 @expert{reviewer} @file{a1|notes.bin}
```

| 种类   | 形态               | body                                    |
| ------ | ------------------ | --------------------------------------- |
| skill  | `@skill{id}`       | 技能名                                  |
| expert | `@expert{id}`      | 专家名                                  |
| file   | `@file{id\|label}` | 产物 id + 显示名；无 `\|` 时 label = id |

- 其它 `@foo{…}` **原样当文本**。
- 花括号不配对、种类非法：不消费，字符不丢。
- `id` / `label` 禁止 `{` `}` `|`；插入时剥掉。空 id 不生成节点。
- 解析：`@(skill|expert|file)\{([^}]*)\}`
- file 的 body 按**第一个** `|` 分成 id 与 label。

编解码必须 round-trip。Tiptap 节点 attrs：`{ kind, id, label }`。`renderText` / `getText()` 必须吐出上述 token。

旧日志 `/unregisteredSkill rest`（`skillCapsuleOf`）：hydrate 成一枚 skill 节点 + 剩余文字。**不改盘上旧事件**。

### D4. 对话框只留真功能

`+`、权限、工作区、模型、发送。不加麦克风、魔法改写、空转圈。有 `pending` 时整卡换成应答面，不和 Tiptap 叠。`/` 点选技能 → 插入 skill 节点并清空 `/` 草稿；已注册命令仍走 `onCommand`。提交：serialize 后的纯文本进 `buildPayload.text`。**禁止**再拼 `/${skillId}`。
