/**
 * 前向兼容：主版本拒、次版本收，未知类型与未知字段一律忽略而非报错。
 *
 * 这组用例守的是插件生态的地基——三方插件注定会发出宿主不认识的事件，
 * 一旦"未知即失败"，整条链路就只能锁死在同一个版本上。
 */
import { describe, expect, it } from 'vitest';

import { decodeFrame, decodeServerFrame, encodeFrame } from '@/protocol/codec';
import { UNKNOWN_EVENT_TYPE } from '@/protocol/events';
import { UNKNOWN_REQUEST_TYPE } from '@/protocol/requests';
import { PROTOCOL_MAJOR_VERSION, PROTOCOL_MINOR_VERSION } from '@/protocol/version';

const head = { v: PROTOCOL_MAJOR_VERSION, runId: 'run-1', seq: 1, ts: 1 } as const;

const line = (raw: Record<string, unknown>): string => JSON.stringify(raw);

describe('前向兼容 · 主版本不同则拒绝', () => {
  it('主版本高于本端时给出可读拒绝，并指明版本不匹配', () => {
    const decoded = decodeServerFrame(
      line({
        ...head,
        v: PROTOCOL_MAJOR_VERSION + 1,
        kind: 'event',
        event: { type: 'run.started' },
      }),
    );

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(decoded.error.code).toBe('unsupported-version');
    expect(decoded.error.mismatch).toMatchObject({
      received: PROTOCOL_MAJOR_VERSION + 1,
      relation: 'newer',
    });
  });

  it('主版本不受支持且载荷本身也非法时，只报版本不匹配，不去解析载荷', () => {
    const decoded = decodeServerFrame(
      line({ ...head, v: 99, vMinor: 3, kind: 'event', event: { type: 42 } }),
    );

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    // 若先解析载荷，这里报的会是 invalid-field（event.type 不是字符串）
    expect(decoded.error.code).toBe('unsupported-version');
    expect(decoded.error.field).toBe('v');
  });
});

describe('前向兼容 · 次版本不同则接受', () => {
  it('次版本高于本端的帧被正常解码', () => {
    const decoded = decodeServerFrame(
      line({
        ...head,
        vMinor: PROTOCOL_MINOR_VERSION + 5,
        kind: 'event',
        event: { type: 'message.delta', channel: 'answer', text: '你好' },
      }),
    );

    expect(decoded.ok).toBe(true);
    if (!decoded.ok || decoded.frame.kind !== 'event') {
      return;
    }
    expect(decoded.frame.vMinor).toBe(PROTOCOL_MINOR_VERSION + 5);
    expect(decoded.frame.event).toEqual({ type: 'message.delta', channel: 'answer', text: '你好' });
  });

  it('次版本更高、且载荷里带着本端不认识的东西时，一样收下', () => {
    const decoded = decodeServerFrame(
      line({
        ...head,
        vMinor: 9,
        kind: 'event',
        event: { type: 'run.started', sessionId: 's-1', budgetHint: { tokens: 100 } },
      }),
    );

    expect(decoded.ok).toBe(true);
    if (!decoded.ok || decoded.frame.kind !== 'event') {
      return;
    }
    expect(decoded.frame.event).toEqual({
      type: 'run.started',
      sessionId: 's-1',
      budgetHint: { tokens: 100 },
    });
  });

  it('缺省次版本即 0，老发送端发出的帧恰好就是 x.0', () => {
    const decoded = decodeServerFrame(
      line({ ...head, kind: 'event', event: { type: 'run.started' } }),
    );

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.frame.vMinor).toBeUndefined();
  });
});

