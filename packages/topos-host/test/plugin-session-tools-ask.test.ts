/**
 * **会话工具访问里的工具向用户提问：走宿主真实的提问通道。**
 *
 * 夹具与 `plugin-session-tools.test.ts` 同一份，另给示例插件乙加一件提问工具：执行中从本次装配的
 * 配置里取提问通道问一次。断言落在宿主状态上：待答名单、会话相位、宿主发出的帧、迟到应答的
 * 返回值，以及工具从通道拿到的结局。
 *
 * - Wire：从提交入口进，认领者甲在 `start` 里调乙的提问工具，卡停在宿主上，作答后工具拿到答案；
 * - 调用方撤回 → 撤卡、工具拿到取消；
 * - 与审批卡、越界申请共用一条队尾，一次只出一张；
 * - 收场、收回认领、用户停止 → 停着的提问以取消撤下；
 * - 已收场的调用、认领收回后才提问的工具，都不出卡；无人值守仍不提供工具。
 */
import { describe, expect, it, vi } from 'vitest';

import type { PluginSessionControl, PluginSessionToolOutcome } from '@topos/plugin-node-api';

import type { ToposHost } from '@/host.js';
import { releaseSessionClaim } from '@/plugin-session-control.js';

import {
  ACCESS,
  ASKING_TOOL,
  ASK_REQUEST,
  CLAIMER,
  DETACHED,
  GATED_TOOL,
  LATE,
  SESSION,
  allow,
  callOptions,
  claimed,
  hostOptions,
  parked,
  toolAccessFixture,
} from '@test/plugin-session-tools-support.js';
import { withHost } from '@test/support.js';

function answerInput(host: ToposHost, id: string) {
  return host.answerRequest('s1', id, { type: 'input', outcome: 'answered', value: '示例答复' });
}

describe('从提交入口走通：认领者调用的工具向用户提问', () => {
  it('卡停在宿主的待答名单上，会话在等输入、请求帧已发出；作答后工具拿到答案', async () => {
    const fixture = await toolAccessFixture({ asker: true });
    let settled: Promise<PluginSessionToolOutcome> | undefined;
    fixture.onStart(() => {
      settled = fixture.controls
        .get(CLAIMER.id)!
        .tools(SESSION, ACCESS)
        .call(ASKING_TOOL, { q: '示例' }, callOptions('native-1'));
    });
    await withHost(async (host) => {
      await claimed(host, fixture);
      const [slot] = await parked(host);

      expect(slot!.request).toEqual(ASK_REQUEST);
      expect(host.sessions.require('s1').phase).toBe('needs-input');
      expect(JSON.stringify(host.sessions.framesAfter('s1', 0))).toContain(slot!.id);
      expect(fixture.asking.answers).toEqual([]);

      expect(answerInput(host, slot!.id)).toBe(true);
      const outcome = await settled!;

      expect(outcome.status).toBe('ok');
      expect(fixture.asking.answers).toEqual([
        expect.objectContaining({ outcome: 'answered', value: '示例答复' }),
      ]);
      expect(host.requests.list('s1')).toEqual([]);
    }, hostOptions(fixture));
  });
});

describe('撤回与排队', () => {
  it('调用方撤回：卡从待答名单撤下，工具拿到取消，迟到的应答不作数', async () => {
    const fixture = await toolAccessFixture({ asker: true });
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const withdrawn = new AbortController();
      const running = control
        .tools(SESSION, ACCESS)
        .call(ASKING_TOOL, { q: '示例' }, callOptions('native-1', withdrawn.signal));
      const [slot] = await parked(host);

      withdrawn.abort();

      await expect(running).resolves.toMatchObject({ status: 'cancelled' });
      await vi.waitFor(() => expect(fixture.asking.answers).toHaveLength(1));
      expect(fixture.asking.answers[0]).toMatchObject({ outcome: 'cancelled' });
      expect(host.requests.list('s1')).toEqual([]);
      expect(answerInput(host, slot!.id)).toBe(false);
    }, hostOptions(fixture));
  });

  it('一张审批卡停着时工具提问：排在它后面，任何时刻只停着一张', async () => {
    const fixture = await toolAccessFixture({ asker: true });
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const access = control.tools(SESSION, ACCESS);
      const gated = access.call(GATED_TOOL, {}, callOptions('native-1'));
      const [approval] = await parked(host);
      const asking = access.call(ASKING_TOOL, { q: '示例' }, callOptions('native-2'));
      await vi.waitFor(() => expect(fixture.asking.started).toBe(1));

      // 工具已经向通道发问，但审批卡还停着：提问不出卡。
      expect(host.requests.list('s1').map(({ request }) => request.type)).toEqual(['permission']);

      expect(allow(host, approval!.id)).toBe(true);
      await expect(gated).resolves.toMatchObject({ status: 'ok' });
      const [question] = await parked(host);
      expect(question!.request.type).toBe('input');
      expect(answerInput(host, question!.id)).toBe(true);
      await expect(asking).resolves.toMatchObject({ status: 'ok' });
    }, hostOptions(fixture));
  });
});

