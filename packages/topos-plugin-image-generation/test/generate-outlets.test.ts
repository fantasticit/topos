/**
 * **结果卡归属本插件、写进会话日志，生成的图交给资料库进「本轮产物」**（用户裁决 2026-10-30，
 * `topos-assistant-process-summary` design 裁决 6）。
 *
 * 守的三件事各对应一个实测现象：
 *
 *  1. 事件类型用旧前缀 `topos.image-generation.*` 时平台解析不出归属，结果卡落在完成摘要之外；
 *  2. 那张卡只走实时帧、不落盘，重开会话后整张消失；
 *  3. 生成的图不在「本轮产物」里，用户只能照着路径去文件管理器里找。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { AgentEvent, SessionEvent } from '@topos/core';
import { PRESENTATION_FIELD } from '@topos/core/extension';
import { parsePluginEventType } from '@topos/plugin-node-api';

import { IMAGE_GENERATED_EVENT_TYPE } from '@/events.js';
import { createGenerateTool, type LandedImageFile } from '@/generate.js';
import { IMAGE_GENERATION_PLUGIN_ID } from '@/types.js';

import { makeWorkspace, pngBytes, webpBytes, type Workspace } from './support/context.js';

let workspace: Workspace | undefined;

afterEach(() => {
  workspace?.cleanup();
  workspace = undefined;
});

const PACKAGE = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
  readonly name: string;
};

interface Outlets {
  readonly emitted: AgentEvent[];
  readonly recorded: SessionEvent[];
  readonly delivered: LandedImageFile[];
}

function outletsOf(deliver?: (file: LandedImageFile) => Promise<readonly AgentEvent[]>) {
  const seen: Outlets = { emitted: [], recorded: [], delivered: [] };
  return {
    seen,
    outlets: {
      emit: (event: AgentEvent) => seen.emitted.push(event),
      record: async (event: SessionEvent) => {
        seen.recorded.push(event);
      },
      deliver: async (file: LandedImageFile) => {
        seen.delivered.push(file);
        return deliver === undefined ? [] : deliver(file);
      },
    },
  };
}

const DELIVERED_FRAME: AgentEvent = {
  type: '$unknown',
  unknownType: 'plugin.p_example.published',
  payload: { type: 'plugin.p_example.published' },
} as AgentEvent;

describe('结果卡的事件类型', () => {
  it('平台能从事件类型解析出归属，且归属就是本包', () => {
    expect(IMAGE_GENERATION_PLUGIN_ID).toBe(PACKAGE.name);
    expect(parsePluginEventType(IMAGE_GENERATED_EVENT_TYPE)?.pluginId).toBe(PACKAGE.name);
  });
});

describe('落盘之后的三个出口', () => {
  it('结果卡写进会话日志：不进模型，封存与实时帧同一份描述', async () => {
    workspace = makeWorkspace();
    const { seen, outlets } = outletsOf();
    const tool = createGenerateTool(
      async () => ({ bytes: pngBytes(6), mediaType: 'image/png' }),
      outlets,
    );

    await tool.execute({ prompt: '一只橘猫', path: 'out/cat.png' }, workspace.context);

    expect(seen.recorded).toHaveLength(1);
    const recorded = seen.recorded[0];
    const live = seen.emitted[0];
    expect(recorded).toMatchObject({
      type: 'extension',
      extType: IMAGE_GENERATED_EVENT_TYPE,
      modelProjection: { version: 1, kind: 'none' },
      uiPresentation: { version: 1, kind: 'descriptor' },
    });
    const sealed = recorded?.type === 'extension' ? recorded.uiPresentation : undefined;
    const livePayload = live?.type === '$unknown' ? (live.payload as Record<string, unknown>) : {};
    expect(sealed).toMatchObject({ descriptor: livePayload[PRESENTATION_FIELD] });
  });

  it('生成的图交给资料库，交回的帧原样上线', async () => {
    workspace = makeWorkspace();
    const { seen, outlets } = outletsOf(async () => [DELIVERED_FRAME]);
    const tool = createGenerateTool(
      async () => ({ bytes: webpBytes(), mediaType: 'image/webp' }),
      outlets,
    );

    await tool.execute({ prompt: '一只橘猫', path: 'out/cat.png' }, workspace.context);

    expect(seen.delivered).toHaveLength(1);
    expect(seen.delivered[0]).toMatchObject({
      name: 'cat.webp',
      at: 'out/cat.webp',
      mediaType: 'image/webp',
    });
    expect(path.isAbsolute(seen.delivered[0]?.path ?? '')).toBe(true);
    expect(seen.delivered[0]?.content).toEqual(webpBytes());
    expect(seen.emitted).toContain(DELIVERED_FRAME);
  });

  it('交给资料库失败时工具照样成功，结果卡照样在', async () => {
    workspace = makeWorkspace();
    const { seen, outlets } = outletsOf(async () => {
      throw new Error('资料库不可用');
    });
    const tool = createGenerateTool(
      async () => ({ bytes: pngBytes(6), mediaType: 'image/png' }),
      outlets,
    );

    const result = await tool.execute(
      { prompt: '一只橘猫', path: 'out/cat.png' },
      workspace.context,
    );

    expect(result.ok).toBe(true);
    expect(seen.recorded).toHaveLength(1);
    expect(seen.emitted).toHaveLength(1);
  });

  it('没落盘时三个出口都不碰', async () => {
    workspace = makeWorkspace({ mode: 'read-only' });
    const { seen, outlets } = outletsOf();
    const tool = createGenerateTool(
      async () => ({ bytes: pngBytes(6), mediaType: 'image/png' }),
      outlets,
    );

    await tool.execute({ prompt: '一只橘猫', path: 'out/cat.png' }, workspace.context);

    expect(seen).toEqual({ emitted: [], recorded: [], delivered: [] });
  });
});
