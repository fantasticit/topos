import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProviderSourceLogo } from '@/features/models/ui/ProviderSourceLogo.js';
import { ComposerModel } from '@/features/models/ui/ComposerModel.js';
import { ModelRuntimeProvider } from '@/features/models/application/task-model-choice.js';
import { ModelSettingsProvider } from '@/features/models/application/model-settings-context.js';
import type { ListedModel, ListedModelChannel } from '@/platform/host/contracts/model-listings.js';

afterEach(cleanup);
const channel: ListedModelChannel = {
  id: 'connection',
  displayName: '自有连接',
  providerId: 'openai',
  protocol: 'openai-compatible',
  baseUrl: 'http://127.0.0.1:9',
  auth: 'none',
  apiKeySet: false,
};
it('设置来源按连接键解析品牌，未知来源不按显示名猜测品牌', () => {
  const view = render(
    <ModelSettingsProvider
      value={{ channels: [channel], models: [], currentModelId: null, run: undefined }}
    >
      <ProviderSourceLogo sourceKey="connection" />
      <ProviderSourceLogo sourceKey="removed" name="OpenAI" />
    </ModelSettingsProvider>,
  );
  expect(view.container.querySelectorAll('[data-provider-logo="openai"]')).toHaveLength(1);
  expect(view.container.querySelectorAll('[data-provider-initial]')).toHaveLength(1);
});
it('模型选择器使用运行时真实来源，将图标接到分组入口', async () => {
  const model: ListedModel = {
    id: 'profile',
    channelId: 'connection',
    channelDisplayName: '自有连接',
    displayName: '本机模型',
    remoteModelId: 'remote',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    references: [],
  };
  const view = render(
    <ModelRuntimeProvider bridge={undefined} channels={[channel]}>
      <ComposerModel
        models={[model]}
        currentModelId="profile"
        onSelect={vi.fn()}
        onConfigure={vi.fn()}
      />
    </ModelRuntimeProvider>,
  );
  fireEvent.click(view.container.querySelector('[data-composer-model]')!);
  await waitFor(() =>
    expect(
      document.querySelector(
        '[data-model-channel-group="connection"] h3 [data-provider-logo="openai"]',
      ),
    ).not.toBeNull(),
  );
});
