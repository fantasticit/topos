/**
 * 插件自有的识图协议适配器：把一张图发给**这块能力指派的那个模型档案**。
 *
 * 它此前叫 `visionSeamOf`，住在 `@topos/host`，而且**全仓零产线调用者**——有实现、
 * 有用例、有导出，没有人调（真正在跑的是那条已经退役的子进程插件，凭据靠环境变量
 * 穿进子进程）。搬到 core 是因为**两个组合根都要它**：模型档案本来就是"三端共读同一份"
 * （`model-profiles.ts` 开篇），凭据的查法（`boundModelProfile`）已经在 core，那么把
 * 「拿这份凭据真的发一次」写成两份的下场就是本仓反复吃亏的那一种——同一件事两份实现
 * 然后漂移，而漂移只在某个端点的具体回包上现形。
 *
 * 三条纪律：
 *
 *  - **没配就没有端口**（返回 `undefined`），装配层据此决定不装那个工具——装上等于给
 *    模型一条"问了必然失败"的路，而它会反复重试直到把步数耗光。
 *  - **不拿主力模型顶上**：那等于把用户没同意发出去的图发了出去。
 *  - **端点回了什么就说什么**：HTTP 挂了、回了个没有正文的壳，都要变成一句说得清的话，
 *    而不是一个空字符串——空串会让模型以为"这张图里没东西"。
 */
import { describe, expect, it } from 'vitest';

import {
  EMPTY_MODEL_DOC,
  boundModelProfile,
  selectModelBinding,
  upsertModelChannel,
  upsertModelProfile,
  type ModelProfileDoc,
} from '@topos/core';

import { createImageDescriber, type ImageDescribeOptions } from '@/model-adapter.js';
import type { ImageDescribeInput } from '@/types.js';

function imageDescriberFor(
  doc: ModelProfileDoc,
  key: string,
  options: ImageDescribeOptions,
): ((input: ImageDescribeInput) => Promise<string>) | undefined {
  const bound = boundModelProfile(doc, key);
  return bound === undefined
    ? undefined
    : createImageDescriber(bound.profile, bound.apiKey, options);
}

/** 这块能力的绑定键。**用例自己给一个**：core 不认识任何插件的名字。 */
const SEEING = 'topos.image-understanding';

/**
 * 把「查绑定 + 造外发」包成组合根那一侧的形状，好让下面每一条都读作
 * 「配了就有、没配就没有」。**这一层没有判定**，判定全在被测的那个函数里。
 */
function visionPortOf(doc: ModelProfileDoc, options: ImageDescribeOptions) {
  const describe = imageDescriberFor(doc, SEEING, options);
  return describe === undefined ? undefined : { describe };
}

const PROFILE = {
  id: 'v1',
  channelId: 'channel-1',
  displayName: '视觉',
  remoteModelId: 'qwen-vl',
  purpose: 'chat' as const,
  inputModalities: ['text', 'image'] as const,
  outputModalities: ['text'] as const,
  defaults: { purpose: 'chat' as const },
  fillUsage: [],
};

function configured() {
  const channel = upsertModelChannel(
    EMPTY_MODEL_DOC,
    {
      id: 'channel-1',
      displayName: '视觉渠道',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      auth: 'bearer',
    },
    'sk-测试',
  );
  return selectModelBinding(upsertModelProfile(channel, PROFILE), SEEING, 'v1')!;
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

function fetchStub(reply: unknown, status = 200) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(reply),
    } as unknown as Response;
  };
  return { calls, impl: impl as unknown as typeof fetch };
}

const ANSWER = { choices: [{ message: { content: '一张报错截图：ENOENT。' } }] };