describe('认领结束时停着的提问以取消撤下', () => {
  // 工具提问时不带调用信号：撤卡只能靠认领自己记下的槽，而不是调用信号中止后的收卡。
  it.each([
    ['认领者收场', (control: PluginSessionControl) => control.settled(SESSION)],
    [
      '平台收回认领',
      (_control: PluginSessionControl, host: ToposHost) => releaseSessionClaim(host, 's1'),
    ],
  ] as const)('%s', async (_label, end) => {
    const fixture = await toolAccessFixture({ asker: true });
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      void control
        .tools(SESSION, ACCESS)
        .call(ASKING_TOOL, { q: DETACHED }, callOptions('native-1'));
      const [slot] = await parked(host);

      await end(control, host);

      expect(host.requests.list('s1')).toEqual([]);
      await vi.waitFor(() => expect(fixture.asking.answers).toHaveLength(1));
      expect(fixture.asking.answers[0]).toMatchObject({ outcome: 'cancelled' });
      expect(answerInput(host, slot!.id)).toBe(false);
    }, hostOptions(fixture));
  });

  it('用户停止：停着的提问以取消撤下；之后再调用照常出卡', async () => {
    const fixture = await toolAccessFixture({ asker: true });
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      control.onStop(SESSION, () => undefined);
      const access = control.tools(SESSION, ACCESS);
      const first = access.call(ASKING_TOOL, { q: DETACHED }, callOptions('native-1'));
      await parked(host);

      host.interruptSession('s1');

      await first;
      expect(host.requests.list('s1')).toEqual([]);
      expect(fixture.asking.answers[0]).toMatchObject({ outcome: 'cancelled' });

      const next = access.call(ASKING_TOOL, { q: '示例' }, callOptions('native-2'));
      const [slot] = await parked(host);
      expect(answerInput(host, slot!.id)).toBe(true);
      await expect(next).resolves.toMatchObject({ status: 'ok' });
    }, hostOptions(fixture));
  });
});

describe('不在认领中的提问不出卡', () => {
  it('收场之后的调用：以取消结算，工具不执行，不出卡', async () => {
    const fixture = await toolAccessFixture({ asker: true });
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const access = control.tools(SESSION, ACCESS);
      await control.settled(SESSION);

      const outcome = await access.call(ASKING_TOOL, { q: '示例' }, callOptions('native-1'));

      expect(outcome.status).toBe('cancelled');
      expect(fixture.asking.started).toBe(0);
      expect(host.requests.list('s1')).toEqual([]);
    }, hostOptions(fixture));
  });

  it('工具执行到一半认领被收回、之后才提问：通道判不可用，不出卡', async () => {
    const fixture = await toolAccessFixture({ asker: true });
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      void control.tools(SESSION, ACCESS).call(ASKING_TOOL, { q: LATE }, callOptions('native-1'));
      await vi.waitFor(() => expect(fixture.asking.started).toBe(1));

      releaseSessionClaim(host, 's1');
      fixture.openLate();

      await vi.waitFor(() => expect(fixture.asking.answers).toHaveLength(1));
      expect(fixture.asking.answers[0]).toMatchObject({ outcome: 'unavailable' });
      expect(host.requests.list('s1')).toEqual([]);
    }, hostOptions(fixture));
  });

  it('无人值守：提问工具不可见也调不到，不出卡', async () => {
    const fixture = await toolAccessFixture({ asker: true });
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const access = control.tools(SESSION, { ...ACCESS, unattended: true });

      expect(await access.list()).toEqual([]);
      const outcome = await access.call(ASKING_TOOL, { q: '示例' }, callOptions('native-1'));

      expect(outcome.status).toBe('rejected');
      expect(fixture.asking.started).toBe(0);
      expect(host.requests.list('s1')).toEqual([]);
    }, hostOptions(fixture));
  });
});
