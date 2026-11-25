# 第三轮复审（最终轮）：topos-context-working-set 第三稿与 topos-tool-output-budget

- 评审对象：`openspec/changes/topos-context-working-set/`（第三稿）、`openspec/changes/topos-tool-output-budget/`
- 源码基线：`76b54dbee`
- 复审日期：2026-11-24
- **本轮之后，方案评审结束。** 不再开设第四轮设计评审，剩余意见在实施阶段的评审中处理。

## 结论

- **topos-tool-output-budget：通过，可以进入实施。**
- **topos-context-working-set：完成 P2 这一处修改后即算通过，P2 的修改不需要再评审。** 第一、二轮意见均已落实。

## 评审方更正

第二轮 R1 说"未知内联投影操作会回退到在线投影器后被跳过"，这个说法错误。`session/projection-materialization.ts` 中 `indexInline` 的第 49～53 行会直接抛冲突。compatibility.md §2 的更正正确，它给出的候选路径（不带内联投影字段的未知类型事件）是成立的。

## 唯一必须修改项

### P2 通用编辑事件必须归 core 所有

- **对应规则：** `plugin-boundary#platform-neutrality`。
- **问题：** compatibility.md §2 要求"新扩展类型"在 owner 停用后仍能由新端通用解释。扩展事件类型带有插件命名空间，让 core 去解释它就是平台越界。
- **修改：**
  - 在 compatibility.md §2 写明：视图提交、收据等通用编辑事件使用 core 自有的新事件类型；插件只通过公开贡献提供策略。
  - 在 §5 加一条验证：旧读者对未知 core 类型走 `codec.ts` 的 `$unknown` 逃生舱，并在 `derive.ts` 中被跳过；请求封印等严格校验点不会拒收这类事件。

## 交给实施阶段的事项（非阻断，不需要现在回应）

1. **用户原文常驻带来的受阻频率。** 大段粘贴会使会话更早受阻，这是相对现状的退化。不要求现在改设计，但阶段四对照中要报告受阻发生率，兼容场景中要补"含大粘贴的旧会话"。如果数据不好，再考虑"折叠超长用户正文、原文可完整恢复、不做语义摘要"的方案。
2. **`visibilityOf` 迁移可后移（可选）。** 交付二的收据替换只动 `tool.result` 正文，不影响注入事件的可见性，所以 `visibilityOf` 迁移可以挪到交付三，以缩小交付二的范围。是否采纳，由实施方决定。
