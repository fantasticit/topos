import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME } from '@/artifact';

import { wiring } from './support/wiring';
import { beginRun, createAgent } from '@core/composition/index';
import { createTextExcerptProvider } from '@core/preview/index';
import type { AgentEvent } from '@core/protocol/events';

import { artifactFrameOf, type ArtifactView } from '@/artifact/view';

import { textStep, toolStep, userInput } from './support/loop';
import type { ScriptedAttempt } from './support/model';
import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

/**
 * **Wire**：产物发布与取代两个事件真的出现在一次运行的事件流里。
 *
 * 它们是协议次版本 6 增补的，此前**没有任何生产路径会发出它们**——投影函数写好了、
 * 编解码往返测过了，而收录与显式发布两条路一条都没接上。少了这一段，
 * 宿主界面里"产出了什么"只能靠事后查资料库，运行过程中一个字都看不见。
 *
 * 接在**资料库的发布口**上而不是两条路径各发一次：新增第三条产生路径时
 * 不存在"忘了发"这种漏法——要么经过发布，要么根本造不出产物。
 */
let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function writesOutput(relative: string, contents: string): readonly ScriptedAttempt[] {
  return [
    toolStep([
      {
        callId: 'c1',
        name: 'Write',
        input: { path: `${DEFAULT_OUTPUT_DIRNAME}/${relative}`, contents },
      },
    ]),
    textStep('写完了。'),
  ];
}

function publishedIn(events: readonly AgentEvent[]): readonly { artifact: ArtifactView }[] {
  return events.flatMap((event) => {
    const frame = artifactFrameOf(event);
    return frame?.kind === 'published' ? [{ artifact: frame.artifact }] : [];
  });
}

describe('约定输出目录的收录会上线', () => {
  it('一次运行收录到的产物，逐件发出发布帧', async () => {
    fixture = await makeAgentFixture({ attempts: writesOutput('report.md', '# 结论') });

    await fixture.agent(wiring()).start({ input: userInput('把结论写进 out/report.md') });

    const published = publishedIn(fixture.events);
    expect(published).toHaveLength(1);
    expect(published[0]?.artifact).toMatchObject({
      name: 'report.md',
      origin: { runId: fixture.run.runId },
    });
  });

  it('事件里给的是定位符，不是下载地址——协议不假设存在 HTTP', async () => {
    fixture = await makeAgentFixture({ attempts: writesOutput('a.bin', 'x') });

    await fixture.agent(wiring()).start({ input: userInput('干活') });

    const wire = JSON.stringify(publishedIn(fixture.events)[0]);
    expect(wire).toMatch(/"locator"/);
    expect(wire).not.toMatch(/https?:\/\//);
  });

  it('什么都没收录到的一轮不发任何产物事件', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('闲聊而已。')] });

    await fixture.agent(wiring()).start({ input: userInput('聊天') });

    expect(publishedIn(fixture.events)).toEqual([]);
  });

  it('同会话同名再次收录自动串链时，取代事件跟着发出来', async () => {
    fixture = await makeAgentFixture({ attempts: writesOutput('a.txt', 'v1') });
    await fixture.agent(wiring()).start({ input: userInput('干活') });
    const first = publishedIn(fixture.events)[0]?.artifact.id;

    // 换一次运行、同一个会话：跨运行仍然串链，跨会话才不串。
    fs.writeFileSync(
      path.join(fixture.workspaceRoot, DEFAULT_OUTPUT_DIRNAME, 'a.txt'),
      '第二版内容',
    );
    const second = beginRun(fixture.session, { runId: 'r2' });
    const events: AgentEvent[] = [];
    try {
      await createAgent(second, {
        modelName: 'topos-test-model',
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        events: (event) => events.push(event),
        ...wiring(),
      }).start({ input: userInput('再来一次') });
    } finally {
      second.dispose();
    }

    const republished = publishedIn(events)[0]?.artifact.id;
    expect(republished).toBeDefined();
    expect(events.map((event) => artifactFrameOf(event))).toContainEqual({
      kind: 'superseded',
      id: first,
      by: republished,
    });
  });
});

describe('显式发布会上线', () => {
  it('模型调用 artifact_publish 之后，同样发出发布帧', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          { callId: 'c1', name: 'artifact_draft', input: { name: 'draft.md', contents: '草稿' } },
        ]),
        toolStep([
          {
            callId: 'c2',
            name: 'artifact_publish',
            input: { name: 'final.md', contents: '定稿' },
          },
        ]),
        textStep('发布好了'),
      ],
    });

    await fixture.agent(wiring()).start({ input: userInput('写完并发布') });

    const names = publishedIn(fixture.events).map((event) => event.artifact.name);
    expect(names).toContain('final.md');
  });
});

describe('预览接缝接上之后，摘要随事件上线', () => {
  it('宿主注入文本摘录提供方时，产物事件带得出摘录', async () => {
    fixture = await makeAgentFixture({
      attempts: writesOutput('note.txt', '第一行\n第二行'),
      previewProviders: [createTextExcerptProvider()],
    });

    await fixture.agent(wiring()).start({ input: userInput('干活') });

    expect(publishedIn(fixture.events)[0]?.artifact.preview?.excerpt).toBe('第一行\n第二行');
  });

  it('不注入提供方时照样发事件，只是不带摘要', async () => {
    fixture = await makeAgentFixture({ attempts: writesOutput('note.txt', '正文') });

    await fixture.agent(wiring()).start({ input: userInput('干活') });

    const published = publishedIn(fixture.events)[0];
    expect(published?.artifact.name).toBe('note.txt');
    expect(published?.artifact.preview).toBeUndefined();
  });
});

describe('产物工具在界面上认得出类别', () => {
  /**
   * **类别随事件上线，而事件进只追加的会话日志。** 因此判据落在**真跑出来的那一帧**上，
   * 而不是查一张表——表对不对由 `artifact-wire.test.ts` 那条覆盖判据守，这里守的是
   * "那张表真的被接到了发出去的事件上"。检索与起草各取一条：一个 `search`、一个
   * `write`，两个类别不同，把两者接反或一起塌成 `other` 都当场红。
   */
  it('四件套不再落到 other：检索是查找，起草与发布是写入', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([{ callId: 'c1', name: 'artifact_search', input: { query: 'x' } }]),
        toolStep([
          { callId: 'c2', name: 'artifact_draft', input: { name: 'a.txt', contents: 'x' } },
        ]),
        textStep('查完了'),
      ],
    });

    await fixture.agent(wiring()).start({ input: userInput('查一下') });

    const kindOfTool = (name: string) =>
      fixture?.events.find((event) => event.type === 'tool.started' && event.name === name);
    expect(kindOfTool('artifact_search')).toMatchObject({ kind: 'search' });
    expect(kindOfTool('artifact_draft')).toMatchObject({ kind: 'write' });
  });
});
