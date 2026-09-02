## Purpose

资料库是跨空间扁表；对话输入与用户历史用同一套可解析 mention 节点，提交文本即日志文本。

## MODIFIED Requirements

### Requirement: 资料库可查可取回

（修正 `topos-desktop-client`：不再按会话分组、不再用空间段控。）资料库 SHALL 以扁表列出产物：一行一个，列含名称、类型、空间、时间、大小。打开与启动 hydrate MUST 请求跨空间检索。MUST NOT 提供「当前空间 / 所有空间」段控。MUST NOT 按会话画组头。切工作区 MUST NOT 把列表裁回单空间。无 `workspaceId` 的行 MUST NOT 画空间单元格。点可用行 MUST 取回预览；已清理行 MUST 走解释路径而不是取回成功。跨空间检索失败 MUST 得到空表，MUST NOT 让页面崩溃。

#### Scenario: 打开即跨空间

- **WHEN** 用户打开资料库
- **THEN** 宿主收到一次跨空间检索，AND 界面没有空间段控

#### Scenario: 扁表没有组头

- **GIVEN** 列表里有两个不同会话的产物
- **WHEN** 渲染资料库
- **THEN** 没有会话组头，AND 每条产物单独一行

#### Scenario: 检索失败不崩

- **WHEN** 跨空间检索抛错或 sidecar 不认该方法
- **THEN** 列表为空，AND 页面仍可关闭

## ADDED Requirements

### Requirement: mention token 可解析且可 round-trip

用户消息里的技能、专家、文件 MUST 编码为 `@skill{id}` / `@expert{id}` / `@file{id|label}`。种类 MUST 是闭集；其它 `@foo{…}` MUST 当文本留下。花括号不配对 MUST 不消费字符。serialize 再 parse MUST 得到同一个 `kind` / `id` / `label`。Tiptap 节点取文本 MUST 吐出该 token，MUST NOT 只剩显示名。

#### Scenario: 三种 kind 混排

- **WHEN** 正文为 `@skill{a} 中文 @expert{b} @file{c|d}`
- **THEN** parse 得到三个 mention，AND serialize 回去与原文语义一致

#### Scenario: 非法形态原样留下

- **WHEN** 正文含 `@foo{x}` 或未闭合 `@skill{y`
- **THEN** 这些字符仍在文本里，AND 不生成节点

### Requirement: composer 插入节点并提交 token 串

> **⚠️ 「`@` 点选当前会话文件」这一句已被 `openspec/changes/topos-workspace-file-mentions`
> 取代**（该 change 的 D1）。**原文一个字都没删。**
>
> **被取代的是「当前会话文件」这个范围**：`@` 现在列两类候选——「工作区文件」
> （`<工作区根>/uploads/`，用户放进去的输入，**不受会话过滤**）与「本会话产物」
> （模型的产出，仍按会话过滤）。原文这句写的时候，`uploads/` 这个目录在整个仓库里
> 只被写过、没有任何一处读过它，于是「文件候选 = 产物」是个从没被说破的隐含前提。
> 后果是用户手动放进 `uploads/` 的文件、以及**他从回形针传上去的文件**，事后都挑不到。
>
> **本要求其余部分整条继续有效，不在取代范围内**：插入节点而不是外置芯片、提交序列化
> 文本、不再拼 `/${skillId}`、已注册命令不进模型历史、有未决请求时整卡换应答面。

`/` 点选技能、`@` 点选当前会话文件、`+` 点选技能或专家 MUST 在光标插入对应节点。提交 MUST 把编辑器序列化文本送进 `buildPayload.text`。MUST NOT 再把 `/${skillId}` 拼到正文前面。MUST NOT 在 Tiptap 外再挂一套技能/专家芯片。已注册斜杠命令 MUST 仍不进模型历史。有未决请求时 MUST 整卡换成应答面，不和编辑器叠。

#### Scenario: 提交含 token、无外置 chip

- **WHEN** 用户用 `+` 插入一个技能再发送
- **THEN** 提交文本含 `@skill{…}`，AND 没有外置技能芯片

#### Scenario: 已注册命令不发成消息

- **WHEN** 用户提交 `/help`
- **THEN** 该输入走命令回执，AND 不作为用户消息提交

### Requirement: 历史用户行 hydrate 同一套节点

`role=user` 且能 parse 出 mention 时，界面 SHALL 用只读编辑器渲染同一套节点。旧日志 `/skill rest` 形态 SHALL hydrate 成一枚 skill 节点 + 剩余文字，MUST NOT 改写盘上事件。解析或编辑器创建失败 MUST 退回纯文本气泡。历史里 file 芯片在有取回/解释回调时 MUST 可点。助手行、过程卡、请求卡 MUST NOT 上 Tiptap。

#### Scenario: 日志里的 token 仍是技能芯片

- **GIVEN** 用户消息正文含 `@skill{x}`
- **WHEN** 打开该会话转录
- **THEN** 该行有 `data-mention-kind="skill"`

#### Scenario: 旧斜杠胶囊仍能画

- **GIVEN** 旧日志用户行为 `/research rest`
- **WHEN** 打开该会话转录
- **THEN** 仍能画出技能芯片，AND 磁盘上那条事件未被改写
