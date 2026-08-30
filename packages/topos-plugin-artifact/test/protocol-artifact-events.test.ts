/**
 * 增补四 · 交付面的两个事件（`topos-artifacts` design D8，tasks 8.1–8.3）。
 *
 * 三件事必须同时成立，缺一条这次增补就不该发生：
 *
 *  1. 两个事件编解码往返稳定，且是**协议已定义的类型**而不是逃生舱兜住的东西；
 *  2. 线上**没有下载地址**——只有不透明定位符。授权属于宿主，协议不该假设存在 HTTP；
 *  3. 它属**次版本**增补：老端把新类型当未知，经 `$unknown` 原样接住并降级呈现，
 *     且解码器没有因此多出任何新的必填校验。
 */
import { describe, expect, it } from 'vitest';

import type { Artifact } from '@/artifact';
import { artifactPublishedEvent, artifactSupersededEvent, artifactViewOf } from '@/artifact';
import { decodeServerFrame, encodeFrame } from '@core/protocol/codec';
import { isAgentEventType, isUnknownAgentEvent, unknownAgentEvent } from '@core/protocol/events';
import type { ArtifactPublishedEvent, ArtifactView } from '@core/protocol/events';
import type { EventFrame } from '@core/protocol/frames';
import { PROTOCOL_MAJOR_VERSION } from '@core/protocol/version';

const head = { v: PROTOCOL_MAJOR_VERSION, runId: 'run-1', seq: 1, ts: 1 } as const;

const line = (raw: Record<string, unknown>): string => JSON.stringify(raw);

const LOCATOR = 'a'.repeat(64);

const artifact = (overrides: Partial<Artifact> = {}): Artifact => ({
  id: 'art-1',
  workspaceId: 'ws-1',
  origin: {
    sessionId: 'sess-1',
    runId: 'run-1',
    workItemId: 'w-1',
    tool: 'artifact_publish',
    via: 'publish',
  },
  name: 'report.pdf',
  labels: ['季度'],
  kind: 'document',
  mediaType: 'application/pdf',
  bytes: 2_400_000,
  digest: 'd'.repeat(64),
  locator: LOCATOR,
  createdAt: 1_700_000_000_000,
  ...overrides,
});

function eventOf(wire: string): unknown {
  const decoded = decodeServerFrame(wire);
  if (!decoded.ok) {
    throw new Error(`解码失败：${decoded.error.code}`);
  }
  if (decoded.frame.kind !== 'event') {
    throw new Error(`不是事件帧：${decoded.frame.kind}`);
  }
  return decoded.frame.event;
}

const frameOf = (
  event: ArtifactPublishedEvent | ReturnType<typeof artifactSupersededEvent>,
): EventFrame => ({
  ...head,
  kind: 'event',
  event,
});

describe('两个交付面事件的编解码往返', () => {
  it('发布事件往返之后与原对象逐字段相等，且是协议已定义的类型', () => {
    const event = artifactPublishedEvent(artifact());

    const roundTripped = eventOf(encodeFrame(frameOf(event)));

    expect(roundTripped).toEqual(event);
    expect(isAgentEventType('artifact.published')).toBe(true);
  });

  it('取代事件只带两个标识，往返之后不多不少', () => {
    const event = artifactSupersededEvent('art-1', 'art-2');

    expect(eventOf(encodeFrame(frameOf(event)))).toEqual({
      type: 'artifact.superseded',
      id: 'art-1',
      by: 'art-2',
    });
    expect(Object.keys(event).sort()).toEqual(['by', 'id', 'type']);
    expect(isAgentEventType('artifact.superseded')).toBe(true);
  });

  it('带预览摘要的发布事件同样往返稳定', () => {
    const event = artifactPublishedEvent(artifact(), { excerpt: '第一行\n第二行', pages: 12 });

    expect(eventOf(encodeFrame(frameOf(event)))).toEqual(event);
    expect(event.artifact.preview).toEqual({ excerpt: '第一行\n第二行', pages: 12 });
  });

  it('缩略图也只是定位符，与正文定位符同一种不透明形态', () => {
    const event = artifactPublishedEvent(artifact(), { thumbnail: 'b'.repeat(64) });

    expect(event.artifact.preview).toEqual({ thumbnail: 'b'.repeat(64) });
  });

  it('可展示资源只携带定位符与媒体类型，不携带宿主地址', () => {
    const event = artifactPublishedEvent(artifact(), {
      resource: { locator: 'preview-pdf', mediaType: 'application/pdf' },
    });

    expect(eventOf(encodeFrame(frameOf(event)))).toEqual(event);
    expect(event.artifact.preview?.resource).toEqual({
      locator: 'preview-pdf',
      mediaType: 'application/pdf',
    });
  });
});

