## 1. 排版常量与次要行契约

- [x] 1.1 Red：断言存在可导入的 gutter / 用户行上边距常量（主轴 < 次要缩进），且被呈现层引用而非魔法数
- [x] 1.2 Green：在 `theme.ts` 落地 `GUTTER` / `META_GUTTER` / `USER_ROW_MARGIN_TOP`
- [x] 1.3 Green：抽出共用次要行包装（或等价约定），供结局行与冻结 note 复用

## 2. 对话区主轴

- [x] 2.1 Red：助手正文与工具/产出行使用主轴 gutter（结构可测：缩进容器存在）
- [x] 2.2 Green：改 `stream.tsx` 的 `AnswerBlock`、`tools.tsx`、`artifact-row.tsx`
- [x] 2.3 Red：用户行上边距体现轮次分隔（连续两轮用户行之间有可感知间距）
- [x] 2.4 Green：改 `turn.tsx` 的 `PromptBlock` 使用 `USER_ROW_MARGIN_TOP`

## 3. 次要行降权

- [x] 3.1 Red：思考摘要、运行结局、冻结 note 走次要 gutter，且不与主轴第一列对齐
- [x] 3.2 Green：改 `ReasoningSummary` / `FrozenNoteRow`、`OutcomeLine`、`RunFooter`
- [x] 3.3 Red：成功结局仍渲染（有结局文案/结构），但样式路径与主轴分离

## 4. Wire 与回归

- [x] 4.1 确认未改 `model.ts` / `session-model.ts` 归约与冻结语义
- [x] 4.2 跑 `packages/topos-cli` 相关 Vitest，既有用例不挂
- [ ] 4.3 手工：多轮 `topos` REPL + 一次 `topos run`，验收主轴/次要/轮次空行与两边一致

## 5. 跟进打磨（用户反馈）

- [x] 5.1 助手正文轻量 Markdown（粗体 / 行内代码 / 标题），半截标记不吞字
- [x] 5.2 助手块相对用户行增加上边距
- [x] 5.3 状态栏去掉 `workspace · cwd · branch` 第二行
- [x] 5.4 输入框：浅灰底 `#3a3a3a` + paddingX/Y + 白块光标（对齐参考 CLI，不用刺眼白底）
- [x] 5.5 轮次中不展示思考折叠行（无法点击展开）
- [x] 5.7 工具入参只报 path/cmd，丢掉 content JSON；成功工具不挂折叠摘要
- [x] 5.8 运行指示文案缩短，少抢对话区
