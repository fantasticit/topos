/**
 * **画完的图要在转录里看得见**（`topos-plugin-surface` D1；`topos-plugin-vision/tasks.md` 6.3）。
 *
 * 在这之前，`image_generate` 唯一的痕迹是一句给模型看的返回值——用户得自己去文件管理器
 * 里翻那个路径。而 tasks 6.3 把这件事记成了已知口子：「工具只返回一个路径，用户要自己去
 * 文件里看」。
 *
 * 本文件守三条，每一条都能真出事故：
 *
 *  1. **卡上说的落点是真正写下去的那个**。扩展名会按实际字节校正（`out/x.png` → `out/x.webp`），
 *     卡上照着模型给的那个画，用户点过去会扑空。
 *  2. **没落盘就一个字都不发**。只读拒了、越界拒了、端口炸了，屏幕上却出现一张
 *     「已生成」的卡——那比没有卡糟得多。
 *  3. **没有事件出口时照跑**。出口是组合根给的，命令行那边可以不给；不给的结果必须是
 *     「没人看」而不是「工具炸了」。
 */
import { describe, expect, it, afterEach } from 'vitest';

import type { AgentEvent } from '@topos/core';
import { PRESENTATION_FIELD } from '@topos/core/extension';

import { createGenerateTool } from '@/generate.js';
import { IMAGE_GENERATED_EVENT_TYPE } from '@/events.js';
import type { ImageBytes, ImageGenerateInput } from '@/types.js';

import { makeWorkspace, pngBytes, webpBytes, type Workspace } from './support/context.js';

let workspace: Workspace | undefined;

afterEach(() => {
  workspace?.cleanup();
  workspace = undefined;
});

function stubGenerate(image: ImageBytes): (input: ImageGenerateInput) => Promise<ImageBytes> {
  return async () => image;
}

interface Recorder {
  readonly events: AgentEvent[];
  readonly emit: (event: AgentEvent) => void;
}

function recorder(): Recorder {
  const events: AgentEvent[] = [];
  return { events, emit: (event) => events.push(event) };
}

/** 从记下来的事件里取那份呈现描述。取不到即用例自己失败，不静默返回空对象。 */
function displayOf(events: readonly AgentEvent[]): Record<string, unknown> {
  const one = events[0];
  if (one === undefined || one.type !== '$unknown') {
    throw new Error('应当发出恰好一条扩展事件');
  }
  const payload = one.payload as Record<string, unknown>;
  return payload[PRESENTATION_FIELD] as Record<string, unknown>;
}