describe('线上只有定位符，没有下载地址', () => {
  /** 视图里出现的**全部**字符串，含嵌套。断言"没有地址"必须看到每一个。 */
  function stringsOf(value: unknown): string[] {
    if (typeof value === 'string') {
      return [value];
    }
    if (Array.isArray(value)) {
      return value.flatMap(stringsOf);
    }
    if (typeof value === 'object' && value !== null) {
      return Object.values(value).flatMap(stringsOf);
    }
    return [];
  }

  it('事件里没有任何一段值看着像可直接取回的地址', () => {
    const wire = encodeFrame(frameOf(artifactPublishedEvent(artifact())));

    const values = stringsOf(JSON.parse(wire));

    expect(values.filter((value) => /^[a-z][a-z0-9+.-]*:\/\//i.test(value))).toEqual([]);
    expect(
      values.filter((value) => value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value)),
    ).toEqual([]);
  });

  it('视图的字段名里没有 url / href / download 这类"地址"的说法', () => {
    const keys: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        for (const [key, nested] of Object.entries(value)) {
          keys.push(key);
          walk(nested);
        }
      }
    };

    walk(artifactViewOf(artifact(), { thumbnail: 'b'.repeat(64) }));

    expect(keys.filter((key) => /url|uri|href|download|endpoint|link/i.test(key))).toEqual([]);
  });

  it('产物上多出来的字段一律不上线：视图是逐字段挑的，不是整体转发', () => {
    const smuggled = {
      ...artifact(),
      downloadUrl: 'https://127.0.0.1/x',
      sourcePath: '/home/me/secret/report.pdf',
    } as Artifact;

    const view = artifactViewOf(smuggled);

    expect(Object.keys(view).sort()).toEqual([
      'bytes',
      'createdAt',
      'digest',
      'id',
      'kind',
      'labels',
      'locator',
      'mediaType',
      'name',
      'origin',
    ]);
  });

  it('溯源不带会话标识：事件流本身就属于某次会话，重复携带只会造出矛盾', () => {
    const view = artifactViewOf(
      artifact({
        origin: {
          sessionId: 'sess-9',
          runId: 'run-9',
          workItemId: 'w-9',
          tool: 't',
          via: 'publish',
        },
      }),
    );

    expect(view.origin).toEqual({ runId: 'run-9', workItemId: 'w-9', tool: 't' });
  });

  it('工作区标识与版本链也不上线：它们是资料库内部的账，不是呈现所需', () => {
    const view: ArtifactView = artifactViewOf(artifact({ supersedes: 'art-0', pinned: true }));

    expect(Object.hasOwn(view, 'workspaceId')).toBe(false);
    expect(Object.hasOwn(view, 'supersedes')).toBe(false);
    expect(Object.hasOwn(view, 'pinned')).toBe(false);
  });

  it('预览里多塞的字段同样进不来——提供方是宿主实现的，除了这里没人拦', () => {
    const event = artifactPublishedEvent(artifact(), {
      excerpt: '一',
      downloadUrl: 'https://127.0.0.1/x',
    } as never);

    expect(event.artifact.preview).toEqual({ excerpt: '一' });
  });

  it('预览全空时压根不写这个字段，而不是留一个空对象让界面判空', () => {
    expect(Object.hasOwn(artifactViewOf(artifact(), {}), 'preview')).toBe(false);
  });
});

describe('属次版本增补 · 老端安全降级', () => {
  it('老端把新事件当未知类型接住，载荷原样保留、转发回去逐字节一致', () => {
    const payload = { type: 'artifact.published', artifact: artifactViewOf(artifact()) };
    const escaped = unknownAgentEvent('artifact.published', payload);

    // 逃生舱只包不改：老端转发出去的帧与它收到的那一帧是同一串字节。
    expect(isUnknownAgentEvent(escaped)).toBe(true);
    expect(encodeFrame({ ...head, kind: 'event', event: escaped })).toBe(
      line({ ...head, kind: 'event', event: payload }),
    );
  });

  it('增补没给解码器加任何新的必填校验：字段残缺的产物事件照收不误', () => {
    // 老发送端不会发这两个事件，但**更老的形状**必须照收——次版本增补一旦让
    // 解码器多出一条必填校验，"次版本不同则接受"这条当场作废。
    const decoded = decodeServerFrame(
      line({ ...head, kind: 'event', event: { type: 'artifact.published' } }),
    );

    expect(decoded.ok).toBe(true);
  });

  it('取代事件对老端只是未知类型，降级后退回"两个版本并列"——那本来就是合法形态', () => {
    const payload = { type: 'artifact.superseded', id: 'art-1', by: 'art-2' };

    const escaped = unknownAgentEvent('artifact.superseded', payload);

    expect(escaped.payload).toEqual(payload);
    expect(escaped.unknownType).toBe('artifact.superseded');
  });
});