describe('图像理解那一次外发', () => {
  it('没指派档案就没有这次外发', () => {
    expect(visionPortOf(EMPTY_MODEL_DOC, { fetchImpl: fetchStub(ANSWER).impl })).toBeUndefined();
  });

  it('配了就发出去，回端点给的那段话', async () => {
    const stub = fetchStub(ANSWER);
    const port = visionPortOf(configured(), { fetchImpl: stub.impl });

    const text = await port!.describe!({
      images: [{ bytes: PNG, mediaType: 'image/png' }],
      question: '这是什么',
    });

    expect(text).toBe('一张报错截图：ENOENT。');
    expect(stub.calls[0]?.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
  });

  it('图按 data URL 带上，模型名与密钥取自那个档案', async () => {
    const stub = fetchStub(ANSWER);
    const port = visionPortOf(configured(), { fetchImpl: stub.impl });

    await port!.describe!({ images: [{ bytes: PNG, mediaType: 'image/png' }] });

    const body = JSON.parse(String(stub.calls[0]?.init.body)) as {
      model: string;
      messages: Array<{ content: Array<Record<string, unknown>> }>;
    };
    expect(body.model).toBe('qwen-vl');
    const parts = body.messages[0]?.content ?? [];
    const image = parts.find((part) => part.type === 'image_url') as
      { image_url: { url: string } } | undefined;
    expect(image?.image_url.url.startsWith('data:image/png;base64,')).toBe(true);
    const headers = stub.calls[0]?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-测试');
  });

  it('无认证渠道不发 Authorization', async () => {
    const channel = upsertModelChannel(
      EMPTY_MODEL_DOC,
      {
        id: 'channel-1',
        displayName: '无认证视觉渠道',
        protocol: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:11434/v1',
        auth: 'none',
      },
      undefined,
    );
    const doc = selectModelBinding(upsertModelProfile(channel, PROFILE), SEEING, PROFILE.id)!;
    const stub = fetchStub(ANSWER);

    await visionPortOf(doc, { fetchImpl: stub.impl })!.describe!({
      images: [{ bytes: PNG, mediaType: 'image/png' }],
    });

    const headers = stub.calls[0]?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it('问题原样带上；不给问题时也不发空串——那等于什么都没问', async () => {
    const stub = fetchStub(ANSWER);
    const port = visionPortOf(configured(), { fetchImpl: stub.impl });

    await port!.describe!({ images: [{ bytes: PNG, mediaType: 'image/png' }] });

    const body = JSON.parse(String(stub.calls[0]?.init.body)) as {
      messages: Array<{ content: Array<Record<string, unknown>> }>;
    };
    const text = (body.messages[0]?.content ?? []).find((part) => part.type === 'text') as
      { text: string } | undefined;
    expect(text?.text.length).toBeGreaterThan(0);
  });

  it('HTTP 失败要说得出是几，不许静默', async () => {
    const stub = fetchStub({ error: '没这个模型' }, 404);
    const port = visionPortOf(configured(), { fetchImpl: stub.impl });

    await expect(
      port!.describe!({ images: [{ bytes: PNG, mediaType: 'image/png' }] }),
    ).rejects.toThrow(/404/);
  });

  it('回了个没有正文的壳也算失败——空串会让模型以为图里没东西', async () => {
    const stub = fetchStub({ choices: [{ message: {} }] });
    const port = visionPortOf(configured(), { fetchImpl: stub.impl });

    await expect(
      port!.describe!({ images: [{ bytes: PNG, mediaType: 'image/png' }] }),
    ).rejects.toThrow();
  });

  it('回的不是 JSON 同样算失败，不许把原文当描述交出去', async () => {
    const calls: string[] = [];
    const impl = (async (url: string) => {
      calls.push(url);
      return { ok: true, status: 200, text: async () => '<html>网关错误</html>' } as never;
    }) as unknown as typeof fetch;
    const port = visionPortOf(configured(), { fetchImpl: impl });

    await expect(
      port!.describe!({ images: [{ bytes: PNG, mediaType: 'image/png' }] }),
    ).rejects.toThrow();
  });
});
