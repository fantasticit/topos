/** 添加模型：连接提供商 → 选择模型。新连接在确认前不落盘。 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ModelCenter } from '@/features/models/ui/ModelCenter.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';

afterEach(cleanup);

const CHANNEL: ListedModelChannel = {
  id: 'c1',
  displayName: 'OpenAI',
  providerId: 'openai',
  protocol: 'openai-compatible',
  baseUrl: 'https://127.0.0.1:1/v1',
  auth: 'bearer',
  apiKeySet: true,
};

const MODEL: ListedModel = {
  id: 'p1',
  channelId: 'c1',
  channelDisplayName: 'OpenAI',
  displayName: 'GPT-6 Sol',
  remoteModelId: 'gpt-6-sol',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  references: ['默认对话模型'],
};

const CHAT = {
  id: 'deepseek-flash',
  displayName: 'DeepSeek Flash',
  kind: 'chat',
  purpose: 'chat',
  hasConsumer: true,
  configuredCount: 0,
  contextWindow: 1_048_576,
  maxOutputTokens: 393_216,
  toolCalls: true,
  inputModalities: ['text', 'image'],
  outputModalities: ['text'],
  thinking: { levels: ['low', 'high', 'max'], toggle: true },
  suggestedThinking: {
    kind: 'toggle',
    mapping: 'thinking.type',
    defaultValue: 'enabled',
  },
  sources: { contextWindow: 'catalog', thinking: 'catalog' },
};
const SPEECH = {
  id: 'tts-1',
  kind: 'speech',
  purpose: 'speech',
  hasConsumer: false,
  configuredCount: 0,
  sources: { kind: 'name' },
};
const UNKNOWN = {
  id: 'openpangu-2.0-pro',
  kind: 'unknown',
  hasConsumer: true,
  configuredCount: 0,
  sources: {},
};

type Call = [string, Record<string, unknown>];

function actionWith(entries: readonly unknown[], extra: Record<string, unknown> = {}) {
  return vi.fn(async (method: string, _params: Record<string, unknown>): Promise<unknown> => {
    if (method === 'model.catalog.probe' || method === 'model.catalog.list') {
      return { entries, catalogVersion: '2026-10-30', ...extra };
    }
    if (method === 'model.channel.probe') {
      return { status: 'connected' };
    }
    return method === 'model.channel.upsert' ? { id: 'new-channel' } : {};
  });
}

/** 只读的探测与识别不算写入。 */
const READ_ONLY = new Set(['model.channel.probe', 'model.endpoint.detect']);

function writes(action: { mock: { calls: unknown[][] } }): readonly string[] {
  return (action.mock.calls as Call[])
    .map(([method]) => method)
    .filter(
      (method) =>
        !method.startsWith('model.catalog.') &&
        !method.startsWith('model.knowledge.') &&
        !READ_ONLY.has(method),
    );
}

/** 有来源时是「刷新模型」，没有来源时是空态主按钮；两者都打开同一个向导。 */
const ADD_ENTRY = '[data-model-add], [data-model-add-source]';

async function connectDeepSeek(user: UserEvent) {
  await user.click(document.querySelector(ADD_ENTRY)!);
  await user.click(document.querySelector('[data-model-provider="deepseek"]')!);
  await user.type(document.querySelector('[data-model-api-key]')!, 'sk-test');
  await user.click(document.querySelector('[data-model-connect]')!);
  await waitFor(() => expect(document.querySelector('[data-model-add-step="2"]')).not.toBeNull());
}

function saveButton(): HTMLButtonElement {
  return document.querySelector('[data-model-batch-save]') as HTMLButtonElement;
}

