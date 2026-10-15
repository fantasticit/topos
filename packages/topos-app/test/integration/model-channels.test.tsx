import { cleanup, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ModelCenter } from '@/features/models/ui/ModelCenter.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { RpcError } from '@/platform/host/rpc-client.js';

afterEach(cleanup);

const CHANNEL: ListedModelChannel = {
  id: 'c1',
  displayName: '本地渠道',
  protocol: 'openai-compatible',
  baseUrl: 'http://127.0.0.1:11434/v1',
  auth: 'none',
  apiKeySet: false,
};

const MODEL: ListedModel = {
  id: 'p1',
  channelId: 'c1',
  channelDisplayName: '本地渠道',
  displayName: '主要配置',
  remoteModelId: 'model-a',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat', temperature: 0.2 },
  references: ['默认对话模型'],
};

const RICH_MODEL: ListedModel = {
  ...MODEL,
  contextWindow: 128_000,
  rpmLimit: 15,
  fillUsage: ['cacheWriteTokens'],
  usageScope: 'cache-included',
  defaults: {
    purpose: 'chat',
    temperature: 0.2,
    topP: 0.8,
    maxOutputTokens: 2048,
  },
};

describe('模型渠道设置', () => {
  it('从插件目录投影出的用途名称进入模型列表，不需要 App 认识用途键', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[
          {
            ...MODEL,
            purpose: 'acme.speech',
            outputModalities: ['audio'],
            defaults: { purpose: 'acme.speech', voice: 'calm' },
            references: [],
          },
        ]}
        channels={[CHANNEL]}
        currentModelId={null}
        purposeOptions={[
          {
            value: 'acme.speech',
            label: '语音合成',
            inputModalities: ['text'],
            outputModalities: ['audio'],
          },
        ]}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);

    expect(document.querySelector('[data-model-profile="p1"]')?.textContent).toContain('语音合成');
  });

  it('没有默认模型时可直接把现有兼容配置设为默认', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async () => ({}));
    render(
      <ModelCenter
        models={[{ ...MODEL, references: [], available: true }]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    await user.click(document.querySelector('[data-model-select-default="p1"]')!);

    await waitFor(() =>
      expect(onModelAction).toHaveBeenCalledWith('model.select', { profileId: 'p1' }),
    );
  });

  it('不可用或不兼容的配置不能设为默认对话模型', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[
          { ...MODEL, id: 'unavailable', available: false, references: [] },
          { ...MODEL, id: 'embedding', purpose: 'embedding', references: [] },
        ]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={async () => ({})}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    expect(document.querySelector('[data-model-select-default]')).toBeNull();
  });

  it('默认模型选择进行中时禁用其他渠道的同类操作', async () => {
    const user = userEvent.setup();
    let finish = (_value: unknown): void => undefined;
    const pending = new Promise<unknown>((resolve) => {
      finish = resolve;
    });
    const onModelAction = vi.fn((method: string) =>
      method === 'model.select' ? pending : Promise.resolve({}),
    );
    render(
      <ModelCenter
        models={[
          { ...MODEL, references: [] },
          { ...MODEL, id: 'p2', channelId: 'c2', references: [] },
        ]}
        channels={[CHANNEL, { ...CHANNEL, id: 'c2', displayName: '备用渠道' }]}
        currentModelId={null}
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    await user.click(document.querySelector('[data-model-channel="c2"]')!);
    await user.click(document.querySelector('[data-model-select-default="p1"]')!);

    expect(
      (document.querySelector('[data-model-select-default="p2"]') as HTMLButtonElement).disabled,
    ).toBe(true);
    finish({});
    await waitFor(() =>
      expect(
        (document.querySelector('[data-model-select-default="p2"]') as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });

  it('渠道操作与摘要共享同一标题行边界并保持可用', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={async () => ({})}
      />,
    );

    const channelRow = document.querySelector<HTMLElement>('[data-model-channel="c1"]')!;
    await user.click(within(channelRow).getByRole('button', { name: '修改渠道' }));

    expect(document.querySelector('[data-model-channel-name]')).not.toBeNull();
  });

  it('键盘执行渠道操作时不切换渠道展开状态', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={async () => ({})}
      />,
    );

    const channelRow = document.querySelector<HTMLElement>('[data-model-channel="c1"]')!;
    const collapseHeader = channelRow.closest<HTMLElement>('[role="button"][aria-expanded]')!;
    within(channelRow).getByRole('button', { name: '修改渠道' }).focus();
    await user.keyboard('{Enter}');

    expect(collapseHeader.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-model-channel-name]')).not.toBeNull();
  });

  it('关闭尚未完成的目录同步后，迟到结果不会重新打开选择器', async () => {
    const user = userEvent.setup();
    let resolveCatalog = (_value: unknown): void => undefined;
    const pending = new Promise<unknown>((resolve) => {
      resolveCatalog = resolve;
    });
    const onModelAction = vi.fn((method: string) =>
      method === 'model.catalog.list' ? pending : Promise.resolve({}),
    );
    render(
      <ModelCenter
        models={[]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={onModelAction}
      />,
    );

    const sync = document.querySelector('[data-model-profile-add]')!;
    await user.click(sync);
    expect(sync.hasAttribute('disabled')).toBe(true);
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-default')!);
    resolveCatalog([{ id: 'late-model', configuredCount: 0 }]);

    await waitFor(() => {
      expect(document.querySelector('[data-model-manual-id]')).toBeNull();
    });
  });

  it('取消新增渠道后再次打开，不保留上一次未提交的草稿', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[]}
        channels={[]}
        currentModelId={null}
        onModelAction={async () => ({})}
      />,
    );

    await user.click(document.querySelector('[data-model-channel-add]')!);
    const first = document.querySelector('[data-model-channel-name]')!;
    await user.clear(first);
    await user.type(first, '未保存草稿');
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-default')!);
    await user.click(document.querySelector('[data-model-channel-add]')!);

    expect(
      (document.querySelector('[data-model-channel-name]') as HTMLInputElement).value,
    ).not.toBe('未保存草稿');
  });

  it('修改既有渠道的提供商分类时不覆盖自定义名称与端点', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async (method: string) =>
      method === 'model.channel.upsert' ? { id: 'c1' } : [],
    );
    const customized = {
      ...CHANNEL,
      providerId: 'deepseek',
      displayName: '生产推理渠道',
      baseUrl: 'https://127.0.0.1:9443/v1',
    };
    render(
      <ModelCenter
        models={[]}
        channels={[customized]}
        currentModelId={null}
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[aria-label="修改渠道"]')!);
    await user.click(document.querySelector('.ant-modal [role="combobox"]')!);
    await user.click(document.querySelector('.ant-select-item-option[title="OpenAI"]')!);

    expect((document.querySelector('[data-model-channel-name]') as HTMLInputElement).value).toBe(
      '生产推理渠道',
    );
    expect(
      (document.querySelector('[data-model-channel-base-url]') as HTMLInputElement).value,
    ).toBe('https://127.0.0.1:9443/v1');
    await user.click(document.querySelector('[data-model-channel-save]')!);
    await waitFor(() =>
      expect(onModelAction).toHaveBeenCalledWith(
        'model.channel.upsert',
        expect.objectContaining({
          providerId: 'openai',
          displayName: '生产推理渠道',
          baseUrl: 'https://127.0.0.1:9443/v1',
        }),
      ),
    );
  });

  it('保存渠道后立即同步目录，并将勾选模型一次批量保存', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async (method: string, _params: Record<string, unknown>) => {
      if (method === 'model.channel.upsert') {
        return { id: 'new-channel' };
      }
      if (method === 'model.catalog.list') {
        return [{ id: 'model-a', configuredCount: 0 }];
      }
      return {};
    });
    render(
      <ModelCenter models={[]} channels={[]} currentModelId={null} onModelAction={onModelAction} />,
    );

    await user.click(document.querySelector('[data-model-channel-add]')!);
    const name = document.querySelector('[data-model-channel-name]')!;
    await user.clear(name);
    await user.type(name, '新的本地渠道');
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-primary')!);

    await waitFor(() => {
      expect(onModelAction).toHaveBeenCalledWith(
        'model.catalog.list',
        expect.objectContaining({ channelId: 'new-channel' }),
      );
    });
    await user.click(document.querySelector('[data-catalog-model="model-a"]')!);
    await user.click(document.querySelector('[data-model-default-choice="model-a"]')!);
    await user.click(document.querySelector('[data-model-batch-save]')!);

    await waitFor(() => {
      expect(onModelAction).toHaveBeenCalledWith(
        'model.profile.create-many',
        expect.objectContaining({ defaultProfileIndex: 0 }),
      );
    });
    const create = onModelAction.mock.calls.find(
      ([method]) => method === 'model.profile.create-many',
    );
    expect((create?.[1] as { profiles: readonly unknown[] }).profiles).toHaveLength(1);
  });

  it('目录同步失败后仍可手动添加并保存', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async (method: string) => {
      if (method === 'model.catalog.list') {
        throw new Error('catalog unavailable');
      }
      return {};
    });
    render(
      <ModelCenter
        models={[]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[data-model-profile-add]')!);
    const manual = document.querySelector('[data-model-manual-id]')!;
    await user.type(manual, 'manual-model');
    await user.click(manual.closest('.ant-space-compact')!.querySelector('button')!);
    await user.click(document.querySelector('[data-model-default-choice="manual-model"]')!);
    await user.click(document.querySelector('[data-model-batch-save]')!);

    await waitFor(() => {
      expect(onModelAction).toHaveBeenCalledWith(
        'model.profile.create-many',
        expect.objectContaining({ defaultProfileIndex: 0 }),
      );
    });
  });

  it('手动添加已选中的远端模型不会清空已编辑草稿', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async (method: string) =>
      method === 'model.catalog.list' ? [{ id: 'model-a', configuredCount: 0 }] : {},
    );
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[data-model-profile-add]')!);
    const picker = document.querySelector('[data-model-batch-save]')!.closest('.ant-modal')!;
    await user.click(picker.querySelector('[data-catalog-model="model-a"]')!);
    await user.click(picker.querySelector('.ant-collapse-header')!);
    const alias = picker.querySelector('[data-model-display-name]')!;
    await user.clear(alias);
    await user.type(alias, '保留的参数变体');

    const manual = picker.querySelector('[data-model-manual-id]')!;
    await user.type(manual, 'model-a');
    await user.click(manual.closest('.ant-space-compact')!.querySelector('button')!);

    expect((picker.querySelector('[data-model-display-name]') as HTMLInputElement).value).toBe(
      '保留的参数变体',
    );
  });

  it('批量保存失败时保留选择器，并在当前对话框显示错误', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async (method: string) => {
      if (method === 'model.catalog.list') {
        return [{ id: 'model-b', configuredCount: 0 }];
      }
      if (method === 'model.profile.create-many') {
        throw new Error('批量保存失败');
      }
      return {};
    });
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[data-model-profile-add]')!);
    await user.click(document.querySelector('[data-catalog-model="model-b"]')!);
    await user.click(document.querySelector('[data-model-batch-save]')!);

    await waitFor(() =>
      expect(document.querySelector('[data-model-batch-save-error]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-model-manual-id]')).not.toBeNull();
  });

  it('复制配置沿用渠道和远端标识，但通过批量接口创建新的稳定配置', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async (_method: string, _params: Record<string, unknown>) => ({}));
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    await user.click(document.querySelector('[aria-label="复制配置"]')!);
    const alias = document.querySelector('[data-model-display-name]')!;
    await user.clear(alias);
    await user.type(alias, '低温配置');
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-primary')!);

    await waitFor(() => expect(onModelAction).toHaveBeenCalled());
    const [, params] = onModelAction.mock.calls.find(
      ([method]) => method === 'model.profile.create-many',
    )!;
    const [profile] = (params as { profiles: readonly Record<string, unknown>[] }).profiles;
    expect(profile).toMatchObject({
      channelId: 'c1',
      remoteModelId: 'model-a',
      displayName: '低温配置',
    });
    expect(params).not.toHaveProperty('defaultProfileIndex');
  });

  it('复制配置时已占用的渠道内别名不能提交', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={async () => ({})}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    await user.click(document.querySelector('[aria-label="复制配置"]')!);
    const alias = document.querySelector('[data-model-display-name]')!;
    await user.clear(alias);
    await user.type(alias, MODEL.displayName);

    expect(
      document.querySelector('.ant-modal-footer .ant-btn-primary')?.hasAttribute('disabled'),
    ).toBe(true);
  });

  it('尚无默认模型时复制非对话配置会说明阻塞原因，避免提交宿主必然拒绝的请求', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async () => ({}));
    const embedding: ListedModel = {
      ...MODEL,
      id: 'embedding',
      displayName: '检索向量',
      purpose: 'embedding',
      defaults: { purpose: 'embedding', dimensions: 768 },
    };
    render(
      <ModelCenter
        models={[embedding]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    await user.click(document.querySelector('[aria-label="复制配置"]')!);
    const save = document.querySelector('.ant-modal-footer .ant-btn-primary') as HTMLButtonElement;

    expect(save.disabled).toBe(true);
    expect(document.querySelector('[data-model-default-copy-choice]')).toBeNull();
    expect(document.querySelector('[data-model-default-required]')).not.toBeNull();
    expect(onModelAction).not.toHaveBeenCalled();
  });

  it('修改配置保留已有高级字段，并提交改过的窗口与 RPM', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async () => ({}));
    render(
      <ModelCenter
        models={[RICH_MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    await user.click(document.querySelector('[aria-label="修改配置"]')!);
    const context = document.querySelector(
      '[data-model-context-window] input, input[data-model-context-window]',
    )!;
    const rpm = document.querySelector(
      '[data-model-rpm-limit] input, input[data-model-rpm-limit]',
    )!;
    await user.clear(context);
    await user.type(context, '200000');
    await user.clear(rpm);
    await user.type(rpm, '30');
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-primary')!);

    await waitFor(() => {
      expect(onModelAction).toHaveBeenCalledWith(
        'model.profile.update',
        expect.objectContaining({
          id: 'p1',
          contextWindow: 200_000,
          rpmLimit: 30,
          fillUsage: ['cacheWriteTokens'],
          usageScope: 'cache-included',
          defaults: {
            purpose: 'chat',
            temperature: 0.2,
            topP: 0.8,
            maxOutputTokens: 2048,
          },
        }),
      );
    });
  });

  it('高级设置可一次清除模型级生成参数，但保留服务限制', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async () => ({}));
    render(
      <ModelCenter
        models={[RICH_MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    await user.click(document.querySelector('[aria-label="修改配置"]')!);
    await user.click(document.querySelector('[data-model-clear-defaults]')!);
    await user.click(document.querySelector('[data-model-save]')!);

    await waitFor(() =>
      expect(onModelAction).toHaveBeenCalledWith(
        'model.profile.update',
        expect.objectContaining({
          defaults: { purpose: 'chat' },
          contextWindow: 128_000,
          rpmLimit: 15,
        }),
      ),
    );
  });

  it('修改分类先由宿主返回实际影响，再按该快照二次确认', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(
      async (method: string, params: Record<string, unknown>): Promise<unknown> => {
        if (
          method === 'model.profile.update' &&
          params.confirmedIncompatibleReferences === undefined
        ) {
          throw new RpcError(-32_000, '需要确认', {
            code: 'MODEL_REFERENCES_INCOMPATIBLE',
            references: ['默认对话模型'],
          });
        }
        return {};
      },
    );
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    await user.click(document.querySelector('[aria-label="修改配置"]')!);
    await user.click(document.querySelector('[data-model-purpose]')!);
    await user.click(document.querySelector('.ant-select-item-option[title="向量嵌入"]')!);
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-primary')!);
    await waitFor(() => {
      expect(document.querySelector('[data-model-reference-impact="1"]')).not.toBeNull();
    });

    const firstUpdate = onModelAction.mock.calls.find(
      ([method]) => method === 'model.profile.update',
    )?.[1];
    expect(firstUpdate).not.toHaveProperty('confirmedIncompatibleReferences');
    await user.click(document.querySelector('.ant-modal-confirm-btns .ant-btn-primary')!);

    await waitFor(() => {
      expect(onModelAction).toHaveBeenCalledWith(
        'model.profile.update',
        expect.objectContaining({ confirmedIncompatibleReferences: ['默认对话模型'] }),
      );
    });
  });

  it('取消解除不兼容引用是正常交互，编辑器保留且不显示保存错误', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async () => {
      throw new RpcError(-32_000, '需要确认', {
        code: 'MODEL_REFERENCES_INCOMPATIBLE',
        references: ['默认对话模型'],
      });
    });
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    await user.click(document.querySelector('[aria-label="修改配置"]')!);
    await user.click(document.querySelector('[data-model-save]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-model-reference-impact="1"]')).not.toBeNull(),
    );
    await user.click(
      document.querySelector('.ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary)')!,
    );

    await waitFor(() => expect(document.querySelector('[data-model-editor]')).not.toBeNull());
    expect(document.querySelector('[data-model-save-error]')).toBeNull();
  });

  it('修改渠道时留空密钥不清除，只有单独的清除动作才会删除', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async (method: string, _params: Record<string, unknown>) =>
      method === 'model.channel.upsert' ? { id: 'c1' } : [],
    );
    const protectedChannel: ListedModelChannel = {
      ...CHANNEL,
      auth: 'bearer',
      apiKeySet: true,
    };
    const view = render(
      <ModelCenter
        models={[MODEL]}
        channels={[protectedChannel]}
        currentModelId="p1"
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[aria-label="修改渠道"]')!);
    await user.click(document.querySelector('[data-model-channel-save]')!);
    await waitFor(() =>
      expect(onModelAction).toHaveBeenCalledWith('model.channel.upsert', expect.anything()),
    );
    const untouched = onModelAction.mock.calls.find(
      ([method]) => method === 'model.channel.upsert',
    )?.[1];
    expect(untouched).not.toHaveProperty('apiKey');
    expect(untouched).not.toHaveProperty('clearApiKey');

    view.unmount();
    onModelAction.mockClear();
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[protectedChannel]}
        currentModelId="p1"
        onModelAction={onModelAction}
      />,
    );
    await user.click(document.querySelector('[aria-label="修改渠道"]')!);
    await user.click(document.querySelector('[data-model-channel-clear-key]')!);
    await user.click(document.querySelector('[data-model-channel-save]')!);

    await waitFor(() =>
      expect(onModelAction).toHaveBeenCalledWith(
        'model.channel.upsert',
        expect.objectContaining({ clearApiKey: true }),
      ),
    );
  });

  it('渠道端点变更后必须重新填写或明确清除已存密钥', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async () => ({ id: 'c1' }));
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[{ ...CHANNEL, auth: 'bearer', apiKeySet: true }]}
        currentModelId="p1"
        onModelAction={onModelAction}
      />,
    );

    await user.click(document.querySelector('[aria-label="修改渠道"]')!);
    await user.clear(document.querySelector('[data-model-channel-base-url]')!);
    await user.type(
      document.querySelector('[data-model-channel-base-url]')!,
      'https://127.0.0.1:9443/v1',
    );

    expect(
      (document.querySelector('[data-model-channel-save]') as HTMLButtonElement | null)?.disabled,
    ).toBe(true);
    await user.click(document.querySelector('[data-model-channel-clear-key]')!);
    await user.click(document.querySelector('[data-model-channel-save]')!);

    await waitFor(() =>
      expect(onModelAction).toHaveBeenCalledWith(
        'model.channel.upsert',
        expect.objectContaining({
          baseUrl: 'https://127.0.0.1:9443/v1',
          clearApiKey: true,
        }),
      ),
    );
  });

  it('删除确认暴露实际引用影响', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={async () => ({})}
      />,
    );

    await user.click(document.querySelector('[data-model-channel="c1"]')!);
    await user.click(document.querySelector('[aria-label="删除配置"]')!);

    // 确认框走 antd 的命令式 confirm：它先 setTimeout 再用独立的 React 根渲染，点击返回时
    // 未必已挂上。等的是确认框正文本身出现，不是赌 userEvent 的尾随 tick 排在它后面。
    await waitFor(() =>
      expect(document.querySelector('[data-model-reference-impact="1"]')).not.toBeNull(),
    );
  });
});

/**
 * **渠道行那颗钮就是「添加模型」。**
 *
 * 它从前叫「刷新模型列表」——那个名字只说了它做的第一步（拉一次渠道目录），而它真正
 * 打开的是「选择并配置模型」：在那里既能勾目录里的模型，也能直接手动输入一个标识加进来
 * （目录拉不回来的自建网关就靠后者）。名字与用途对不上时，旁边就会被补出第二个"添加"
 * 入口，两颗钮做同一件事，谁也说不清该点哪个。
 *
 * 判据落在**点下去之后到底开了什么**，不在按钮叫什么。
 */
describe('渠道行的添加模型入口', () => {
  it('点它打开选择并配置模型，那里能手动输入标识', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[]}
        channels={[CHANNEL]}
        currentModelId="other"
        onModelAction={async () => ({ models: [] })}
      />,
    );

    await user.click(document.querySelector('[data-model-profile-add="c1"]')!);

    await waitFor(() => {
      expect(document.querySelector('[data-model-manual-id]')).not.toBeNull();
    });
  });
});
