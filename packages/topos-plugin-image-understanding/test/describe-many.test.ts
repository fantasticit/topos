/**
 * `image_describe` 一次看多张：拼成带序号的联系表、一次请求、按序号拆回。
 *
 * 顺序是这里唯一要命的事：第 k 张路径、联系表第 k 格、回答里第 k 段必须是同一张图。
 * 所以用纯色图——解开联系表看每格中心的颜色，就知道它是不是按 paths 的顺序拼的。
 */
import jpeg from 'jpeg-js';
import pngjs from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';

import { createDescribeTool, MAX_IMAGES_PER_CALL } from '@/describe.js';
import type { ImageDescribeInput } from '@/types.js';

import { makeWorkspace, pngBytes, webpBytes, type Workspace } from './support/context.js';

let workspace: Workspace | undefined;

afterEach(() => {
  workspace?.cleanup();
  workspace = undefined;
});

type Rgb = readonly [number, number, number];

const RED: Rgb = [220, 20, 20];
const GREEN: Rgb = [20, 200, 20];
const BLUE: Rgb = [20, 20, 220];

function solidPng(color: Rgb, width = 120, height = 80): Uint8Array {
  const png = new pngjs.PNG({ width, height });
  for (let i = 0; i < width * height; i += 1) {
    png.data.set([...color, 255], i * 4);
  }
  return new Uint8Array(pngjs.PNG.sync.write(png));
}

function solidJpeg(color: Rgb, width = 120, height = 80): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data.set([...color, 255], i * 4);
  }
  return new Uint8Array(jpeg.encode({ data, width, height }, 95).data);
}

function stub(answer: string) {
  const calls: ImageDescribeInput[] = [];
  return {
    calls,
    describe: async (input: ImageDescribeInput) => {
      calls.push(input);
      return answer;
    },
  };
}

/** 联系表里各格的颜色，按格子从左到右、从上到下。只看每格中心那一个像素。 */
function cellColors(sheet: Uint8Array, count: number, columns: number): Rgb[] {
  const decoded = jpeg.decode(sheet, { useTArray: true, formatAsRGBA: true });
  const rows = Math.ceil(count / columns);
  const colors: Rgb[] = [];
  for (let index = 0; index < count; index += 1) {
    const x = Math.floor(((index % columns) + 0.5) * (decoded.width / columns));
    const y = Math.floor((Math.floor(index / columns) + 0.5) * (decoded.height / rows));
    const at = (y * decoded.width + x) * 4;
    colors.push([decoded.data[at] ?? 0, decoded.data[at + 1] ?? 0, decoded.data[at + 2] ?? 0]);
  }
  return colors;
}

function dominant(color: Rgb): number {
  return color.indexOf(Math.max(...color));
}

describe('image_describe 多图', () => {
  it('拼成一张联系表、只发一次，格子顺序与 paths 一致', async () => {
    workspace = makeWorkspace();
    workspace.put('a.png', solidPng(RED));
    workspace.put('b.jpg', solidJpeg(GREEN));
    workspace.put('c.png', solidPng(BLUE));
    const port = stub('【图 1】红\n【图 2】绿\n【图 3】蓝');

    const result = await createDescribeTool(port.describe).execute(
      { paths: ['a.png', 'b.jpg', 'c.png'] },
      workspace.context,
    );

    expect(result.ok).toBe(true);
    expect(port.calls).toHaveLength(1);
    const sent = port.calls[0]?.images ?? [];
    expect(sent.map((one) => one.mediaType)).toEqual(['image/jpeg']);
    // 三张同尺寸、2 列：红绿一行，蓝在第二行第一格。
    expect(cellColors(sent[0]?.bytes ?? new Uint8Array(), 3, 2).map(dominant)).toEqual([0, 1, 2]);
  });

  it('回答按序号拆回，第 k 段跟着第 k 个路径', async () => {
    workspace = makeWorkspace();
    workspace.put('a.png', solidPng(RED));
    workspace.put('b.png', solidPng(GREEN));
    const port = stub('前言\n【图 1】甲的描述\n【图 2】乙的描述');

    const result = await createDescribeTool(port.describe).execute(
      { paths: ['b.png', 'a.png'] },
      workspace.context,
    );

    const output = result.output;
    const order = ['b.png', '甲的描述', 'a.png', '乙的描述'].map((one) => output.indexOf(one));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
  });

  it('序号对不上时不硬拆：整段回答原样带回，并附上序号与路径的对照', async () => {
    workspace = makeWorkspace();
    workspace.put('a.png', solidPng(RED));
    workspace.put('b.png', solidPng(GREEN));
    const answer = '两张都是纯色图。';
    const port = stub(answer);

    const result = await createDescribeTool(port.describe).execute(
      { paths: ['a.png', 'b.png'] },
      workspace.context,
    );

    expect(result.ok).toBe(true);
    expect(result.output).toContain(answer);
    expect(result.output).toContain('a.png');
    expect(result.output).toContain('b.png');
  });

  it('有解不了的格式时不拼，原图按顺序附在同一次请求里', async () => {
    workspace = makeWorkspace();
    workspace.put('a.png', solidPng(RED));
    workspace.put('b.webp', webpBytes());
    const port = stub('【图 1】一\n【图 2】二');

    await createDescribeTool(port.describe).execute(
      { paths: ['a.png', 'b.webp'] },
      workspace.context,
    );

    expect(port.calls).toHaveLength(1);
    expect(port.calls[0]?.images.map((one) => one.mediaType)).toEqual(['image/png', 'image/webp']);
  });

  it('单张不拼：原图原样发出', async () => {
    workspace = makeWorkspace();
    const png = solidPng(RED);
    workspace.put('a.png', png);
    const port = stub('红');

    const result = await createDescribeTool(port.describe).execute(
      { paths: ['a.png'] },
      workspace.context,
    );

    expect(result.output).toBe('红');
    expect(port.calls[0]?.images.map((one) => one.bytes)).toEqual([png]);
  });

  it(`超过 ${String(MAX_IMAGES_PER_CALL)} 张即拒，一张都不发`, async () => {
    workspace = makeWorkspace();
    const paths = Array.from({ length: MAX_IMAGES_PER_CALL + 1 }, (_, i) => `p${String(i)}.png`);
    for (const one of paths) {
      workspace.put(one, pngBytes());
    }
    const port = stub('');

    const result = await createDescribeTool(port.describe).execute({ paths }, workspace.context);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
    expect(port.calls).toEqual([]);
  });

  it('空表与缺参同样拒绝', async () => {
    workspace = makeWorkspace();
    const port = stub('');
    const tool = createDescribeTool(port.describe);

    const empty = await tool.execute({ paths: [] }, workspace.context);
    const missing = await tool.execute({}, workspace.context);

    expect([empty.code, missing.code]).toEqual(['invalid-input', 'invalid-input']);
    expect(port.calls).toEqual([]);
  });

  it('任何一张有问题即整次拒绝，什么都不发', async () => {
    workspace = makeWorkspace();
    workspace.put('a.png', solidPng(RED));
    const port = stub('');

    const result = await createDescribeTool(port.describe).execute(
      { paths: ['a.png', 'missing.png'] },
      workspace.context,
    );

    expect(result.code).toBe('read-failed');
    expect(port.calls).toEqual([]);
  });
});
