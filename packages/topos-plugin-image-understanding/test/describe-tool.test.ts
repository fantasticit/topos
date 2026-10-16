/**
 * `image_describe` 的四条：**边界、认格式、上限、端点失败落哪个码**。
 *
 * 「认不出格式」与「太大」刻意分成两条断言不同的措辞去向——它们对模型的处置完全不同
 * （换一张 vs 缩小再来），合成一句的话模型只会反复重试。
 */
import { describe, expect, it, afterEach } from 'vitest';

import { createDescribeTool } from '@/describe.js';
import { MAX_IMAGE_BYTES } from '@/media.js';
import type { ImageDescribeInput } from '@/types.js';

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
  readonly calls: ImageDescribeInput[];
  readonly describe: (input: ImageDescribeInput) => Promise<string>;
} {
  const calls: ImageDescribeInput[] = [];
  return {
    calls,
    describe: async (input) => {
      calls.push(input);
      return answer;
    },
  };
}

/** 只在桌面端成立的指路词；回执里出现任何一个，命令行那一侧的用户就被指去了一个不存在的地方。 */
const HOST_SHAPED_WORDS = ['「插件」页', '页签', '桌面'];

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
    expect(stub.calls[0]?.images[0]?.mediaType).toBe('image/png');
    expect(stub.calls[0]?.images[0]?.bytes).toEqual(pngBytes(64));
    expect(stub.calls[0]?.question).toBe('报错原文是什么');
  });

  it('媒体类型按文件头认，不按扩展名认', async () => {
    workspace = makeWorkspace();
    // 名叫 .png，装的是 WebP——用户上传的东西里这是常态。
    workspace.put('uploads/liar.png', webpBytes());
    const stub = stubDescribe();
    const tool = createDescribeTool(stub.describe);

    await tool.execute({ path: 'uploads/liar.png' }, workspace.context);

    expect(stub.calls[0]?.images[0]?.mediaType).toBe('image/webp');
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
   * **看图不只是读，是把字节发出这台机器。**
   *
   * 「`bash` 里 `base64` 一下照样拿得到」这条论据只覆盖"模型看不看得到这些字节"，
   * 一个字都不覆盖"这些字节离不离开这台机器"——本工具把它们交给一个外部端点。
   * 因此它跟着**沙箱模式**走，与 `Glob` / `Grep` 同一个判据、同一个函数：
   * 完全访问档下不设边界（用户点那一下授权的就是"读写这台机器"），受限两档只到
   * 工作区为止。用户上传的东西本来就落在 `<工作区根>/uploads/`，主路径一个字没变。
   *
   * 拦的那另一半仍在：读不出来 / 认不出格式 / 太大，三条都在这个文件里。
   */
  it('完全访问档下工作区之外的图看得了——那一档的语义就是不设边界', async () => {
    workspace = makeWorkspace({ mode: 'danger-full-access' });
    const outside = workspace.outside('shot.png', pngBytes(64));
    const stub = stubDescribe('工作区外那张图');
    const tool = createDescribeTool(stub.describe);

    const result = await tool.execute({ path: outside }, workspace.context);

    expect(result.ok).toBe(true);
    expect(stub.calls[0]?.images[0]?.bytes).toEqual(pngBytes(64));
  });

  it.each(['read-only', 'workspace-write'] as const)(
    '%s 档：工作区之外的图不外发，一个字节都没交给端点',
    async (mode) => {
      workspace = makeWorkspace({ mode });
      const outside = workspace.outside('shot.png', pngBytes(64));
      const stub = stubDescribe();
      const tool = createDescribeTool(stub.describe);

      const result = await tool.execute({ path: outside }, workspace.context);

      expect(result.ok).toBe(false);
      expect(stub.calls).toEqual([]);
    },
  );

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
    // 让用户去哪一段是宿主无关的：这件工具命令行与桌面两端都装，不许指到某一端的页面。
    expect(HOST_SHAPED_WORDS.filter((word) => result.output?.includes(word))).toEqual([]);
  });

  /**
   * **端口不抛 `Error` 也要说得出话。**
   *
   * 这不是防御性代码的仪式：端口是**宿主实现**的（本包只拿到一个函数），而一个
   * `fetch` 包装器 reject 一个字符串、一个 `Response`、或者一个 `AbortError` 之外的
   * 任意值，全都是真实会发生的形态。拿到 `undefined.message` 的后果是工具面自己抛，
   * 而工具面抛 = 整轮运行以「工具炸了」收场，而不是一次模型看得懂的拒绝。
   */
  it('端口抛的不是 Error 时照样落在执行组，并把那个值说出来', async () => {
    workspace = makeWorkspace();
    workspace.put('a.png', pngBytes());
    const tool = createDescribeTool(async () => {
      throw '端点连不上';
    });

    const result = await tool.execute({ path: 'a.png' }, workspace.context);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('command-failed');
    expect(result.output).toContain('端点连不上');
  });

  /**
   * 读文件那一步抛的不是 `Error` 时同理。**两处各有一份 `instanceof` 判定**，
   * 各自都要有人守——共用一条用例的话，其中一处退化成 `error.message` 不会红。
   */
  it('读文件抛的不是 Error 时照样落在 read-failed，并把那个值说出来', async () => {
    workspace = makeWorkspace();
    workspace.put('a.png', pngBytes());
    const tool = createDescribeTool(stubDescribe().describe);
    const context = {
      ...workspace.context,
      fs: {
        ...workspace.context.fs,
        readBytes: () => Promise.reject('磁盘掉线'),
      },
    } as typeof workspace.context;

    const result = await tool.execute({ path: 'a.png' }, context);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-failed');
    expect(result.output).toContain('磁盘掉线');
  });
});
