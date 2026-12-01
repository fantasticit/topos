/**
 * P1-g 验收：`@` 派发入口已删，真实 Host + 真实 External 下，句首带 `@agent{…}` 的输入一律拒收：
 *
 * - 主模型正跑着时新提交的这一句：当场被拒，不进平台队列，外部进程一个都不起；
 * - 升级前就排在平台队列里的这种项（不论当年是本插件排的、还是主模型排的）：放行时被拒，
 *   会话相位落到 error，主模型一次都没收到它，外部进程也一个都不起。
 *
 * 断言落在队列、调用次数与相位上，不断言提示文字。
 */
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';

import { externalTasks } from '../../fixtures/external-owner.js';
import { mixedSupervisor } from '../../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../../fixtures/external-poll.js';
import { disposeTestHost, drainingDriver, provisionModel, tempHome } from '@host-test/support.js';
import { ToposHost } from '../../fixtures/external-test-host.js';

const OWNER = '@topos/plugin-external-agent';

async function runningHost() {
  const home = await tempHome();
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const model = drainingDriver();
  const host = new ToposHost({
    home,
    homedir: home,
    processSupervisor: fixture.supervisor,
    driver: model.driver,
  });
  await host.createWorkspace('workspace', '工作区');
  host.selectWorkspace('workspace');
  await provisionModel(host);
  await host.createSession('parent', 'workspace');
  // 替身 driver 把这一轮挂到 finish() 为止，提交本身也跟着挂着。
  const first = host.submit('parent', '主模型这一轮', 'read-only');
  await pollExternal(() => host.sessions.require('parent').phase).toBe('running');
  return { home, fixture, model, host, first };
}

it('主模型运行中提交带 @ 首部的一句：当场拒收，不入队，外部进程不起', async () => {
  const { home, fixture, model, host, first } = await runningHost();
  try {
    await expect(host.submit('parent', '@agent{codex} 排队后执行', 'read-only')).rejects.toThrow();
    expect(host.sessions.queueOf('parent')).toEqual([]);
    expect(fixture.starts).toEqual([]);

    model.finish('parent');
    await first;
    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
    expect(model.started).toEqual(['主模型这一轮']);
    expect(await externalTasks(host, 'parent')).toEqual([]);
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    await disposeTestHost(host, home);
  }
}, 30_000);

it.each([
  ['本插件当年排的', { claimState: { pluginId: OWNER, state: { project: '', snapshot: {} } } }],
  ['主模型排的', {}],
])(
  '升级前排在平台队列里的 @ 项（%s）：放行时拒收，相位落 error，主模型与外部进程都没收到',
  async (_name, extra) => {
    const { home, fixture, model, host, first } = await runningHost();
    try {
      host.sessions.enqueue('parent', {
        id: 'legacy-queued',
        at: Date.now(),
        text: '@agent{codex|Codex} 升级前排队',
        sandboxMode: 'read-only',
        ...extra,
      });

      model.finish('parent');
      await first;
      await pollExternal(() => host.sessions.require('parent').phase).toBe('error');
      expect(host.sessions.queueOf('parent')).toEqual([]);
      expect(model.started).toEqual(['主模型这一轮']);
      expect(fixture.starts).toEqual([]);
      expect(await externalTasks(host, 'parent')).toEqual([]);
    } finally {
      await host.closePluginDataScopes();
      await host.releaseSessionLocks();
      await disposeTestHost(host, home);
    }
  },
  30_000,
);
