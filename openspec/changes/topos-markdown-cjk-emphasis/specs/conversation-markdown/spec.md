# 会话 Markdown

UX-01（亮色）与 UX-02（暗色） · V1 · 2026-11-21 · 事前初稿。[可编辑设计源](../../assets/emphasis-v1.html)

![UX-01 中文粗体和常规正文](../../assets/emphasis-v1-light.png)

![UX-02 暗色中文粗体和常规正文](../../assets/emphasis-v1-dark.png)

## ADDED Requirements

### Requirement: 中文标点相邻的 Markdown 强调

共享会话正文 MUST 支持闭合的星号强调标记紧邻中文标点与汉字，并沿用已有的强调样式。下划线继续按照 CommonMark 的词内分隔符规则解析。

#### Scenario: 中文粗体标题紧接正文

- **WHEN** 助手正文包含 `**关键区别：**前四款使用不同的接口。`
- **THEN** 「关键区别：」加粗，后续正文按常规字重显示
- **AND** 流式增量和定稿均识别已闭合的强调

#### Scenario: 同一段混用粗体和斜体

- **WHEN** 助手正文包含 `**中文：**甲*重要：*乙。`
- **THEN** 「中文：」加粗，「重要：」为斜体
- **AND** 流式与定稿的可见正文均为「中文：甲重要：乙。」

#### Scenario: 字面星号

- **WHEN** 相同星号位于代码内或已被反斜杠转义
- **THEN** 原样显示星号
