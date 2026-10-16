/**
 * **只读运行里 `artifact_publish` 照常交付。**
 *
 * 62 节对模型说「这两件工具不受只读运行的写入限制」（`prompts/62-artifacts.md`）。
 * 这句话与事实同条件才立得住：只读运行里 `Write` 被拒、而交付工具照常落进资料库。
 * 本文件真跑一次只读运行把它钉住——哪天交付工具也被只读闸拦下，62 节那句就成了
 * 骗模型的话，而模型会照着它去调一件注定失败的工具。
 *
 * ## 可写根照组合根给派生运行的那一份配
 *
 * 只读运行的可写集合只有「逐条列名的额外根」（`writableRootsFor`：`read-only` 档的
 * `byMode` 是空表）。交付落点由本包在 run contribution 里声明
 * （`platformNeeds.delegatedWritableRootDirnames`），两个组合根经 core 的
 * `ensureDerivedWritableRootsByMode` 建好后交给派生运行（子代理 / 团队成员，专家缺省就是
 * 只读）。这里用的正是同一份声明、同一个函数，不手写目录名。
 *
 * 主运行今天**没有**拿到这份落点（见 change 的「已知口子」）：它在非 Windows 的交互档靠
 * 整个主目录那条额外根写得进去，Windows 与无人值守只读主运行写不进去。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { artifactRunContribution } from '@/run-contribution';
import { artifactLibraryFor } from '@/runtime';
import { ensureDerivedWritableRootsByMode } from '@core/node/writable-roots';
import type { AgentEvent } from '@core/protocol/events';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, toolStep, userInput } from './support/loop';
import { wiring } from './support/wiring';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function statusOf(events: readonly AgentEvent[], callId: string): string | undefined {
  const finished = events.find(
    (event) => event.type === 'tool.finished' && event.callId === callId,
  );
  return finished?.type === 'tool.finished' ? finished.status : undefined;
}

describe('只读运行里的交付', () => {
  it('Write 被只读闸拒绝，artifact_publish 照常交付进资料库', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          { callId: 'w1', name: 'Write', input: { path: 'notes.md', contents: '不该落盘' } },
        ]),
        toolStep([
          {
            callId: 'p1',
            name: 'artifact_publish',
            input: { name: 'report.md', contents: '# 结论\n只读运行里也能交付。' },
          },
        ]),
        textStep('交付好了'),
      ],
    });
    const roots = await ensureDerivedWritableRootsByMode({
      platform: process.platform,
      homedir: fixture.workspaceRoot,
      workspaceRoot: fixture.workspaceRoot,
      landingDirnames: artifactRunContribution().platformNeeds?.delegatedWritableRootDirnames ?? [],
    });

    await fixture
      .agent({
        ...wiring(),
        deploymentMode: 'read-only',
        extraWritableRoots: roots.readOnly,
        workspaceConstrainedWritableRoots: roots.readOnly,
        workspaceConstrainedRootIdentity: roots.workspaceRootIdentity,
      })
      .start({ input: userInput('写一份报告并交付') });

    // 先确认这次运行真的是只读的：同一次运行里 Write 被拒。
    expect(roots.readOnly.length).toBeGreaterThan(0);
    expect(statusOf(fixture.events, 'w1')).not.toBe('ok');
    expect(statusOf(fixture.events, 'p1')).toBe('ok');
    const listed = await artifactLibraryFor(fixture.workspace).search();
    expect(listed.map((entry) => entry.artifact.name)).toContain('report.md');
  });
});
