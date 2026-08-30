import { act, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createUiExtensionRegistry,
  type UiDisposer,
  type UiMountHandle,
  type UiServices,
} from '@topos/ui-extension';

import { activateUi, AUTOMATION_UI_OWNER, AUTOMATION_UI_ROUTE } from '@/ui/index.js';
import { AUTOMATION_LIST, AUTOMATION_SAVE } from '@/ui/automation-commands.js';

let dispose: UiDisposer | UiMountHandle | undefined;
afterEach(async () => {
  await act(async () => {
    if (typeof dispose === 'function') {
      dispose();
    } else {
      dispose?.dispose();
    }
  });
  document.body.innerHTML = '';
});

function pick(selector: string): HTMLElement {
  const node = document.querySelector<HTMLElement>(selector);
  if (node === null) {
    throw new Error(`找不到交互节点：${selector}`);
  }
  return node;
}

describe('插件路由的目录接线', () => {
  it('从只读目录选择工作区、模型和技能，保存仍由插件控制面完成', async () => {
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === AUTOMATION_LIST) {
        return { tasks: [], scheduler: { state: 'running' } };
      }
      return { task: params?.task };
    });
    const query = vi.fn(async (group: string) =>
      group === 'skills' ? [{ owner: '@topos/plugin-skill', items: [{ name: 'research' }] }] : [],
    );
    const navigation = { compose: vi.fn(), openSettings: vi.fn(), openRoute: vi.fn() };
    const services: UiServices = {
      control: { call },
      catalog: {
        workspaces: async () => [{ id: 'w2', name: '工程' }],
        models: async () => [{ id: 'p2', displayName: '模型' }],
        query,
        capabilities: async () => [{ id: 'automation', enabled: true }],
      },
      navigation,
    };
    const registry = createUiExtensionRegistry();
    await registry.activate(AUTOMATION_UI_OWNER, activateUi);
    const route = registry.keyed('panes.route', AUTOMATION_UI_ROUTE);
    if (route === undefined) {
      throw new Error('插件没有贡献路由');
    }
    const container = document.createElement('div');
    document.body.append(container);
    await act(async () => {
      dispose =
        route.mount(container, undefined, { owner: AUTOMATION_UI_OWNER, services }) ?? undefined;
    });
    await waitFor(() => expect(call).toHaveBeenCalledWith(AUTOMATION_LIST, {}));
    const user = userEvent.setup();
    await user.click(pick('[data-automation-new]'));
    fireEvent.change(pick('[data-automation-name]'), { target: { value: '检查' } });
    fireEvent.change(pick('[data-automation-prompt]'), { target: { value: '汇总。' } });
    await user.click(pick('[data-automation-workspace] [role="combobox"]'));
    await user.click(pick('.ant-select-item-option'));
    await user.click(pick('[data-composer-model]'));
    await user.click(pick('[data-model-option="p2"]'));
    await user.click(pick('[data-automation-skills]'));
    await user.click(pick('[data-asset-id="research"]'));
    await user.click(pick('[data-automation-save]'));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(AUTOMATION_SAVE, {
        task: expect.objectContaining({
          workspaceId: 'w2',
          modelProfileId: 'p2',
          prompt: '汇总。 @skill{research}',
        }),
      }),
    );
    expect(query).toHaveBeenCalledWith('skills', { workspaceId: 'w2' });
    await user.click(pick('[data-composer-model]'));
    await user.click(pick('[data-model-configure]'));
    expect(navigation.openSettings).toHaveBeenCalledTimes(1);
    await user.click(pick('[data-automation-skills]'));
    await user.click(pick('[data-skill-manage]'));
    expect(navigation.openRoute).toHaveBeenCalledWith('connectors');
  });
});
