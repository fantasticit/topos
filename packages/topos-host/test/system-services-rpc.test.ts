import { openSessionLog } from '@topos/core';
import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withLocalHost } from '@/../test/local-host-fixture.js';

it('真实控制面连通历史用量、诊断、关于与外部草稿，拒绝请求指定身份或路径', async () => {
  await withLocalHost(async (host) => {
    await host.createWorkspace('w1', '工作区');
    const session = await host.createSession('s1', 'w1');
    const workspace = await host.workspaceOf('w1');
    await openSessionLog({ store: workspace.events, sessionId: session.sessionId }).append([
      {
        type: 'run.settled',
        runId: 'r1',
        status: 'ok',
        steps: 1,
        at: Date.now(),
        usage: {
          inputTokens: 10,
          outputTokens: 2,
          cacheReadTokens: 3,
          cacheWriteTokens: 1,
          turns: 1,
          wallMs: 1,
        },
      },
    ]);
    const call = (method: string, params: unknown = {}) =>
      dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
    expect(await call('usage.query')).toMatchObject({
      result: { totals: { runs: 1, inputTokens: 10 } },
    });
    expect(
      await call('diagnostics.prepare', {
        includeRecentErrors: false,
        contributionKeys: [],
        run: { workspaceId: 'w1', sessionId: 's1', runId: 'r1' },
      }),
    ).toMatchObject({
      result: {
        payload: {
          entries: [
            expect.objectContaining({
              code: 'run-settled',
              fields: {
                count: 1,
                inputTokens: 10,
                outputTokens: 2,
                cacheReadTokens: 3,
                cacheWriteTokens: 1,
              },
            }),
          ],
        },
      },
    });
    expect(await call('about.read')).toHaveProperty('result.hostVersion');
    expect(await call('external.availability.read')).toMatchObject({
      result: { status: 'not-connected', diagnosticNumber: null },
    });
    expect(
      await call('external.drafts.remote.save', { revision: 0, selectedSourceKeys: [] }),
    ).toMatchObject({ result: { revision: 1 } });
    expect(await call('usage.query', { userId: 'other' })).toHaveProperty('error');
    expect(await call('local-update.inspect', { source: '/private/secret' })).toHaveProperty(
      'error',
    );
  });
});
