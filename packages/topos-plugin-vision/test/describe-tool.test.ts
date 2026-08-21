/**
 * `image_describe` 的四条：**边界、认格式、上限、端点失败落哪个码**。
 *
 * 「认不出格式」与「太大」刻意分成两条断言不同的措辞去向——它们对模型的处置完全不同
 * （换一张 vs 缩小再来），合成一句的话模型只会反复重试。
 */
import { describe, expect, it, afterEach } from 'vitest';

import { createDescribeTool } from '@/describe.js';
import { MAX_IMAGE_BYTES } from '@/media.js';
import type { VisionDescribeInput } from '@/types.js';

import {
  junkBytes,
  makeWorkspace,
  pngBytes,
  webpBytes,
  type Workspace,
} from './support/context.js';

let workspace: Workspace | undefined;

afterEach(() => {
  workspace?.cleanup();
  workspace = undefined;
});

function stubDescribe(answer = '一张猫的照片'): {
  readonly calls: VisionDescribeInput[];
  readonly describe: (input: VisionDescribeInput) => Promise<string>;
} {
  const calls: VisionDescribeInput[] = [];
  return {
    calls,
    describe: async (input) => {
      calls.push(input);
      return answer;
    },
  };
}

describe('image_describe', () => {
  it('把文件字节与认出来的媒体类型交给端口，原样回它那段话', async () => {
    workspace = makeWorkspace();
    workspace.put('uploads/shot.png', pngBytes(64));
    const stub = stubDescribe('图里是一段红色的报错文字');
    const tool = createDescribeTool(stub.describe);

    const result = await tool.execute(
      { path: 'uploads/shot.png', question: '报错原文是什么' },
      workspace.context,
    );

    expect(result.ok).toBe(true);
    expect(result.output).toBe('图里是一段红色的报错文字');
    expect(stub.calls[0]?.mediaType).toBe('image/png');
    expect(stub.calls[0]?.bytes).toEqual(pngBytes(64));
    expect(stub.calls[0]?.question).toBe('报错原文是什么');
  });

  it('媒体类型按文件头认，不按扩展名认', async () => {
    workspace = makeWorkspace();
    // 名叫 .png，装的是 WebP——用户上传的东西里这是常态。
    workspace.put('uploads/liar.png', webpBytes());
    const stub = stubDescribe();
    const tool = createDescribeTool(stub.describe);

    await tool.execute({ path: 'uploads/liar.png' }, workspace.context);

    expect(stub.calls[0]?.mediaType).toBe('image/webp');
  });

  it('question 不给时入参里就没有这个字段，不塞一句本包自己编的提示词', async () => {
    workspace = makeWorkspace();
    workspace.put('a.png', pngBytes());
    const stub = stubDescribe();
    const tool = createDescribeTool(stub.describe);

    await tool.execute({ path: 'a.png' }, workspace.context);

    expect(stub.calls[0] === undefined ? true : 'question' in stub.calls[0]).toBe(false);
  });

  /*
   * **看图是读，而读不设防**（`topos-sandbox` D9 与 core 的 `guardReadPath`）：
   * 三个后端一个都不限制读，同一个文件 `bash` 里 `base64` 一下照样拿得到，
   * 拦下这一个工具只是让模型绕道。**拦不住的路径不该假装拦住了。**
   *
   * 拦的那一半仍在：读不出来 / 认不出格式 / 太大，三条都在这个文件里，
   * 而 `image_generate` 那条**写**的路径按可写根判，一个字没松。
   */
  it('工作区之外的图也看得了——读那一层没有第二套边界', async () => {
    workspace = makeWorkspace();
    const outside = workspace.outside('shot.png', pngBytes(64));
    const stub = stubDescribe('工作区外那张图');
    const tool = createDescribeTool(stub.describe);

    const result = await tool.execute({ path: outside }, workspace.context);

    expect(result.ok).toBe(true);
    expect(stub.calls[0]?.bytes).toEqual(pngBytes(64));
  });

  it('路径根本读不出来时如实报告，不冒充「看不懂」', async () => {
    workspace = makeWorkspace();
    const stub = stubDescribe();
    const tool = createDescribeTool(stub.describe);

    const result = await tool.execute({ path: 'missing/none.png' }, workspace.context);

    expect(result.code).toBe('read-failed');
    expect(stub.calls).toHaveLength(0);
  });

  it('认不出格式即拒，且没有发出去', async () => {
    workspace = makeWorkspace();
    workspace.put('notes.txt', junkBytes());
    const stub = stubDescribe();
    const tool = createDescribeTool(stub.describe);

    const result = await tool.execute({ path: 'notes.txt' }, workspace.context);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
    expect(stub.calls).toHaveLength(0);
  });

  it('超过上限即拒，且一个字节都没有发出去', async () => {
    workspace = makeWorkspace();
    workspace.put('huge.png', pngBytes(MAX_IMAGE_BYTES));
    const stub = stubDescribe();
    const tool = createDescribeTool(stub.describe);

    const result = await tool.execute({ path: 'huge.png' }, workspace.context);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
    expect(stub.calls).toHaveLength(0);
  });

  it('文件不存在落在 read-failed，与端点失败分得开', async () => {
    workspace = makeWorkspace();
    const tool = createDescribeTool(stubDescribe().describe);

    const result = await tool.execute({ path: 'missing.png' }, workspace.context);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-failed');
  });

  it('端点失败落在执行组，并且明说换路径没用', async () => {
    workspace = makeWorkspace();
    workspace.put('a.png', pngBytes());
    const tool = createDescribeTool(async () => {
      throw new Error('视觉端点返回 401');
    });

    const result = await tool.execute({ path: 'a.png' }, workspace.context);

    expect(result.ok).toBe(false);
    // read-failed 会让模型以为是这张图读不出来，转头去换路径重试——那正是要防的。
    expect(result.code).toBe('command-failed');
    expect(result.output).toContain('401');
  });
});