function fieldsOf(display: Record<string, unknown>): Record<string, unknown> {
  const blocks = display.blocks as readonly Record<string, unknown>[];
  const table = blocks.find((block) => block.kind === 'fields');
  const rows = (table?.fields ?? []) as readonly { key: string; value: unknown }[];
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

describe('生成的图在转录里的那张卡', () => {
  it('卡上的落点是**校正过扩展名之后**真正写下去的那个，不是模型给的那个', async () => {
    workspace = makeWorkspace();
    const sink = recorder();
    const tool = createGenerateTool(stubGenerate({ bytes: webpBytes(), mediaType: 'image/webp' }), {
      emit: sink.emit,
    });

    await tool.execute({ prompt: '一只橘猫', path: 'out/cat.png' }, workspace.context);

    const display = displayOf(sink.events);
    const fields = fieldsOf(display);
    expect(sink.events).toHaveLength(1);
    expect(fields).toMatchObject({ 落点: 'out/cat.webp', 格式: 'image/webp' });
    expect(String(display.title)).toContain('out/cat.webp');
    // 图标与色调要与 `image_generate` 那张工具卡是同一个身份，否则色调就成了噪音。
    expect(display).toMatchObject({ icon: 'image', tone: 'violet' });
  });

  it('那份描述装在一条 `topos.vision.*` 的扩展事件里，且带着降级用的一行正文', async () => {
    workspace = makeWorkspace();
    const sink = recorder();
    const tool = createGenerateTool(stubGenerate({ bytes: pngBytes(8), mediaType: 'image/png' }), {
      emit: sink.emit,
    });

    await tool.execute({ prompt: '一只橘猫', path: 'out/cat.png' }, workspace.context);

    const one = sink.events[0];
    const payload = one?.type === '$unknown' ? (one.payload as Record<string, unknown>) : {};
    expect(one?.type === '$unknown' ? one.unknownType : '').toBe(IMAGE_GENERATED_EVENT_TYPE);
    // 载荷自带 `type`，否则解码器判 `event.type` 缺失，整帧在对端被丢掉且本端不报。
    expect(payload.type).toBe(IMAGE_GENERATED_EVENT_TYPE);
    expect(String(payload.message)).toContain('out/cat.png');
  });

  it('整段提示词进正文块——卡上的一行小字装不下它，而那是"这张图画的是什么"唯一的说明', async () => {
    workspace = makeWorkspace();
    const sink = recorder();
    const tool = createGenerateTool(stubGenerate({ bytes: pngBytes(), mediaType: 'image/png' }), {
      emit: sink.emit,
    });
    const prompt = `一只坐在窗台上的橘猫，${'细节描述'.repeat(40)}`;

    await tool.execute({ prompt, path: 'out/cat.png' }, workspace.context);

    const display = displayOf(sink.events);
    const blocks = display.blocks as readonly Record<string, unknown>[];
    expect(blocks.find((block) => block.kind === 'text')?.text).toBe(prompt);
  });

  it('只读运行拒了这次写入时，一个事件都不发', async () => {
    workspace = makeWorkspace({ mode: 'read-only' });
    const sink = recorder();
    const tool = createGenerateTool(stubGenerate({ bytes: pngBytes(), mediaType: 'image/png' }), {
      emit: sink.emit,
    });

    const result = await tool.execute(
      { prompt: '一只橘猫', path: 'out/cat.png' },
      workspace.context,
    );

    expect(result.ok).toBe(false);
    expect(sink.events).toEqual([]);
  });

  /**
   * **这一条是变异检验逼出来的。**
   *
   * 「只读拒了」「端点炸了」两条都在 `land` 之前返回，因此把发事件那一步从写成功之后
   * 上移到写之前，上面那两条**照样全绿**——实测过，60 条一条都不红。而写不进去是这条
   * 路上唯一一种「已经走到落盘那一步、字节仍然没留下」的失败，也是唯一分得开
   * 「发在写之前」与「发在写之后」的那个样本。
   *
   * 失败用真的：把 `out` 先做成一个**普通文件**，`out/cat.png` 于是 ENOTDIR。
   * 换成假 `fs` 的话，测的就成了"我编的那个替身抛不抛"。
   */
  it('写不进去时一个事件都不发——卡指向一个不存在的文件比没有卡更糟', async () => {
    workspace = makeWorkspace();
    // `out` 是个文件不是目录，于是 `out/cat.png` 这一写必然 ENOTDIR。
    workspace.put('out', pngBytes(1));
    const sink = recorder();
    const tool = createGenerateTool(stubGenerate({ bytes: pngBytes(), mediaType: 'image/png' }), {
      emit: sink.emit,
    });

    const result = await tool.execute(
      { prompt: '一只橘猫', path: 'out/cat.png' },
      workspace.context,
    );

    expect(result.ok).toBe(false);
    expect(sink.events).toEqual([]);
  });

  it('端点没给出图时一个事件都不发——发一张「已生成」的卡比没有卡更糟', async () => {
    workspace = makeWorkspace();
    const sink = recorder();
    const tool = createGenerateTool(
      async () => {
        throw new Error('端点 401');
      },
      { emit: sink.emit },
    );

    const result = await tool.execute(
      { prompt: '一只橘猫', path: 'out/cat.png' },
      workspace.context,
    );

    expect(result.ok).toBe(false);
    expect(sink.events).toEqual([]);
  });

  it('没有事件出口时照样落盘并回话——没人看不是错误', async () => {
    workspace = makeWorkspace();
    const tool = createGenerateTool(stubGenerate({ bytes: pngBytes(4), mediaType: 'image/png' }));

    const result = await tool.execute(
      { prompt: '一只橘猫', path: 'out/cat.png' },
      workspace.context,
    );

    expect(result.ok).toBe(true);
    expect(workspace.read('out/cat.png')).toEqual(pngBytes(4));
  });
});
