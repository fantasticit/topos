import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME } from '@/artifact';
import { libraryChanges, type LibraryChange } from '@/library/change-feed.js';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, toolStep, userInput } from './support/loop';
import { wiring } from './support/wiring';

/**
 * **Wire**：一次运行里的发布真的进了资料库变更源——「我的文件」界面的实时补行订的就是它。
 * 两条产生路径（显式发布、轮次末收录）都经 `announcedArtifacts`，这里走收录那一条。
 */
let fixture: AgentFixture | undefined;
let abort: AbortController | undefined;

afterEach(async () => {
  abort?.abort();
  await fixture?.cleanup();
  fixture = undefined;
});

describe('资料库变更源接在发布口上', () => {
  it('运行收录到产物时，按所在工作区报一次变化', async () => {
    abort = new AbortController();
    const iterator = libraryChanges.subscribe(abort.signal)[Symbol.asyncIterator]();
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          {
            callId: 'c1',
            name: 'Write',
            input: { path: `${DEFAULT_OUTPUT_DIRNAME}/report.md`, contents: '# 结论' },
          },
        ]),
        textStep('写完了。'),
      ],
    });

    await fixture.agent(wiring()).start({ input: userInput('把结论写进 out/report.md') });

    // 发布在运行结束前已经落进队列：排在它后面的一次宏任务不该先到。
    const change = await Promise.race([
      iterator.next().then((result) => result.value as LibraryChange),
      new Promise<'none'>((resolve) => setImmediate(() => resolve('none'))),
    ]);
    expect(change).toMatchObject({ payload: { workspaceId: fixture.workspace.workspaceId } });
  });
});
