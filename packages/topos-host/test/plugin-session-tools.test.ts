/**
 * **会话工具访问（`PluginSessionControl.tools`）穿过真实宿主。**
 *
 * 夹具是三个中性示例插件，平台不认识它们。断言落在用户与审计看得见的地方：待答名单、会话相位、
 * 宿主发出的帧、工具的执行次数与收到的入参、两本审计账。
 *
 * - Wire：从提交入口进，认领者在 `start` 里列出工具、调用、等审批、拿到结果；
 * - 可见的只有带归属的工具：平台内置工具既不在清单里，也调不到；
 * - 没认领、没声明的插件拿不到端口；无人值守不提供工具访问。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { PluginSessionToolDescriptor, PluginSessionToolOutcome } from '@topos/plugin-node-api';

import { writeDisabledCapabilities } from '@/capability-state.js';

import {
  ACCESS,
  CLAIMER,
  CLOSED_TOOL,
  GATED_TOOL,
  PROVIDER_KEY,
  SESSION,
  UNDECLARED,
  WAITING_TOOL,
  allow,
  auditOf,
  callOptions,
  claimed,
  hostOptions,
  parked,
  pending,
  toolAccessFixture,
} from '@test/plugin-session-tools-support.js';
import { withHost } from '@test/support.js';

describe('从提交入口走通：列出 → 调用 → 审批 → 结果', () => {
  it('认领者在 start 里调用别的插件贡献的工具：出一张审批卡，允许后执行一次并入账', async () => {
    const fixture = await toolAccessFixture();
    let listed: readonly PluginSessionToolDescriptor[] | undefined;
    let settled: Promise<PluginSessionToolOutcome> | undefined;
    fixture.onStart(() => {
      const access = fixture.controls.get(CLAIMER.id)!.tools(SESSION, ACCESS);
      settled = access.list().then((tools) => {
        listed = tools;
        return access.call(GATED_TOOL, { q: '示例' }, callOptions('native-1'));
      });
    });
    await withHost(async (host) => {
      await claimed(host, fixture);
      const [slot] = await parked(host);
      const card = pending(host)[0]!;

      // 清单只有带归属的工具，字段取自工具自己的声明。
      expect(listed?.map((tool) => tool.name).sort()).toEqual(['example_b', 'example_wait']);
      expect(listed?.find((tool) => tool.name === GATED_TOOL)).toMatchObject({
        inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
      });
      // 用户看得见的：一张停着的审批卡、会话在等输入、请求帧已发出。
      expect(card.toolName).toBe(GATED_TOOL);
      expect(card.callId).toBe('native-1');
      expect(card.requester).toEqual({
        name: '示例执行方甲',
        product: 'seed-a',
        owner: CLAIMER.id,
      });
      expect(host.sessions.require('s1').phase).toBe('needs-input');
      expect(JSON.stringify(host.sessions.framesAfter('s1', 0))).toContain(slot!.id);
      expect(fixture.executed).toEqual([]);

      expect(allow(host, slot!.id)).toBe(true);
      const outcome = await settled!;

      expect(outcome.status).toBe('ok');
      expect(outcome.result.ok).toBe(true);
      expect(fixture.executed).toEqual([{ q: '示例' }]);
      expect(host.requests.list('s1')).toEqual([]);
      const audit = await auditOf(host);
      expect(audit.map((event) => [event.type, event.decision, event.requester?.owner])).toEqual([
        ['approval.requested', undefined, CLAIMER.id],
        ['approval.resolved', 'approved', CLAIMER.id],
        ['execution.resolved', undefined, CLAIMER.id],
      ]);
      // 工具行由认领者自己呈现：平台不为这类调用发工具帧。
      expect(JSON.stringify(host.sessions.framesAfter('s1', 0))).not.toContain('tool.started');
    }, hostOptions(fixture));
  });

  it('拒绝：工具不执行，结局是拒绝', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const settled = control.tools(SESSION, ACCESS).call(GATED_TOOL, {}, callOptions('native-1'));
      const [slot] = await parked(host);

      host.answerRequest('s1', slot!.id, { type: 'permission', decision: 'rejected' });

      const outcome = await settled;
      expect(outcome.status).toBe('rejected');
      expect(outcome.result.ok).toBe(false);
      expect(fixture.executed).toEqual([]);
    }, hostOptions(fixture));
  });

  it('选了按工具放行的那一档：同一认领里再调不出卡，直接执行', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const access = control.tools(SESSION, ACCESS);
      const first = access.call(GATED_TOOL, {}, callOptions('native-1'));
      const [slot] = await parked(host);
      expect(allow(host, slot!.id, (one) => one.matcher?.kind === 'tool')).toBe(true);
      await first;

      const second = await access.call(GATED_TOOL, {}, callOptions('native-2'));

      expect(second.status).toBe('ok');
      expect(fixture.executed).toHaveLength(2);
      expect(host.requests.list('s1')).toEqual([]);
    }, hostOptions(fixture));
  });
});

describe('对认领者可见的只有带归属的工具', () => {
  it('没有任何插件贡献工具：清单为空，平台内置的读文件工具调不到', async () => {
    const fixture = await toolAccessFixture({ provider: false });
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const access = control.tools(SESSION, ACCESS);
      const workspace = await host.workspaceOf('w1');
      const target = path.join(workspace.scope.root, 'note.txt');
      await workspace.process.workspaceFs.writeFile(target, 'hello');

      expect(await access.list()).toEqual([]);
      const outcome = await access.call('Read', { file_path: target }, callOptions('native-1'));

      expect(outcome.status).not.toBe('ok');
      expect(outcome.result.ok).toBe(false);
      expect(host.requests.list('s1')).toEqual([]);
    }, hostOptions(fixture));
  });

  it('贡献方被停用：它的工具不在清单里，也调不到', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      await writeDisabledCapabilities(host.process.docs, new Set([PROVIDER_KEY]));
      const access = control.tools(SESSION, ACCESS);

      expect(await access.list()).toEqual([]);
      const outcome = await access.call(GATED_TOOL, {}, callOptions('native-1'));

      expect(outcome.result.ok).toBe(false);
      expect(fixture.executed).toEqual([]);
      expect(host.requests.list('s1')).toEqual([]);
    }, hostOptions(fixture));
  });
});

describe('带归属的工具里，只有所有者清单声明了开放的那几件可见', () => {
  it('同一所有者只声明了一部分：清单只有声明的；调用没声明的与调用不存在的工具同一种结局，且不执行', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const access = control.tools(SESSION, ACCESS);

      const listed = await access.list();
      const closed = await access.call(CLOSED_TOOL, { q: '示例' }, callOptions('native-1'));
      const absent = await access.call('example_absent', {}, callOptions('native-2'));

      expect(listed.map((tool) => tool.name).sort()).toEqual([GATED_TOOL, WAITING_TOOL]);
      expect(closed.status).toBe('error');
      expect(closed.result.ok).toBe(false);
      expect({ status: closed.status, code: closed.result.code }).toEqual({
        status: absent.status,
        code: absent.result.code,
      });
      expect(fixture.executed).toEqual([]);
      expect(host.requests.list('s1')).toEqual([]);
    }, hostOptions(fixture));
  });

  it('所有者的清单不可得：它的工具一件都不可见，声明过开放的那件也调不到', async () => {
    const fixture = await toolAccessFixture({ providerManifest: false });
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const access = control.tools(SESSION, ACCESS);

      expect(await access.list()).toEqual([]);
      const outcome = await access.call(GATED_TOOL, {}, callOptions('native-1'));

      expect(outcome.status).toBe('error');
      expect(fixture.executed).toEqual([]);
      expect(host.requests.list('s1')).toEqual([]);
    }, hostOptions(fixture));
  });
});

describe('端口只签发给认领中、且声明了的插件', () => {
  it('没认领这条会话的插件：抛 PLUGIN_SESSION_NOT_OWNED', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      await claimed(host, fixture, UNDECLARED);

      expect(() => fixture.controls.get(CLAIMER.id)!.tools(SESSION, ACCESS)).toThrow(
        expect.objectContaining({ code: 'PLUGIN_SESSION_NOT_OWNED' }),
      );
    }, hostOptions(fixture));
  });

  it('认领了但清单没有声明：抛 PLUGIN_SESSION_TOOL_ACCESS_UNDECLARED', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture, UNDECLARED);

      expect(() => control.tools(SESSION, ACCESS)).toThrow(
        expect.objectContaining({ code: 'PLUGIN_SESSION_TOOL_ACCESS_UNDECLARED' }),
      );
    }, hostOptions(fixture));
  });

  it('选项不合法：当场抛 TypeError', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);

      expect(() => control.tools(SESSION, { ...ACCESS, sandboxMode: 'loose' as never })).toThrow(
        TypeError,
      );
      expect(() => control.tools(SESSION, { ...ACCESS, requester: { name: ' ' } })).toThrow(
        TypeError,
      );
    }, hostOptions(fixture));
  });

  it('无人值守：清单为空，调用以拒绝结算，不出卡也不执行', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const access = control.tools(SESSION, { ...ACCESS, unattended: true });

      expect(await access.list()).toEqual([]);
      const outcome = await access.call(GATED_TOOL, {}, callOptions('native-1'));

      expect(outcome.status).toBe('rejected');
      expect(outcome.result.ok).toBe(false);
      expect(fixture.executed).toEqual([]);
      expect(host.requests.list('s1')).toEqual([]);
    }, hostOptions(fixture));
  });
});
