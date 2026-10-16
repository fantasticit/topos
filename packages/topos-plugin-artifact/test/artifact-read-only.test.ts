/**
 * **派生运行的只读档位：工具层单元。** 只读运行、可写根是本包 run contribution 声明的
 * 交付落点（经 `ensureDerivedWritableRootsByMode` 建出，正是组合根交给只读派生运行的那一份）
 * 时，`Write` 被只读闸拒绝而 `artifact_publish` 照常进资料库。
 *
 * 这里的可写根是**手工配**的，守不住组合根与子代理插件的接线；接线那一半由验收包
 * `test/host/artifact-read-only-publish-wire.test.ts` 经子代理真实派生路径验收，
 * 只读主运行那一格（今天交付不出去）也记在那里。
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

describe('派生运行的只读档位', () => {
  it('可写根只有交付落点时，Write 被只读闸拒绝，artifact_publish 照常交付进资料库', async () => {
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
