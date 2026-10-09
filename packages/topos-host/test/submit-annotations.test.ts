/**
 * `session.submit` 的 `annotations`（U20）：宿主只守形状，不读内容；排队时原样留在内部
 * 队列，公开队列快照原样回显（这是客户端自己交的数据）。
 */
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { submitAnnotationsOf } from '@/submit-annotations.js';
import type { AgentEnvelope } from '@/types.js';

import { openWorkspace, provisionModel, withHost } from '@test/support.js';

describe('提交附注的形状', () => {
  it('普通对象、键为插件标识、值为普通对象时按 JSON 归一后收下', () => {
    expect(submitAnnotationsOf(undefined)).toBeUndefined();
    expect(
      submitAnnotationsOf({ '@scope/plugin': { project: '/p', skip: undefined }, plain: {} }),
    ).toEqual({ '@scope/plugin': { project: '/p' }, plain: {} });
  });

  it.each([
    ['不是对象', 'text'],
    ['是数组', [{}]],
    ['键不是插件标识', { 'Not A Plugin': {} }],
    ['值不是对象', { '@scope/plugin': 'project' }],
    ['值是数组', { '@scope/plugin': [] }],
    ['值不是普通对象', { '@scope/plugin': new Date(0) }],
    ['超过 8 项', Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`p${String(i)}`, {}]))],
    ['序列化超过 16 KiB', { '@scope/plugin': { text: 'x'.repeat(16 * 1024) } }],
  ])('%s 时当场拒绝', (_label, value) => {
    expect(() => submitAnnotationsOf(value)).toThrow(
      expect.objectContaining({ code: 'INVALID_PARAMS' }),
    );
  });
});

describe('附注穿过 session.submit', () => {
  it('排队的一句在公开快照里原样回显附注；形状不对整次提交被拒', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession('s1', 'w1');
      const envelopes: AgentEnvelope[] = [];
      const listener = (envelope: AgentEnvelope) => {
        envelopes.push(envelope);
      };
      host.onEnvelope(listener);
      host.attach(listener, 's1');
      host.sessions.setPhase('s1', 'running');
      const annotations = { '@scope/plugin': { project: '/p' } };
      const submit = (value: unknown) =>
        dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'submit',
          method: 'session.submit',
          params: { sessionId: 's1', text: '排队', sandboxMode: 'read-only', annotations: value },
        });

      await expect(submit(annotations)).resolves.not.toHaveProperty('error');
      expect(host.sessions.queueOf('s1')[0]?.annotations).toEqual(annotations);
      const last = envelopes.filter((envelope) => envelope.type === 'queue').at(-1);
      expect(last?.type === 'queue' ? last.items : undefined).toEqual([
        expect.objectContaining({ text: '排队', annotations }),
      ]);

      await expect(submit({ '@scope/plugin': 'project' })).resolves.toHaveProperty('error');
      expect(host.sessions.queueOf('s1')).toHaveLength(1);
    });
  });
});
