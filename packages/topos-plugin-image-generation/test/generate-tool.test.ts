/**
 * `image_generate` 的四条：**只读先拒、越界先拒、扩展名跟字节走、写不进去要说清**。
 *
 * 前两条是「过闸顺序」那条设计的机器版本，且都能真出事故：
 *
 *  - 只读那条在本仓真发生过（`Write` 在 `read-only` 下返回 `ok: true` 且盘上落了字节）。
 *    这里不只断言 `ok === false`——**还断言端口一次都没被调用**：拒得晚一点点，
 *    那次外发就已经发出去了，用户选的"只读"挡不住一次对外请求。
 *  - 越界那条同理断言端口没被调用：先发一次图再来说"其实不能写这儿"，白烧几十秒。
 */
import { describe, expect, it, afterEach } from 'vitest';

import { createGenerateTool } from '@/generate.js';
import type { ImageBytes, ImageGenerateInput } from '@/types.js';

import { makeWorkspace, pngBytes, webpBytes, type Workspace } from './support/context.js';

let workspace: Workspace | undefined;

afterEach(() => {
  workspace?.cleanup();
  workspace = undefined;
});

/** 记账的生图端口替身：记下每一次调用，回一张指定格式的图。 */
function stubGenerate(image: ImageBytes): {
  readonly calls: ImageGenerateInput[];
  readonly generate: (input: ImageGenerateInput) => Promise<ImageBytes>;
} {
  const calls: ImageGenerateInput[] = [];
  return {
    calls,
    generate: async (input) => {
      calls.push(input);
      return image;
    },
  };
}

/** 只在桌面端成立的指路词；回执里出现任何一个，命令行那一侧的用户就被指去了一个不存在的地方。 */
const HOST_SHAPED_WORDS = ['「插件」页', '页签', '桌面'];

describe('image_generate', () => {
  it('把生成的字节写进工作区，返回最终落点', async () => {
    workspace = makeWorkspace();
    const stub = stubGenerate({ bytes: pngBytes(32), mediaType: 'image/png' });
    const tool = createGenerateTool(stub.generate);

    const result = await tool.execute(
      { prompt: '一只在下雨的窗台上的猫', path: 'out/cat.png' },
      workspace.context,
    );

    expect(result.ok).toBe(true);
    expect(result.output).toContain('out/cat.png');
    expect(workspace.read('out/cat.png')).toEqual(pngBytes(32));
    expect(stub.calls).toHaveLength(1);
    expect(stub.calls[0]?.prompt).toBe('一只在下雨的窗台上的猫');
  });

  it('size 给了就原样递给端口，不给就不出现在入参里', async () => {
    workspace = makeWorkspace();
    const stub = stubGenerate({ bytes: pngBytes(), mediaType: 'image/png' });
    const tool = createGenerateTool(stub.generate);

    await tool.execute({ prompt: '一', path: 'a.png', size: '1024x1024' }, workspace.context);
    await tool.execute({ prompt: '二', path: 'b.png' }, workspace.context);

    expect(stub.calls[0]?.size).toBe('1024x1024');
    expect(stub.calls[1] === undefined ? true : 'size' in stub.calls[1]).toBe(false);
  });

  it('端点回的格式与给的扩展名不一致时，按实际格式落盘并说明改了名', async () => {
    workspace = makeWorkspace();
    const stub = stubGenerate({ bytes: webpBytes(), mediaType: 'image/webp' });
    const tool = createGenerateTool(stub.generate);

    const result = await tool.execute(
      { prompt: '一张封面', path: 'out/cover.png' },
      workspace.context,
    );

    expect(result.ok).toBe(true);
    // 名字与内容对不上的文件是本条要防的东西：那个 .png 不许存在。
    expect(workspace.read('out/cover.png')).toBeUndefined();
    expect(workspace.read('out/cover.webp')).toEqual(webpBytes());
    // 改了名必须说出来，否则模型下一步会去读它自己给的那个路径。
    expect(result.output).toContain('out/cover.webp');
    expect(result.output).toContain('out/cover.png');
  });

  it('只读运行下当场拒绝，且一次外发都没有发出去', async () => {
    workspace = makeWorkspace({ mode: 'read-only' });
    const stub = stubGenerate({ bytes: pngBytes(), mediaType: 'image/png' });
    const tool = createGenerateTool(stub.generate);

    const result = await tool.execute({ prompt: '随便什么', path: 'a.png' }, workspace.context);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-only-mode');
    expect(stub.calls).toHaveLength(0);
    expect(workspace.read('a.png')).toBeUndefined();
  });

  it('路径越界当场拒绝，且一次外发都没有发出去', async () => {
    workspace = makeWorkspace();
    const stub = stubGenerate({ bytes: pngBytes(), mediaType: 'image/png' });
    const tool = createGenerateTool(stub.generate);

    const result = await tool.execute(
      { prompt: '随便什么', path: '../outside.png' },
      workspace.context,
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('path-outside-workspace');
    expect(stub.calls).toHaveLength(0);
  });

  it('prompt 为空即拒，不发请求', async () => {
    workspace = makeWorkspace();
    const stub = stubGenerate({ bytes: pngBytes(), mediaType: 'image/png' });
    const tool = createGenerateTool(stub.generate);

    const result = await tool.execute({ prompt: '   ', path: 'a.png' }, workspace.context);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
    expect(stub.calls).toHaveLength(0);
  });

  it('path 缺失或为空即拒，不发请求', async () => {
    workspace = makeWorkspace();
    const stub = stubGenerate({ bytes: pngBytes(), mediaType: 'image/png' });
    const tool = createGenerateTool(stub.generate);

    const missing = await tool.execute({ prompt: '一张图' }, workspace.context);
    const blank = await tool.execute({ prompt: '一张图', path: '  ' }, workspace.context);

    expect([missing.code, blank.code]).toEqual(['invalid-input', 'invalid-input']);
    expect(stub.calls).toHaveLength(0);
  });

  it('端口抛错时落在执行组，不冒充成读写失败', async () => {
    workspace = makeWorkspace();
    const tool = createGenerateTool(async () => {
      throw new Error('端点返回 429');
    });

    const result = await tool.execute({ prompt: '一张图', path: 'a.png' }, workspace.context);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('command-failed');
    expect(result.output).toContain('429');
    // 让用户去哪一段是宿主无关的：这件工具命令行与桌面两端都装，不许指到某一端的页面。
    expect(HOST_SHAPED_WORDS.filter((word) => result.output?.includes(word))).toEqual([]);
  });

  it('生成成功但写不进去时如实说图没留下来', async () => {
    workspace = makeWorkspace();
    const stub = stubGenerate({ bytes: pngBytes(), mediaType: 'image/png' });
    const tool = createGenerateTool(stub.generate);

    // 落点的父级是一个**文件**，于是建目录必然失败——不必去 mock 端口。
    workspace.put('out', pngBytes());
    const result = await tool.execute({ prompt: '一张图', path: 'out/a.png' }, workspace.context);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('write-failed');
  });
});
