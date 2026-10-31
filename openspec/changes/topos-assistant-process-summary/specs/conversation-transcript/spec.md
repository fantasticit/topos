# 对话转录过程收敛规范

## Requirement: 成功完成后突出最终答复

系统 SHALL 在成功完成的助手消息顶部显示完成摘要，并将该轮过程记录默认收起；最终答复 SHALL
保持直接可见。

### Scenario: 成功轮次默认收起过程

- **GIVEN** 一轮助手消息包含思考或工具等过程记录以及最终答复
- **AND** 该轮状态为已完成
- **WHEN** 转录渲染该轮消息
- **THEN** 消息顶部显示完成摘要与已有的真实耗时
- **AND** 过程记录默认不占用正文空间
- **AND** 最终答复无需额外操作即可阅读

### Scenario: 按需查看完整过程

- **GIVEN** 成功轮次的完成摘要处于收起态
- **WHEN** 用户点击摘要或用键盘触发摘要
- **THEN** 原有过程记录在摘要下方展开
- **AND** 每条过程记录原有的详情交互继续可用
- **AND** 用户可再次触发摘要返回收起态

### Scenario: 完成摘要只保留下边界

- **GIVEN** 一轮助手消息已成功完成并显示完成摘要
- **WHEN** 用户查看摘要与上方助手身份、下方最终答复之间的层级
- **THEN** 摘要上方不显示分隔边界
- **AND** 摘要下方保留分隔边界，以区分过程摘要与最终答复
- **AND** 该视觉调整不改变摘要的点击、键盘与展开行为

## Requirement: 运行与异常状态保持直接可见

系统 SHALL 只对已成功完成的轮次应用完成摘要，不得把仍在执行、等待用户处理、失败或取消的
关键信息隐藏在“已完成”之下。

### Scenario: 运行期间过程持续可见

- **GIVEN** 助手轮次仍在思考、执行或等待其他执行者
- **WHEN** 新过程事件到达
- **THEN** 过程按现有实时路径显示
- **AND** 界面不显示误导性的“已完成”摘要

### Scenario: 发送新消息时已完成轮次不重新展开

- **GIVEN** 最后一个助手轮次已经成功收场，过程已收进完成摘要
- **WHEN** 下一次运行的相位先于用户消息到达界面
- **THEN** 该轮次在任何一次渲染中都保持收起
- **AND** 用户消息进入转录后，新一轮按实时路径显示

### Scenario: 同一轮次出现新运行的过程时恢复实时显示

- **GIVEN** 一个轮次已有结算记录
- **WHEN** 结算之后到达属于另一次运行的过程行
- **THEN** 该轮次按运行中显示，过程直接可见

### Scenario: 请求与异常不被完成摘要遮蔽

- **GIVEN** 助手轮次正在等待用户输入，或以失败、取消结束
- **WHEN** 转录渲染该轮消息
- **THEN** 请求入口或异常信息保持直接可见
- **AND** 界面不把该轮标为“已完成”

## Requirement: 成功轮次把非失败告示与插件结果卡一并收进摘要

系统 SHALL 在成功完成的轮次中，把警告级及提示级告示、以及带插件归属的结果卡归入完成摘要；
失败级告示、审批与提问 SHALL 保持在摘要外。告示 SHALL NOT 向用户显示内部码。

### Scenario: 警告级告示收进完成摘要

- **GIVEN** 一轮助手消息成功完成，过程中出现一条警告级告示
- **WHEN** 转录渲染该轮消息
- **THEN** 该告示位于完成摘要的过程区内
- **AND** 告示只显示正文，不显示内部码

### Scenario: 插件结果卡与生成文件

- **GIVEN** 插件在成功轮次中生成一张图片并发出结果卡
- **WHEN** 转录渲染该轮消息，或用户重新打开该会话
- **THEN** 结果卡位于完成摘要的过程区内
- **AND** 生成的图片出现在该轮「本轮产物」中

## UX reference

![S1 完成后过程摘要 v1](../../assets/assistant-process-summary-v1.png)

- 屏幕：S1-A／S1-B／S1-C
- 版本：v1
- 日期：2026-09-30
- 状态：初稿
- 设计源：`../../assets/assistant-process-summary-v1.html`

![S1-D 完成摘要单边界 v2（亮色）](../../assets/assistant-process-summary-v2-light.png)

![S1-D 完成摘要单边界 v2（暗色）](../../assets/assistant-process-summary-v2-dark.png)

- 屏幕：S1-D
- 版本：v2
- 日期：2026-10-01
- 状态：初稿
- 设计源：`../../assets/assistant-process-summary-v2.html`

![S1-E 发送新消息时已完成轮次保持收起 v1（亮色与暗色）](../../assets/assistant-process-summary-commit-order-v1.png)

- 屏幕：S1-E
- 版本：v1
- 日期：2026-10-30
- 状态：补录 UX 初稿（代码基线 `dd89a590d`，真机对照验收未完成）
- 设计源：`../../assets/assistant-process-summary-commit-order-v1.html`

![S1-F 成功轮次折叠收齐 v3（亮色）](../../assets/assistant-process-summary-v3-light.png)

![S1-F 成功轮次折叠收齐 v3（暗色）](../../assets/assistant-process-summary-v3-dark.png)

- 屏幕：S1-F
- 版本：v3
- 日期：2026-10-30
- 状态：初稿（按用户 2026-10-30 裁决落图）
- 设计源：`../../assets/assistant-process-summary-v3.html`
