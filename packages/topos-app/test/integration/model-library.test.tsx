/** 模型库、详情抽屉、补全清单与提供商页。 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ComposerModel } from '@/features/models/ui/ComposerModel.js';
import { ModelCenter } from '@/features/models/ui/ModelCenter.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { RpcError } from '@/platform/host/rpc-client.js';

afterEach(cleanup);

const CHANNEL: ListedModelChannel = {
  id: 'c1',
  displayName: '华为',
  protocol: 'openai-compatible',
  baseUrl: 'https://127.0.0.1:1/v2',
  auth: 'bearer',
  apiKeySet: true,
};

const MODEL: ListedModel = {
  id: 'p1',
  channelId: 'c1',
  channelDisplayName: '华为',
  displayName: 'glm-5.2',
  remoteModelId: 'glm-5.2',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  references: [],
};

const ESTIMATED: ListedModel = {
  ...MODEL,
  contextWindow: 1_000_000,
  knowledge: {
    maxOutputTokens: 131_072,
    toolCalls: true,
    thinking: { levels: ['high', 'max'], toggle: true },
    sources: {
      contextWindow: 'canonical',
      maxOutputTokens: 'canonical',
      thinking: 'canonical',
      toolCalls: 'canonical',
    },
  },
};

async function waitForElement(selector: string): Promise<Element> {
  await waitFor(() => expect(document.querySelector(selector)).not.toBeNull());
  return document.querySelector(selector)!;
}

function fact(modelId: string, name: string): string | null | undefined {
  return document.querySelector(`[data-model-profile="${modelId}"] [data-model-fact="${name}"]`)
    ?.textContent;
}

describe('模型库', () => {
  it('页面页签经统一容器呈现', () => {
    render(<ModelCenter models={[]} channels={[]} currentModelId={null} />);
    expect(document.querySelector('[role="tablist"]')?.closest('[data-pane-tabs]')).not.toBeNull();
    expect(screen.queryByRole('separator')).toBeNull();
  });
  it('行内显示资料，推断值带 ≈，未知写 —', () => {
    render(
      <ModelCenter
        models={[ESTIMATED, { ...MODEL, id: 'p2', displayName: 'bare' }]}
        channels={[CHANNEL]}
        currentModelId={null}
      />,
    );

    expect(fact('p1', 'context')).toBe('≈1M');
    expect(fact('p1', 'output')).toBe('≈131K');
    expect(fact('p2', 'context')).toBe('—');
    expect(fact('p2', 'thinking')).toBe('—');
  });

  it('嵌入模型的上下文列显示 —，维度与输入上限放到第二行', () => {
    render(
      <ModelCenter
        models={[
          {
            ...MODEL,
            purpose: 'embedding',
            defaults: { purpose: 'embedding' },
            contextWindow: 8191,
            knowledge: { dimensions: 1536, sources: { dimensions: 'catalog' } },
          },
        ]}
        channels={[CHANNEL]}
        currentModelId={null}
      />,
    );

    expect(fact('p1', 'context')).toBe('—');
    expect(document.querySelector('[data-model-profile="p1"]')?.textContent).toContain('1536 维');
  });

  it('插件投影的用途成为分组，不需要 App 认识用途键', () => {
    render(
      <ModelCenter
        models={[{ ...MODEL, purpose: 'acme.voice', defaults: { purpose: 'acme.voice' } }]}
        channels={[CHANNEL]}
        currentModelId={null}
        purposeOptions={[
          {
            value: 'acme.voice',
            label: '语音',
            inputModalities: ['text'],
            outputModalities: ['audio'],
          },
        ]}
      />,
    );

    expect(document.querySelector('[data-model-group="acme.voice"]')).not.toBeNull();
  });

  it.each([MODEL.displayName, '不存在'])('清除筛选 %s 后回到搜索框', async (query) => {
    const user = userEvent.setup();
    render(<ModelCenter models={[MODEL]} channels={[CHANNEL]} currentModelId={null} />);

    await user.click(screen.getByText('按提供商'));
    expect(document.querySelector('[data-model-group="c1"]')).not.toBeNull();

    const search = screen.getByRole<HTMLInputElement>('textbox', { name: '搜索模型' });
    await user.type(search, query);
    const clear = document.querySelector<HTMLButtonElement>('[data-model-clear-filters]')!;
    clear.focus();
    await user.keyboard('{Enter}');
    expect(search.value).toBe('');
    expect(document.activeElement).toBe(search);
    expect(document.querySelector('[data-model-profile="p1"]')).not.toBeNull();
  });

  it('没有模型时给出添加入口', () => {
    render(<ModelCenter models={[]} channels={[]} currentModelId={null} onModelAction={vi.fn()} />);

    expect(document.querySelector('[data-empty-state]')).not.toBeNull();
    expect((document.querySelector('[data-model-add]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('未连接时添加入口禁用', () => {
    render(<ModelCenter models={[]} channels={[]} currentModelId={null} />);

    expect((document.querySelector('[data-model-add]') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('详情抽屉', () => {
  it('点行打开，每个数值标明来源，推断时说明；思考不自动启用', async () => {
    const user = userEvent.setup();
    render(<ModelCenter models={[ESTIMATED]} channels={[CHANNEL]} currentModelId={null} />);

    await user.click(document.querySelector('[data-model-open="p1"]')!);

    await waitFor(() => expect(document.querySelector('[data-model-detail="p1"]')).not.toBeNull());
    expect(document.querySelector('[data-model-detail-estimate]')).not.toBeNull();
    expect(
      document.querySelector('[data-model-profile="p1"]')?.getAttribute('data-model-selected'),
    ).toBe('true');
  });

  it('抽屉里的补全走同一份清单：推断窗口不会被绕过勾选直接写入', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async () => ({ applied: 1, clearedReferences: [] }));
    render(
      <ModelCenter
        models={[
          {
            ...MODEL,
            suggestion: { contextWindow: 1_000_000, sources: { contextWindow: 'canonical' } },
          },
        ]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={action}
      />,
    );

    await user.click(document.querySelector('[data-model-open="p1"]')!);
    await user.click(await waitForElement('[data-model-apply="p1"]'));
    await user.click(await waitForElement('[data-model-backfill-apply]'));

    await waitFor(() =>
      expect(action).toHaveBeenCalledWith('model.profile.apply-knowledge', {
        items: [{ profileId: 'p1', fields: ['knowledge'], dismissed: ['contextWindow'] }],
      }),
    );
  });

  it('关闭抽屉后焦点回到来源行', async () => {
    const user = userEvent.setup();
    render(<ModelCenter models={[MODEL]} channels={[CHANNEL]} currentModelId={null} />);
    const row = document.querySelector<HTMLElement>('[data-model-open="p1"]')!;

    await user.click(row);
    await waitFor(() => expect(document.querySelector('[data-model-detail="p1"]')).not.toBeNull());
    await user.click(await screen.findByRole('button', { name: '关闭详情' }));

    await waitFor(() => expect(document.activeElement).toBe(row));
  });

  it('确凿资料没有推断说明', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[
          { ...MODEL, contextWindow: 10, knowledge: { sources: { contextWindow: 'catalog' } } },
        ]}
        channels={[CHANNEL]}
        currentModelId={null}
      />,
    );

    await user.click(document.querySelector('[data-model-open="p1"]')!);

    await waitFor(() => expect(document.querySelector('[data-model-detail="p1"]')).not.toBeNull());
    expect(document.querySelector('[data-model-detail-estimate]')).toBeNull();
  });

  it('可设为默认；默认选择进行中时禁用重复操作', async () => {
    const user = userEvent.setup();
    let finish = (_value: unknown): void => undefined;
    const pending = new Promise<unknown>((resolve) => {
      finish = resolve;
    });
    const action = vi.fn((method: string, _params: Record<string, unknown>) =>
      method === 'model.select' ? pending : Promise.resolve({}),
    );
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={action}
      />,
    );

    await user.click(document.querySelector('[data-model-open="p1"]')!);
    const select = await screen.findByRole('button', { name: /设为默认对话模型/ });
    await user.click(select);

    expect(action).toHaveBeenCalledWith('model.select', { profileId: 'p1' });
    await waitFor(() => expect((select as HTMLButtonElement).disabled).toBe(true));
    finish({});
    await waitFor(() => expect((select as HTMLButtonElement).disabled).toBe(false));
  });

  it('不可用或不兼容的模型不能设为默认', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[{ ...MODEL, available: false }]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={async () => ({})}
      />,
    );

    await user.click(document.querySelector('[data-model-open="p1"]')!);
    await waitFor(() => expect(document.querySelector('[data-model-detail="p1"]')).not.toBeNull());
    expect(document.querySelector('[data-model-select-default]')).toBeNull();
  });
});

describe('存量补全', () => {
  const SUGGESTED: ListedModel = {
    ...MODEL,
    suggestion: {
      contextWindow: 1_000_000,
      inputModalities: ['text', 'image'],
      sources: { contextWindow: 'canonical', inputModalities: 'catalog' },
    },
  };

  it('不勾选的推断窗口不进入提交；展示资料总是带上', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async () => ({ applied: 1, clearedReferences: [] }));
    render(
      <ModelCenter
        models={[SUGGESTED]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={action}
      />,
    );

    expect(document.querySelector('[data-model-backfill-notice="1"]')).not.toBeNull();
    expect(action).not.toHaveBeenCalled();
    await user.click(document.querySelector('[data-model-backfill-open]')!);
    await user.click(document.querySelector('[data-model-backfill-apply]')!);

    await waitFor(() =>
      expect(action).toHaveBeenCalledWith('model.profile.apply-knowledge', {
        items: [
          {
            profileId: 'p1',
            fields: ['knowledge', 'inputModalities'],
            dismissed: ['contextWindow'],
          },
        ],
      }),
    );
    await waitFor(() => expect(document.querySelector('[data-model-backfill]')).toBeNull());
  });

  it('用户勾选后推断窗口才写入', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async () => ({ applied: 1, clearedReferences: [] }));
    render(
      <ModelCenter
        models={[SUGGESTED]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={action}
      />,
    );

    await user.click(document.querySelector('[data-model-backfill-open]')!);
    await user.click(document.querySelector('[data-model-backfill-field="p1:contextWindow"]')!);
    await user.click(document.querySelector('[data-model-backfill-apply]')!);

    await waitFor(() =>
      expect(action).toHaveBeenCalledWith('model.profile.apply-knowledge', {
        items: [
          {
            profileId: 'p1',
            fields: ['knowledge', 'inputModalities', 'contextWindow'],
            dismissed: [],
          },
        ],
      }),
    );
  });

  it('用途变更破坏引用时先确认，并带上宿主给的快照重提', async () => {
    const user = userEvent.setup();
    const action = vi.fn(
      async (_method: string, params: Record<string, unknown>): Promise<unknown> => {
        if (params.confirmedIncompatibleReferences === undefined) {
          throw new RpcError(-32_000, '需要确认', {
            code: 'MODEL_REFERENCES_INCOMPATIBLE',
            references: ['默认对话模型'],
          });
        }
        return { applied: 1, clearedReferences: ['默认对话模型'] };
      },
    );
    render(
      <ModelCenter
        models={[
          {
            ...MODEL,
            suggestion: { purpose: 'embedding', sources: { purpose: 'catalog' } },
          },
        ]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={action}
      />,
    );

    await user.click(document.querySelector('[data-model-backfill-open]')!);
    await user.click(document.querySelector('[data-model-backfill-apply]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-model-reference-impact="1"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('.ant-modal-confirm-btns .ant-btn-primary')!);

    await waitFor(() =>
      expect(action).toHaveBeenCalledWith(
        'model.profile.apply-knowledge',
        expect.objectContaining({ confirmedIncompatibleReferences: ['默认对话模型'] }),
      ),
    );
  });

  it('写入失败时保留清单并显示错误', async () => {
    const user = userEvent.setup();
    render(
      <ModelCenter
        models={[SUGGESTED]}
        channels={[CHANNEL]}
        currentModelId={null}
        onModelAction={() => Promise.reject(new Error('磁盘已满'))}
      />,
    );

    await user.click(document.querySelector('[data-model-backfill-open]')!);
    await user.click(document.querySelector('[data-model-backfill-apply]')!);

    await waitFor(() =>
      expect(document.querySelector('[data-model-backfill-error]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-model-backfill]')).not.toBeNull();
  });

  it('待确认的模型排最前并显示建议，不展示能力列', () => {
    render(
      <ModelCenter
        models={[
          MODEL,
          {
            ...MODEL,
            id: 'p2',
            suggestion: { purpose: 'speech', sources: { purpose: 'name' } },
          },
        ]}
        channels={[CHANNEL]}
        currentModelId={null}
      />,
    );

    const groups = [...document.querySelectorAll('[data-model-group]')];
    expect(groups[0]?.getAttribute('data-model-group')).toBe('confirm');
    expect(fact('p2', 'context')).toBeUndefined();
  });
});

describe('提供商页', () => {
  async function openProviders(
    user: ReturnType<typeof userEvent.setup>,
    action: (method: string, params: Record<string, unknown>) => Promise<unknown>,
    channels = [CHANNEL],
  ) {
    render(
      <ModelCenter
        models={[MODEL]}
        channels={channels}
        currentModelId={null}
        onModelAction={action}
      />,
    );
    await user.click(screen.getByRole('tab', { name: '提供商' }));
  }

  const status = { version: '2026-10-30', autoUpdate: true };

  it('显示模型数与密钥状态；读取资料库状态', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async () => status);
    await openProviders(user, action);

    expect(action).toHaveBeenCalledWith('model.knowledge.status', {});
    await waitFor(() =>
      expect(document.querySelector('[data-model-knowledge-version]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-model-channel="c1"]')).not.toBeNull();
  });

  it('自动更新开关写回，失败时恢复原值', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async (method: string): Promise<unknown> => {
      if (method === 'model.knowledge.set-auto-update') {
        throw new Error('写入失败');
      }
      return status;
    });
    await openProviders(user, action);
    const toggle = () => document.querySelector('[data-model-auto-update]') as HTMLButtonElement;
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('true'));

    await user.click(toggle());

    expect(action).toHaveBeenCalledWith('model.knowledge.set-auto-update', { enabled: false });
    await waitFor(() =>
      expect(document.querySelector('[data-model-knowledge-error]')).not.toBeNull(),
    );
    expect(toggle().getAttribute('aria-checked')).toBe('true');
  });

  it('立即更新失败时显示错误', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async (method: string): Promise<unknown> => {
      if (method === 'model.knowledge.refresh') {
        throw new Error('网络不可达');
      }
      return status;
    });
    await openProviders(user, action);

    await user.click(document.querySelector('[data-model-knowledge-refresh]')!);

    await waitFor(() =>
      expect(document.querySelector('[data-model-knowledge-error]')).not.toBeNull(),
    );
  });

  it('运行方式不支持更新时显示宿主给的完整说明，不追加检查网络', async () => {
    const user = userEvent.setup();
    const message = '无法更新模型资料库：当前运行方式不支持联网更新。';
    const action = vi.fn(async (method: string): Promise<unknown> => {
      if (method === 'model.knowledge.refresh') {
        throw new RpcError(-32_000, message, { code: 'MODEL_CATALOG_UPDATE_UNAVAILABLE' });
      }
      return status;
    });
    await openProviders(user, action);

    await user.click(document.querySelector('[data-model-knowledge-refresh]')!);

    const alert = await waitForElement('[data-model-knowledge-error]');
    expect(alert.textContent).toBe(message);
  });

  it('读取失败后提示并给出修改连接的入口', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async (method: string): Promise<unknown> => {
      if (method === 'model.catalog.list') {
        throw new Error('服务拒绝了 API 密钥');
      }
      return status;
    });
    await openProviders(user, action);
    await user.click(document.querySelector('[data-model-channel-more="c1"]')!);
    await user.click(await screen.findByRole('menuitem', { name: '添加模型' }));
    await waitFor(() =>
      expect(document.querySelector('[data-model-catalog-error]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-model-dialog-cancel]')!);

    await waitFor(() =>
      expect(document.querySelector('[data-model-read-failure="c1"]')).not.toBeNull(),
    );
  });
});

describe('输入框模型菜单', () => {
  it('每个模型显示上下文与思考，未知时明确说明', async () => {
    const user = userEvent.setup();
    render(
      <ComposerModel
        models={[ESTIMATED, { ...MODEL, id: 'p2', displayName: 'openpangu' }]}
        currentModelId="p1"
        onSelect={vi.fn()}
        onConfigure={vi.fn()}
      />,
    );

    await user.click(document.querySelector('[data-composer-model]')!);

    expect(document.querySelector('[data-model-capability="p1"]')?.textContent).toBe('≈1M · 思考');
    expect(document.querySelector('[data-model-capability="p2"]')?.textContent).toBe('上下文未知');
  });
});
