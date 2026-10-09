/**
 * 交付面的两种帧（`topos-artifacts` design D8；硬切 C3a 改为本插件命名空间）。
 *
 * 三件事必须同时成立：
 *
 *  1. 两种帧是 `plugin.<pluginKey>.<local>` 命名空间事件，平台协议**不认识**它们，
 *     经 `$unknown` 原样往返；本插件自己能把它们认回来；
 *  2. 线上**没有下载地址**——只有不透明定位符。授权属于宿主，协议不该假设存在 HTTP；
 *  3. 两种帧都带平台通用渲染要读的 `display`（一个 `files` 文件块）与 `message`。
 */
import { describe, expect, it } from 'vitest';

import { parsePluginEventType } from '@topos/plugin-contract';

import type { Artifact } from '@/artifact';
import { artifactPublishedEvent, artifactSupersededEvent, artifactViewOf } from '@/artifact';
import {
  ARTIFACT_PUBLISHED_EVENT,
  ARTIFACT_SUPERSEDED_EVENT,
  artifactFrameOf,
  type ArtifactPublishedPayload,
  type ArtifactSupersededPayload,
  type ArtifactView,
} from '@/artifact/view';
import { ARTIFACT_PLUGIN_ID } from '@/identity';
import { decodeServerFrame, encodeFrame } from '@core/protocol/codec';
import { extensionDisplayOf } from '@core/protocol/projection-materialization';
import { isAgentEventType, type UnknownAgentEvent } from '@core/protocol/events';
import type { EventFrame } from '@core/protocol/frames';
import { PROTOCOL_MAJOR_VERSION } from '@core/protocol/version';

const head = { v: PROTOCOL_MAJOR_VERSION, runId: 'run-1', seq: 1, ts: 1 } as const;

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

const frameOf = (event: UnknownAgentEvent): EventFrame => ({ ...head, kind: 'event', event });

function publishedPayload(event: UnknownAgentEvent): ArtifactPublishedPayload {
  return event.payload as ArtifactPublishedPayload;
}

describe('两种交付面帧是本插件的命名空间事件', () => {
  it('线上类型由插件 id 派生，平台协议不认识它们', () => {
    expect(parsePluginEventType(ARTIFACT_PUBLISHED_EVENT)).toMatchObject({
      pluginId: ARTIFACT_PLUGIN_ID,
      local: 'published',
    });
    expect(parsePluginEventType(ARTIFACT_SUPERSEDED_EVENT)).toMatchObject({
      pluginId: ARTIFACT_PLUGIN_ID,
      local: 'superseded',
    });
    expect(isAgentEventType(ARTIFACT_PUBLISHED_EVENT)).toBe(false);
    expect(isAgentEventType(ARTIFACT_SUPERSEDED_EVENT)).toBe(false);
  });

  it('发布帧往返之后与原对象逐字段相等，且本插件认得回来', () => {
    const event = artifactPublishedEvent(artifact());

    const roundTripped = eventOf(encodeFrame(frameOf(event))) as UnknownAgentEvent;

    expect(roundTripped).toEqual(event);
    expect(artifactFrameOf(roundTripped)).toEqual({
      kind: 'published',
      artifact: artifactViewOf(artifact()),
    });
  });

  it('发布帧带通用 display 与 message：display 只有一个文件块，平台照它画出这一份', () => {
    const view = artifactViewOf(artifact());
    const payload = publishedPayload(artifactPublishedEvent(artifact()));

    expect(payload.type).toBe(ARTIFACT_PUBLISHED_EVENT);
    expect(payload.display.title.length).toBeGreaterThan(0);
    expect(payload.display.blocks).toEqual([
      {
        kind: 'files',
        files: [
          {
            id: view.id,
            name: view.name,
            bytes: view.bytes,
            mediaType: view.mediaType,
            locator: view.locator,
          },
        ],
      },
    ]);
    // 平台封存判据收得下它：线上这份描述是合法的通用描述。
    expect(extensionDisplayOf(payload.display)).toEqual(payload.display);
    expect(payload.message).toContain('report.pdf');
  });

  it('取代帧带两个标识、一行 message，以及取代者那一份文件（replaces 指向旧版）', () => {
    const next = artifact({ id: 'art-2', supersedes: 'art-1' });
    const event = artifactSupersededEvent('art-1', next);
    const roundTripped = eventOf(encodeFrame(frameOf(event))) as UnknownAgentEvent;
    const payload = event.payload as ArtifactSupersededPayload;

    expect(roundTripped).toEqual(event);
    expect(Object.keys(payload).sort()).toEqual(['by', 'display', 'id', 'message', 'type']);
    expect(payload.display.blocks[0].files[0]).toMatchObject({ id: 'art-2', replaces: 'art-1' });
    expect(extensionDisplayOf(payload.display)).toEqual(payload.display);
    expect(artifactFrameOf(roundTripped)).toEqual({ kind: 'superseded', id: 'art-1', by: 'art-2' });
  });

  it('带预览摘要的发布帧同样往返稳定', () => {
    const event = artifactPublishedEvent(artifact(), { excerpt: '第一行\n第二行', pages: 12 });

    expect(eventOf(encodeFrame(frameOf(event)))).toEqual(event);
    expect(publishedPayload(event).artifact.preview).toEqual({
      excerpt: '第一行\n第二行',
      pages: 12,
    });
  });

  it('缩略图也只是定位符，与正文定位符同一种不透明形态', () => {
    const event = artifactPublishedEvent(artifact(), { thumbnail: 'b'.repeat(64) });

    expect(publishedPayload(event).artifact.preview).toEqual({ thumbnail: 'b'.repeat(64) });
  });

  it('可展示资源只携带定位符与媒体类型，不携带宿主地址', () => {
    const event = artifactPublishedEvent(artifact(), {
      resource: { locator: 'preview-pdf', mediaType: 'application/pdf' },
    });

    expect(eventOf(encodeFrame(frameOf(event)))).toEqual(event);
    expect(publishedPayload(event).artifact.preview?.resource).toEqual({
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

    expect(publishedPayload(event).artifact.preview).toEqual({ excerpt: '一' });
  });

  it('预览全空时压根不写这个字段，而不是留一个空对象让界面判空', () => {
    expect(Object.hasOwn(artifactViewOf(artifact(), {}), 'preview')).toBe(false);
  });
});

describe('认帧是防御性的', () => {
  it('别的插件的帧、残缺的帧一律认不出', () => {
    expect(
      artifactFrameOf({
        type: '$unknown',
        unknownType: 'plugin.p_other.published',
        payload: { artifact: { id: 'x' } },
      }),
    ).toBeUndefined();
    expect(
      artifactFrameOf({
        type: '$unknown',
        unknownType: ARTIFACT_PUBLISHED_EVENT,
        payload: { artifact: {} },
      }),
    ).toBeUndefined();
    expect(
      artifactFrameOf({ type: '$unknown', unknownType: ARTIFACT_SUPERSEDED_EVENT, payload: {} }),
    ).toBeUndefined();
    expect(artifactFrameOf({ type: 'notice', level: 'info', message: 'x' })).toBeUndefined();
  });

  it('解码器不为本插件的帧加任何必填校验：字段残缺的帧照样上线', () => {
    const decoded = decodeServerFrame(
      JSON.stringify({ ...head, kind: 'event', event: { type: ARTIFACT_PUBLISHED_EVENT } }),
    );

    expect(decoded.ok).toBe(true);
  });
});
