const WORKFLOW = `---
description: 先看清楚再动手的三步走
whenToUse: 面对一个不熟悉的改动，且做错的代价高于多花一步的时候
---

## 摸清现状 [必经]

先把相关的东西读一遍，弄清它现在是怎么工作的。没读完不要往下走——这一步是必经的，跳过它的返工比省下的时间贵。

## 动手改

一次只推进一步，每步都要能独立验证。

## 自查

用工具确认结果确实如此，再说做完了。
`;

/** 词法约束标记随模板保留，不在宿主复制流程知识。 */
export function workflowWorkspaceScaffold() {
  return [{ path: 'workflows/look-first.md', contents: WORKFLOW }];
}
