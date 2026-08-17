## 1. mention 文法

- [x] 1.1 Red：三种 kind round-trip；混排汉字
- [x] 1.2 Red：非法 kind、不配对括号 → 原文保留
- [x] 1.3 Green：`mention.ts`（parse / serialize / segments / 剥禁字符）
- [x] 1.4 变异：serialize 丢掉 kind → 编解码红

## 2. 节点与芯片

- [x] 2.1 Green：Tiptap Mention 节点，attrs `{ kind, id, label }`，`renderText` 吐 token
- [x] 2.2 Green：共用 NodeView；颜色走 token
- [x] 2.3 若直依 `@tiptap/core`：写入 package.json 并加入依赖审计 ALLOW

## 3. composer

- [x] 3.1 Red：插入后提交文本含 token
- [x] 3.2 Red：`/help` 不发成消息
- [x] 3.3 Green：编辑器 `insertMention` + 序列化提交；禁止再拼 `/${skillId}`
- [x] 3.4 Green：`/` `@` `+` 插入节点；拆外置 chip

## 4. 历史

- [x] 4.1 Red：历史 `@skill{x}` 有 `data-mention-kind="skill"`
- [x] 4.2 Red：旧 `/research rest` 仍能画出技能芯片
- [x] 4.3 Green：用户行只读 hydrate；失败退回纯文本

## 5. 资料库扁表

- [x] 5.1 Red：打开即跨空间检索；无空间段控；无会话组头
- [x] 5.2 Green：扁表；拆 `libraryScope` UI；永远 `loadAllArtifacts`
- [x] 5.3 变异：扁表又分组 → 资料库用例红

## 6. 层边界

- [x] 6.1 app 不得 import `@topos/cli`
- [x] 6.2 测行为不测文案 / CSS 颜色