describe('前向兼容 · 未知事件类型', () => {
  const pluginEvent = {
    type: 'plugin.chart.rendered',
    chartId: 'c-1',
    meta: { series: 3 },
  } as const;

  it('未知事件解码成功，载荷原样保留在逃生舱里', () => {
    const decoded = decodeServerFrame(line({ ...head, kind: 'event', event: { ...pluginEvent } }));

    expect(decoded.ok).toBe(true);
    if (!decoded.ok || decoded.frame.kind !== 'event') {
      return;
    }
    expect(decoded.frame.event).toEqual({
      type: UNKNOWN_EVENT_TYPE,
      unknownType: 'plugin.chart.rendered',
      payload: pluginEvent,
    });
  });

  it('未知事件不影响帧头，seq / runId 照常可用于续传', () => {
    const decoded = decodeServerFrame(
      line({ ...head, seq: 42, kind: 'event', event: { ...pluginEvent } }),
    );

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect([decoded.frame.seq, decoded.frame.runId]).toEqual([42, 'run-1']);
  });

  it('解码再编码与收到时逐字节一致，中转不磨掉未知信息', () => {
    const wire = line({ ...head, kind: 'event', event: { ...pluginEvent } });

    const decoded = decodeServerFrame(wire);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }

    expect(encodeFrame(decoded.frame)).toBe(wire);
  });

  it('一批帧里混入未知事件时，其余帧照常解码——未知不拖垮整条流', () => {
    const lines = [
      line({ ...head, seq: 1, kind: 'event', event: { type: 'run.started' } }),
      line({ ...head, seq: 2, kind: 'event', event: { ...pluginEvent } }),
      line({ ...head, seq: 3, kind: 'event', event: { type: 'run.finished', status: 'ok' } }),
    ];

    const results = lines.map((one) => decodeFrame(one));

    expect(results.map((r) => r.ok)).toEqual([true, true, true]);
  });

  it('event.type 根本不是字符串时仍判为非法——那是帧残缺，不是版本差异', () => {
    const decoded = decodeServerFrame(line({ ...head, kind: 'event', event: { type: 42 } }));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect([decoded.error.code, decoded.error.field]).toEqual(['invalid-field', 'event.type']);
  });
});

describe('前向兼容 · 未知请求类型', () => {
  const pluginRequest = { type: 'plugin.confirm', title: '要发布吗？' } as const;

  it('未知请求解码成功，id 与载荷都在，界面仍可回 unavailable', () => {
    const decoded = decodeServerFrame(
      line({ ...head, kind: 'request', id: 'req-9', request: { ...pluginRequest } }),
    );

    expect(decoded.ok).toBe(true);
    if (!decoded.ok || decoded.frame.kind !== 'request') {
      return;
    }
    expect(decoded.frame.id).toBe('req-9');
    expect(decoded.frame.request).toEqual({
      type: UNKNOWN_REQUEST_TYPE,
      unknownType: 'plugin.confirm',
      payload: pluginRequest,
    });
  });

  it('未知请求解码再编码同样原样还原', () => {
    const wire = line({ ...head, kind: 'request', id: 'req-9', request: { ...pluginRequest } });

    const decoded = decodeServerFrame(wire);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }

    expect(encodeFrame(decoded.frame)).toBe(wire);
  });

  it('未知请求缺少 id 时仍判为非法——没有 id 就无法作答', () => {
    const decoded = decodeServerFrame(line({ ...head, kind: 'request', request: pluginRequest }));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect([decoded.error.code, decoded.error.field]).toEqual(['missing-field', 'id']);
  });
});

describe('前向兼容 · 未知字段一律忽略', () => {
  it.each([
    [
      '帧头多字段',
      { ...head, traceId: 'tr-1', kind: 'event', event: { type: 'run.started' } },
      'event',
    ],
    [
      '已知事件多字段',
      { ...head, kind: 'event', event: { type: 'notice', level: 'info', message: 'm', tag: 'x' } },
      'event',
    ],
    [
      '已知请求多字段',
      {
        ...head,
        kind: 'request',
        id: 'req-1',
        request: { type: 'input', prompt: '？', hintKind: 'slider' },
      },
      'request',
    ],
    [
      '越界信息多字段',
      {
        ...head,
        kind: 'request',
        id: 'req-1',
        request: {
          type: 'permission',
          violation: { kind: 'host.tool', tool: 'publish', futureField: 1 },
        },
      },
      'request',
    ],
  ])('%s 不导致校验失败', (_name, raw, kind) => {
    const decoded = decodeServerFrame(line(raw));

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.frame.kind).toBe(kind);
  });

  it('多余字段被保留而非剔除，中转方不会磨掉它们', () => {
    const raw = {
      ...head,
      traceId: 'tr-1',
      kind: 'event',
      event: { type: 'notice', level: 'info', message: 'm', tag: 'x' },
    };

    const decoded = decodeServerFrame(line(raw));
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }

    expect(JSON.parse(encodeFrame(decoded.frame))).toEqual(raw);
  });

  it('应答载荷刻意不设逃生舱：未知应答类型仍被拒绝', () => {
    // 应答只回应本端确实发出过的请求；认不出它的类型，说明这条应答本就不该存在。
    const decoded = decodeFrame(
      line({ ...head, kind: 'reply', id: 'req-1', payload: { type: 'plugin.confirm' } }),
    );

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect([decoded.error.code, decoded.error.field]).toEqual(['invalid-field', 'payload.type']);
  });
});
