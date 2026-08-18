/**
 * `image_describe`：把一张图交给**用户配置的视觉模型**，回一段文字。
 *
 * 为什么是接缝而不是内置一个端点：视觉模型的选择、成本与隐私边界是**部署方与用户的
 * 决定**——把哪张截图发给谁，不是运行时替他默认同意的事。core 只定义"这里要一个能
 * 看图的东西"，具体化在组合根（`topos-sandbox` D1 那条一模一样的纪律）。
 *
 * 因此**不给接缝就不装这个工具**：装上等于给模型一条"问了必然失败"的路，
 * 而它会反复重试直到把步数耗光。
 *
 * 判据都落在**工具的返回值与它交给接缝的东西**上，不落在"调没调"。
 */
import { describe, expect, it } from 'vitest';

import { createImageDescribeTool } from '@/tools/image-describe';
import type { VisionSeam } from '@/tools/ports';
import type { ToolContext } from '@/tools/types';

const ROOT = '/ws';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

function contextWith(files: Record<string, Uint8Array>): ToolContext {
  return {
    policy: { workspaceRoot: ROOT, mode: 'read-only' },
    resolver: {
      resolve: (base: string, target: string) =>
        target.startsWith('/') ? target : `${base}/${target}`,
      contains: (base: string, target: string) => target.startsWith(base),
    },
    fs: {
      readBytes: async (p: string) => {
        const found = files[p];
        if (found === undefined) {
          throw new Error(`ENOENT: ${p}`);
        }
        return found;
      },
    },
    ledger: { markRead: () => undefined, hasRead: () => true },
  } as unknown as ToolContext;
}

function seamOf(reply: string): { seam: VisionSeam; seen: Array<Record<string, unknown>> } {
  const seen: Array<Record<string, unknown>> = [];
  return {
    seen,
    seam: {
      describe: async (input) => {
        seen.push({ ...input, bytes: input.bytes.byteLength });
        return reply;
      },
    },
  };
}

describe('image_describe', () => {
  it('把字节与媒体类型交给接缝，回它给的那段话', async () => {
    const { seam, seen } = seamOf('一张报错截图：ENOENT。');
    const tool = createImageDescribeTool({ vision: seam });

    const result = await tool.execute(
      { path: 'uploads/截图.png' },
      contextWith({ '/ws/uploads/截图.png': PNG }),
    );

    expect([result.ok, result.output]).toEqual([true, '一张报错截图：ENOENT。']);
    expect(seen[0]?.bytes).toBe(PNG.byteLength);
    expect(seen[0]?.mediaType).toBe('image/png');
  });

  it('媒体类型由**内容**定，不由扩展名定', async () => {
    const { seam, seen } = seamOf('说了点什么');
    const tool = createImageDescribeTool({ vision: seam });

    await tool.execute(
      { path: 'uploads/名字骗人的.txt' },
      contextWith({ '/ws/uploads/名字骗人的.txt': PNG }),
    );

    expect(seen[0]?.mediaType).toBe('image/png');
  });

  it('模型问什么就带下去——它常常只想问一件具体的事', async () => {
    const { seam, seen } = seamOf('报错是 ENOENT');
    const tool = createImageDescribeTool({ vision: seam });

    await tool.execute(
      { path: 'a.png', question: '图里的报错是什么？' },
      contextWith({ '/ws/a.png': PNG }),
    );

    expect(seen[0]?.question).toBe('图里的报错是什么？');
  });

  it('不是图片就当场拒绝，不白花一次端点调用', async () => {
    const { seam, seen } = seamOf('不该被调到');
    const tool = createImageDescribeTool({ vision: seam });

    const result = await tool.execute(
      { path: 'notes.md' },
      contextWith({ '/ws/notes.md': new TextEncoder().encode('# 标题') }),
    );

    expect(result.ok).toBe(false);
    expect(seen).toEqual([]);
  });

  it('太大的图不发出去——端点会拒，而那次拒绝要花几十秒才回来', async () => {
    const { seam, seen } = seamOf('不该被调到');
    const tool = createImageDescribeTool({ vision: seam, maxBytes: 16 });

    const result = await tool.execute(
      { path: 'big.png' },
      contextWith({ '/ws/big.png': new Uint8Array([...PNG, ...new Uint8Array(64)]) }),
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain('16');
    expect(seen).toEqual([]);
  });

  it('接缝自己炸了，报成一次工具失败而不是把轮次带走', async () => {
    const tool = createImageDescribeTool({
      vision: { describe: async () => Promise.reject(new Error('端点 502')) },
    });

    const result = await tool.execute({ path: 'a.png' }, contextWith({ '/ws/a.png': PNG }));

    expect(result.ok).toBe(false);
    expect(result.output).toContain('502');
  });

  it('工作区之外的路径进不来', async () => {
    const { seam, seen } = seamOf('不该被调到');
    const tool = createImageDescribeTool({ vision: seam });

    const result = await tool.execute({ path: '/etc/passwd' }, contextWith({}));

    expect(result.ok).toBe(false);
    expect(seen).toEqual([]);
  });
});
