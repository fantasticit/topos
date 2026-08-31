const TEAM = `---
name: demo
description: 一个用来试手的两人团队
leader: reviewer
---

## 团章

目标：把交给这个团队的事做完，并说清楚做到了什么程度。
验收标准：每个成员都给出结论，且没有留下未了结的阻断项。

## 成员

- 审查: reviewer
- 执行: builder [可写]
`;

/** 团队样例复用专家插件提供的示例身份。 */
export function teamWorkspaceScaffold() {
  return [...subagentWorkspaceScaffold(), { path: 'teams/demo/TEAM.md', contents: TEAM }];
}
import { subagentWorkspaceScaffold } from '@topos/plugin-subagent/node';
