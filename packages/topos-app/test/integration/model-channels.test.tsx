import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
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

async function chooseModelMenu(user: UserEvent, name: string, modelId = MODEL.id) {
  await user.click(document.querySelector(`[data-model-more="${modelId}"]`)!);
  await user.click(await screen.findByRole('menuitem', { name }));
}

async function chooseChannelMenu(user: UserEvent, name: string, channelId = CHANNEL.id) {
  await user.click(screen.getByRole('tab', { name: '提供商' }));
  await user.click(document.querySelector(`[data-model-channel-more="${channelId}"]`)!);
  await user.click(await screen.findByRole('menuitem', { name }));
}

describe('模型与连接的修改', () => {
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

    await chooseModelMenu(user, '复制为新模型');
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

    await chooseModelMenu(user, '复制为新模型');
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

    await chooseModelMenu(user, '复制为新模型', 'embedding');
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

    await chooseModelMenu(user, '修改');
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

    await chooseModelMenu(user, '修改');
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

    await chooseModelMenu(user, '修改');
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

    await chooseModelMenu(user, '修改');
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

  it('修改连接时留空密钥不清除，只有单独的清除动作才会删除', async () => {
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

    await chooseChannelMenu(user, '修改连接');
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
    await chooseChannelMenu(user, '修改连接');
    await user.click(document.querySelector('[data-model-channel-clear-key]')!);
    await user.click(document.querySelector('[data-model-channel-save]')!);

    await waitFor(() =>
      expect(onModelAction).toHaveBeenCalledWith(
        'model.channel.upsert',
        expect.objectContaining({ clearApiKey: true }),
      ),
    );
  });

  it('服务地址变更后必须重新填写或明确清除已存密钥', async () => {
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

    await chooseChannelMenu(user, '修改连接');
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

    await chooseModelMenu(user, '删除');

    // 确认框走 antd 的命令式 confirm：它先 setTimeout 再用独立的 React 根渲染，点击返回时
    // 未必已挂上。等的是确认框正文本身出现，不是赌 userEvent 的尾随 tick 排在它后面。
    await waitFor(() =>
      expect(document.querySelector('[data-model-reference-impact="1"]')).not.toBeNull(),
    );
  });

  it('修改既有连接的提供商分类时不覆盖自定义名称与地址', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async (method: string) =>
      method === 'model.channel.upsert' ? { id: 'c1' } : { entries: [] },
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

    await chooseChannelMenu(user, '修改连接');
    await user.click(document.querySelector('.ant-modal [role="combobox"]')!);
    await user.click(document.querySelector('.ant-select-item-option[title="OpenAI"]')!);
    expect((document.querySelector('[data-model-channel-name]') as HTMLInputElement).value).toBe(
      '生产推理渠道',
    );
    await user.click(document.querySelector('[data-model-channel-save]')!);

    await waitFor(() =>
      expect(onModelAction).toHaveBeenCalledWith(
        'model.channel.upsert',
        expect.objectContaining({
          id: 'c1',
          providerId: 'openai',
          displayName: '生产推理渠道',
          baseUrl: 'https://127.0.0.1:9443/v1',
        }),
      ),
    );
    await waitFor(() => expect(document.querySelector('[data-model-add-step="2"]')).not.toBeNull());
  });

  it('保存时资料原样带回，手动来源由宿主比对记录', async () => {
    const user = userEvent.setup();
    const onModelAction = vi.fn(async () => ({}));
    const knowledge = { toolCalls: true, sources: { contextWindow: 'catalog' as const } };
    render(
      <ModelCenter
        models={[{ ...RICH_MODEL, knowledge }]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={onModelAction}
      />,
    );

    await chooseModelMenu(user, '修改');
    await user.type(document.querySelector('[data-model-display-name]')!, '二');
    await user.click(document.querySelector('[data-model-save]')!);

    await waitFor(() =>
      expect(onModelAction).toHaveBeenCalledWith(
        'model.profile.update',
        expect.objectContaining({ knowledge }),
      ),
    );
  });
});
