/**
 * **装配面：给了本包那份配置就有那件工具，没给就一件都没有。**
 *
 * 这一条不是形式主义。历史上本仓真出过它的反面：装上一件问了必然失败的工具，
 * 模型会反复重试直到把步数耗光（用户实测「十四次调用」那一回）。
 *
 * ## 拆包之后这份用例守的新形态：**某一半静默消失**
 *
 * 从前一个包装两件工具，判据是「端口上有哪几个方法」。现在是两个包各装一件，判据变成
 * 「组合根给没给这个包的配置」。新的失败形态很具体：接线时漏掉本包那一行，模型手里就
 * 少一件工具，**界面上一切正常、一处都不报错**。因此这里同时钉住两头——给了就有、
 * 没给就没有——以及那个键**必须来自常量**：抄错一个字的后果同样是整块安静地不装。
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeToolContext } from '@topos/core/testing';
import { describe, expect, it, vi } from 'vitest';
import type { PluginResolvedModelBinding } from '@topos/plugin-node-api';

import {
  IMAGE_UNDERSTANDING_CONFIG_KEY,
  IMAGE_UNDERSTANDING_MODEL_SLOT,
  imageUnderstandingToolExtension,
} from '@/runtime.js';
import { IMAGE_UNDERSTANDING_TOOL_NAME } from '@/types.js';

function toolsOf(binding: PluginResolvedModelBinding | undefined, config: unknown = {}) {
  return imageUnderstandingToolExtension(binding)({
    config,
    run: { signal: new AbortController().signal },
  } as never);
}

function namesOf(binding: PluginResolvedModelBinding | undefined): readonly string[] {
  return toolsOf(binding).map((tool) => tool.name);
}

const BINDING: PluginResolvedModelBinding = {
  profile: {
    id: 'vision-model',
    channelId: 'channel-1',
    displayName: 'Vision model',
    baseUrl: 'http://127.0.0.1:4010/v1',
    remoteModelId: 'vision-model',
    auth: 'bearer',
    purpose: 'chat',
    fillUsage: [],
    inputModalities: ['text', 'image'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
  },
  apiKey: 'secret',
};

describe('装不装那件工具', () => {
  it('只凭平台交给 owner 的那一份绑定自行装配，不读共享配置口袋', () => {
    const tools = toolsOf(BINDING, {});
    expect(tools.map((tool) => tool.name)).toEqual([IMAGE_UNDERSTANDING_TOOL_NAME]);
    expect(tools[0]?.uiPresentation).toEqual({
      title: '理解图像',
      tone: 'rose',
      icon: 'image',
    });
  });

  it('没有交来绑定即一件都不装——装一条问了必然失败的路比没有更糟', () => {
    expect(namesOf(undefined)).toEqual([]);
  });

  it.each([{ modelInputModalities: ['text'] }, { modelInputModalities: ['text', 'image'] }])(
    '主模型输入模态为 $modelInputModalities 时保留已绑定的备用工具',
    (config) => {
      expect(toolsOf(BINDING, config)).toMatchObject([
        { name: IMAGE_UNDERSTANDING_TOOL_NAME, referencedInputModalities: ['image'] },
      ]);
      expect(toolsOf(undefined, config)).toEqual([]);
    },
  );

  it('多模态会话可通过备用端点读取超过原生上限的工作区图片', async () => {
    const workspace = makeToolContext('vision-fallback');
    const image = Buffer.alloc(6 * 1024 * 1024);
    image.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const received: Uint8Array[] = [];
    const fetchImage = vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body)) as {
        messages: { content: { image_url?: { url: string } }[] }[];
      };
      const url = request.messages[0]?.content.find((block) => block.image_url)?.image_url?.url;
      const prefix = 'data:image/png;base64,';
      expect(url?.startsWith(prefix)).toBe(true);
      received.push(Buffer.from(url?.slice(prefix.length) ?? '', 'base64'));
      return Response.json({ choices: [{ message: { content: '图片描述' } }] });
    });
    vi.stubGlobal('fetch', fetchImage);
    try {
      await writeFile(path.join(workspace.root, 'large.png'), image);
      const [fallback] = toolsOf(BINDING, { modelInputModalities: ['text', 'image'] });
      const result = await fallback?.execute({ path: 'large.png' }, workspace.ctx);

      expect(result?.ok).toBe(true);
      expect(fetchImage).toHaveBeenCalledOnce();
      expect(received[0]?.byteLength).toBe(image.byteLength);
      expect(Buffer.compare(Buffer.from(received[0] ?? []), image)).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      workspace.cleanup();
    }
  });

  it('共享配置口袋里放着可解析的东西也不读它', () => {
    const resolve = vi.fn(() => BINDING);
    const tools = toolsOf(undefined, {
      extensions: { 'topos.platform.model-bindings': { resolve } },
    });

    expect(tools).toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe('本包对宿主声明的那个模型槽', () => {
  /**
   * **槽键与配置键必须是同一个串。** 两个串的后果是：用户在插件页上把模型指派给了
   * 甲，而装配去读乙——能力页显示「已配置」，工具却始终不在模型手里，且没有任何一处
   * 说得出为什么。这正是拆包要消灭的那种「说不出话的空状态」。
   */
  it('槽键就是配置键，不是另一个串', () => {
    expect(IMAGE_UNDERSTANDING_MODEL_SLOT.key).toBe(IMAGE_UNDERSTANDING_CONFIG_KEY);
  });

  /**
   * 槽上那两句是**用户读得到的字**，会原样出现在「插件」页那张卡片上。这里不断言具体
   * 措辞（那是表现层，改一次文案不该变红），只钉住**它们不是空的**——空的那一格在界面上
   * 就是一个没有名字的下拉框。
   */
  it('槽上带着给人看的名字与一句说明', () => {
    expect(IMAGE_UNDERSTANDING_MODEL_SLOT.label.length).toBeGreaterThan(0);
    expect((IMAGE_UNDERSTANDING_MODEL_SLOT.hint ?? '').length).toBeGreaterThan(0);
  });

  it('只接受能读取图像并输出文本的对话模型', () => {
    expect(IMAGE_UNDERSTANDING_MODEL_SLOT.requirements.anyOf).toEqual([
      { purpose: 'chat', inputModalities: ['image'], outputModalities: ['text'] },
    ]);
  });
});
