> **⚠️ D3 里的两句已被 `openspec/changes/topos-workspace-file-mentions` 取代**
> （`@` 的文件候选不再只有产物）。**原文一个字都没删**，D3 开头有一段说明取代的范围
> 与理由。
>
> **不在取代范围内、继续有效的**：D1（资料库跨空间扁表）、D2（同一套 Tiptap 节点）、
> D3 的 **token 文法本身**（`@kind{…}`、种类闭集、非法形态原样留下、编解码 round-trip）、
> D4（对话框只留真功能）——那几条一个字没动，新那份 change 正是靠它们才做到「模型那一侧
> 一个字都不用改」。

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

> **⚠️ 本节有两句已被 `openspec/changes/topos-workspace-file-mentions` 取代**
> （该 change 的 D1 与 D6）。**文法本身整条继续有效**——被取代的只是下面这两句：
>
> **一、下表 file 那一行的 body 写着「产物 id + 显示名」。** 现在 file mention 有两种
> 来路：产物那一类的 id 仍是产物 id，**工作区文件那一类的 id 是工作区相对路径**
> （`uploads/报告.md`）。原文这句不是错的，是**不完整**——它写的时候只存在一种来路。
>
> **二、「`id` / `label` 禁止 `{` `}` `|`；插入时剥掉」这条对 id 不再安全。** 当时安全，
> 因为 id 是宿主生成的短标识、不会有这三个字符，被剥掉的只可能是纯装饰的 `label`。
> id 变成路径之后，剥离是**删字符不是转义**：`设计稿{终版}.png` 会被提交成
> `uploads/设计稿终版.png`，一条盘上不存在的路径。裁决是**这类文件不摆进候选并把原因
> 说出口**，而不是改文法——改文法要抬协议次版本并处理盘上旧事件，理由全文在新那份
> change 的 D6。
>
> **顺带记一笔来路**：`{}` 那一半是既有欠账（`uploads.ts` 的 `uploadNameOf` 替换表不含
> 花括号），`|` 那一半是新那份 change 打开的（上传路径把 `|` 换成 `_`，手动放文件不会）。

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