describe('添加模型', () => {
  it('既有 API 渠道同名时仍可连接本机提供商并保存模型', async () => {
    const user = userEvent.setup();
    const provider = { id: 'local-fixture', name: '本机示例', description: '使用客户端认证。' };
    const entry = {
      id: 'test-text',
      kind: 'chat',
      purpose: 'chat',
      inputModalities: ['text'],
      outputModalities: ['text'],
    };
    let finishSave = (_value: unknown): void => undefined;
    const saving = new Promise<unknown>((resolve) => {
      finishSave = resolve;
    });
    const action = vi.fn(async (method: string, _params: Record<string, unknown>) => {
      if (method === 'model.catalog.local-providers') {
        return [provider];
      }
      if (method === 'model.profile.create-many') {
        return saving;
      }
      return { entries: [entry] };
    });
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[{ ...CHANNEL, displayName: provider.name }]}
        currentModelId={MODEL.id}
        onModelAction={action}
      />,
    );
    await user.click(document.querySelector(ADD_ENTRY)!);
    await waitFor(() =>
      expect(document.querySelector('[data-model-provider="local-fixture"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-model-provider="local-fixture"]')!);
    await user.click(document.querySelector('[data-model-connect]')!);
    await user.click(await screen.findByRole('checkbox', { name: '选择 test-text' }));
    await user.click(saveButton());
    expect(action).toHaveBeenCalledWith(
      'model.profile.create-many',
      expect.objectContaining({
        localChannel: expect.objectContaining({
          providerId: provider.id,
          protocol: 'local-client',
          auth: 'none',
          displayName: `${provider.name} 2`,
        }),
        profiles: [expect.objectContaining({ remoteModelId: entry.id })],
      }),
    );
    expect(writes(action)).toEqual(['model.profile.create-many']);
    const cancel = document.querySelector<HTMLButtonElement>('[data-model-dialog-cancel]')!;
    await user.click(cancel);
    await user.keyboard('{Escape}');
    expect(document.querySelector('[data-model-add-dialog]')).not.toBeNull();
    expect(cancel.disabled).toBe(true);
    finishSave({});
    await waitFor(() => expect(document.querySelector('[data-model-add-dialog]')).toBeNull());
  });

  it('目录缺项时手动输入当前渠道已有模型，解析结果不能绕过跳过判定', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async (method: string) => ({
      entries: method === 'model.catalog.resolve' ? [{ ...CHAT, id: MODEL.remoteModelId }] : [],
    }));
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={action}
      />,
    );
    await user.click(document.querySelector(ADD_ENTRY)!);
    await user.click(document.querySelector('[data-model-provider="openai"]')!);
    await user.type(
      await waitForElement('[data-model-manual-id]'),
      `${MODEL.remoteModelId}{Enter}`,
    );
    await waitFor(() =>
      expect(action).toHaveBeenCalledWith(
        'model.catalog.resolve',
        expect.objectContaining({ ids: [MODEL.remoteModelId] }),
      ),
    );
    await waitFor(() =>
      expect(document.querySelector('[data-model-pick-group="chat"]')).not.toBeNull(),
    );
    expect(saveButton().disabled).toBe(true);
    expect(writes(action)).toEqual([]);
  });

  it('选提供商、填密钥、勾选模型，资料随模型一次写入', async () => {
    const user = userEvent.setup();
    const action = actionWith([CHAT]);
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={action}
      />,
    );

    await connectDeepSeek(user);
    expect(action).toHaveBeenCalledWith(
      'model.catalog.probe',
      expect.objectContaining({ providerId: 'deepseek', auth: 'bearer', apiKey: 'sk-test' }),
    );
    expect(writes(action)).toEqual([]);

    await user.click(document.querySelector('[data-catalog-model="deepseek-flash"]')!);
    await user.click(saveButton());

    await waitFor(() => expect(document.querySelector('[data-model-add-dialog]')).toBeNull());
    // 保存之后对默认模型做一次连接探测，探测落在刚建好的来源上。
    expect(writes(action)).toEqual([
      'model.channel.upsert',
      'model.profile.create-many',
      'model.channel.verify',
    ]);
    expect(action).toHaveBeenCalledWith('model.channel.verify', {
      channelId: 'new-channel',
      remoteModelId: 'deepseek-flash',
    });
    const [, params] = (action.mock.calls as Call[]).find(
      ([method]) => method === 'model.profile.create-many',
    )!;
    expect(params).not.toHaveProperty('defaultProfileIndex');
    expect((params as { profiles: unknown[] }).profiles[0]).toMatchObject({
      channelId: 'new-channel',
      remoteModelId: 'deepseek-flash',
      displayName: 'DeepSeek Flash',
      purpose: 'chat',
      inputModalities: ['text', 'image'],
      contextWindow: 1_048_576,
      thinking: CHAT.suggestedThinking,
      defaults: { purpose: 'chat' },
      knowledge: {
        maxOutputTokens: 393_216,
        toolCalls: true,
        catalogVersion: '2026-10-30',
        sources: CHAT.sources,
      },
    });
  });

  it('没有来源时不出现「刷新模型」，空态主按钮打开添加向导第 1 步', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[]}
        channels={[]}
        currentModelId={null}
        onModelAction={actionWith([])}
      />,
    );
    expect(document.querySelector('[data-model-add]')).toBeNull();
    await user.click(document.querySelector('[data-model-add-source]')!);
    expect(document.querySelector('[data-model-provider="deepseek"]')).not.toBeNull();
  });

  it('有来源时空态不再给添加入口，「刷新模型」读取当前来源', async () => {
    render(
      <ModelCenter
        models={[]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={actionWith([])}
      />,
    );
    expect(document.querySelector('[data-model-add-source]')).toBeNull();
    expect(document.querySelector('[data-model-add]')).not.toBeNull();
  });

  it('探测之后取消，什么都不写', async () => {
    const user = userEvent.setup();
    const action = actionWith([CHAT]);
    render(<ModelCenter models={[]} channels={[]} currentModelId={null} onModelAction={action} />);

    await connectDeepSeek(user);
    await user.click(document.querySelector('[data-catalog-model="deepseek-flash"]')!);
    await user.click(document.querySelector('[data-model-dialog-cancel]')!);

    await waitFor(() => expect(document.querySelector('[data-model-add-dialog]')).toBeNull());
    expect(writes(action)).toEqual([]);
  });

  it('未填密钥不能连接；本机服务无需密钥', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[]}
        channels={[]}
        currentModelId={null}
        onModelAction={actionWith([])}
      />,
    );

    await user.click(document.querySelector(ADD_ENTRY)!);
    await user.click(document.querySelector('[data-model-provider="deepseek"]')!);
    const connect = () => document.querySelector('[data-model-connect]') as HTMLButtonElement;
    expect(connect().disabled).toBe(true);
    await user.click(document.querySelector('[data-model-provider="ollama"]')!);
    expect(connect().disabled).toBe(false);
    expect(document.querySelector('[data-model-api-key]')).toBeNull();
  });

  it('已连接的提供商跳过第 1 步，直接读取现有连接', async () => {
    const user = userEvent.setup();
    const action = actionWith([CHAT, { ...CHAT, id: MODEL.remoteModelId, configuredCount: 1 }]);
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={action}
      />,
    );

    await user.click(document.querySelector(ADD_ENTRY)!);
    await user.click(document.querySelector('[data-model-provider="openai"]')!);

    await waitFor(() =>
      expect(action).toHaveBeenCalledWith('model.catalog.list', { channelId: 'c1' }),
    );
    await user.click(await waitForElement('[data-model-select-all]'));
    await user.click(saveButton());
    await waitFor(() =>
      expect(writes(action)).toEqual(['model.profile.create-many', 'model.channel.verify']),
    );
    expect(action).toHaveBeenCalledWith('model.channel.verify', {
      channelId: CHANNEL.id,
      remoteModelId: CHAT.id,
    });
    expect(action).toHaveBeenCalledWith('model.profile.create-many', {
      profiles: [expect.objectContaining({ channelId: CHANNEL.id, remoteModelId: CHAT.id })],
    });
  });

  it('用途未识别的模型选定用途之前不能添加', async () => {
    const user = userEvent.setup();
    const action = actionWith([UNKNOWN]);
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={action}
      />,
    );

    await connectDeepSeek(user);
    await user.click(document.querySelector('[data-catalog-model="openpangu-2.0-pro"]')!);
    expect(saveButton().disabled).toBe(true);

    await user.click(
      document.querySelector('[data-model-pick-purpose] [role="combobox"]') ??
        document.querySelector('[data-model-pick-purpose]')!,
    );
    await user.click(document.querySelector('.ant-select-item-option[title="向量嵌入"]')!);
    expect(saveButton().disabled).toBe(false);
    await user.click(saveButton());

    await waitFor(() => expect(writes(action)).toContain('model.profile.create-many'));
    const [, params] = (action.mock.calls as Call[]).find(
      ([method]) => method === 'model.profile.create-many',
    )!;
    expect((params as { profiles: unknown[] }).profiles[0]).toMatchObject({
      purpose: 'embedding',
      defaults: { purpose: 'embedding' },
    });
  });

  it('没有功能使用的类型可以添加，用途保持原类型而不落到对话', async () => {
    const user = userEvent.setup();
    const action = actionWith([SPEECH]);
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={action}
      />,
    );

    await connectDeepSeek(user);
    expect(document.querySelector('[data-model-pick-group="__idle"]')).not.toBeNull();
    await user.click(document.querySelector('[data-catalog-model="tts-1"]')!);
    await user.click(saveButton());

    await waitFor(() => expect(writes(action)).toContain('model.profile.create-many'));
    const [, params] = (action.mock.calls as Call[]).find(
      ([method]) => method === 'model.profile.create-many',
    )!;
    expect((params as { profiles: unknown[] }).profiles[0]).toMatchObject({
      purpose: 'speech',
      outputModalities: ['audio'],
    });
  });

  it('没有默认模型时必须选定一个对话模型', async () => {
    const user = userEvent.setup();
    const action = actionWith([CHAT]);
    render(<ModelCenter models={[]} channels={[]} currentModelId={null} onModelAction={action} />);

    await connectDeepSeek(user);
    await user.click(document.querySelector('[data-catalog-model="deepseek-flash"]')!);
    expect(saveButton().disabled).toBe(true);

    await user.click(
      document.querySelector('[data-model-default-select] [role="combobox"]') ??
        document.querySelector('[data-model-default-select]')!,
    );
    await user.click(document.querySelector('.ant-select-item-option[title="DeepSeek Flash"]')!);
    expect(saveButton().disabled).toBe(false);
    await user.click(saveButton());

    await waitFor(() =>
      expect(action).toHaveBeenCalledWith(
        'model.profile.create-many',
        expect.objectContaining({ defaultProfileIndex: 0 }),
      ),
    );
  });

  it('添加名称推断的模型时保留用途及其资料来源', async () => {
    const user = userEvent.setup();
    const action = actionWith([{ ...SPEECH, sources: { kind: 'name' } }]);
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={action}
      />,
    );

    await connectDeepSeek(user);

    await user.click(document.querySelector('[data-catalog-model="tts-1"]')!);
    expect(saveButton().disabled).toBe(false);
    await user.click(saveButton());
    await waitFor(() =>
      expect(action).toHaveBeenCalledWith('model.profile.create-many', {
        profiles: [
          expect.objectContaining({
            remoteModelId: 'tts-1',
            purpose: 'speech',
            knowledge: expect.objectContaining({ sources: { kind: 'name' } }),
          }),
        ],
      }),
    );
  });

  it('探测失败仍可手动输入模型 ID 继续', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async (method: string): Promise<unknown> => {
      if (method === 'model.catalog.probe') {
        throw new Error('服务未提供模型目录接口');
      }
      return method === 'model.channel.upsert' ? { id: 'new-channel' } : {};
    });
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={action}
      />,
    );

    await connectDeepSeek(user);
    expect(document.querySelector('[data-model-catalog-error]')).not.toBeNull();
    await user.type(document.querySelector('[data-model-manual-id]')!, 'my-model{Enter}');

    await waitFor(() =>
      expect(document.querySelector('[data-catalog-model="my-model"]')).not.toBeNull(),
    );
    expect(saveButton().disabled).toBe(true);
  });

  it('手动输入的 ID 带回资料库的资料，用途不必再选', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async (method: string): Promise<unknown> => {
      if (method === 'model.catalog.probe') {
        throw new Error('服务未提供模型目录接口');
      }
      if (method === 'model.catalog.resolve') {
        return { entries: [{ ...CHAT, id: 'my-model' }] };
      }
      return method === 'model.channel.upsert' ? { id: 'new-channel' } : {};
    });
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={action}
      />,
    );

    await connectDeepSeek(user);
    await user.type(document.querySelector('[data-model-manual-id]')!, 'my-model{Enter}');

    await waitFor(() => expect(saveButton().disabled).toBe(false));
    expect(action).toHaveBeenCalledWith(
      'model.catalog.resolve',
      expect.objectContaining({ ids: ['my-model'] }),
    );
  });

  it('端点失败但资料库收录时列出候选并说明未经确认', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={actionWith([CHAT], { degraded: '连接超时' })}
      />,
    );

    await connectDeepSeek(user);

    expect(document.querySelector('[data-model-catalog-error]')).not.toBeNull();
    expect(document.querySelector('[data-catalog-model="deepseek-flash"]')).not.toBeNull();
  });

  it('关闭后迟到的读取结果不再生效', async () => {
    const user = userEvent.setup();
    let finish = (_value: unknown): void => undefined;
    const pending = new Promise<unknown>((resolve) => {
      finish = resolve;
    });
    const action = vi.fn((method: string) =>
      method === 'model.catalog.list' ? pending : Promise.resolve({}),
    );
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={action}
      />,
    );

    await user.click(document.querySelector(ADD_ENTRY)!);
    await user.click(document.querySelector('[data-model-provider="openai"]')!);
    await user.click(document.querySelector('[data-model-dialog-cancel]')!);
    finish({ entries: [CHAT] });

    await waitFor(() => expect(document.querySelector('[data-model-add-dialog]')).toBeNull());
    expect(document.querySelector('[data-catalog-model]')).toBeNull();
  });

  it('写入模型失败后保留选择；重试不重复创建连接', async () => {
    const user = userEvent.setup();
    let failing = true;
    const action = vi.fn(
      async (method: string, _params: Record<string, unknown>): Promise<unknown> => {
        if (method === 'model.catalog.probe') {
          return { entries: [CHAT] };
        }
        if (method === 'model.channel.upsert') {
          return { id: 'new-channel' };
        }
        if (method === 'model.profile.create-many' && failing) {
          failing = false;
          throw new Error('写入失败');
        }
        return {};
      },
    );
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={action}
      />,
    );

    await connectDeepSeek(user);
    await user.click(document.querySelector('[data-catalog-model="deepseek-flash"]')!);
    await user.click(saveButton());
    await waitFor(() =>
      expect(document.querySelector('[data-model-batch-save-error]')).not.toBeNull(),
    );
    await user.click(saveButton());

    await waitFor(() => expect(document.querySelector('[data-model-add-dialog]')).toBeNull());
    expect(
      (action.mock.calls as Call[]).filter(([method]) => method === 'model.channel.upsert'),
    ).toHaveLength(1);
  });

  it('自定义服务要求名称与合法地址', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={actionWith([])}
      />,
    );

    await user.click(document.querySelector(ADD_ENTRY)!);
    await user.click(document.querySelector('[data-model-provider="custom"]')!);
    await user.type(document.querySelector('[data-model-channel-name]')!, 'OpenAI');
    await user.type(document.querySelector('[data-model-channel-base-url]')!, '127.0.0.1:9');
    await user.type(document.querySelector('[data-model-api-key]')!, 'sk');
    const connect = document.querySelector<HTMLButtonElement>('[data-model-connect]')!;
    expect(connect.disabled).toBe(true);

    await user.clear(document.querySelector('[data-model-channel-name]')!);
    await user.type(document.querySelector('[data-model-channel-name]')!, '自建网关');
    await user.clear(document.querySelector('[data-model-channel-base-url]')!);
    await user.type(
      document.querySelector('[data-model-channel-base-url]')!,
      'http://127.0.0.1:9/v1',
    );
    expect(connect.disabled).toBe(false);
  });
});

async function waitForElement(selector: string): Promise<Element> {
  await waitFor(() => expect(document.querySelector(selector)).not.toBeNull());
  return document.querySelector(selector)!;
}
