import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { AppComposer } from '@/AppComposer.js';
import { ConnectorsPane } from '@/AppPanes.js';
import { appUiExtensions, appUiModuleHost } from '@/ui-extensions.js';

afterEach(async () => {
  cleanup();
  await appUiModuleHost.setEnabled('@topos/plugin-subagent', true);
  await appUiModuleHost.setEnabled('@topos/plugin-team', true);
});

function composer() {
  return render(
    <AppComposer
      workspaceId="ws"
      sandboxMode="workspace-write"
      placement="transcript"
      pendingReference={undefined}
      workspaces={[]}
      dispatch={() => undefined}
      onSend={() => undefined}
      onStop={() => undefined}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
    />,
  );
}

it('页脚仍恰好包含工作区与权限，插件选择不占用这两格', () => {
  const view = composer();
  const footer = view.container.querySelector('[data-composer-footer]');
  expect(footer?.children.length).toBe(2);
  expect(footer?.querySelector('[data-workspace-pick]')).not.toBeNull();
  expect(footer?.querySelector('[data-permission-pick]')).not.toBeNull();
});

it('加号菜单完整消费注册表，不保留团队或专家专属入口表', async () => {
  const view = composer();
  await userEvent.click(view.getByLabelText('添加'));
  expect(view.container.querySelector('[data-plus-menu]')).not.toBeNull();
  expect(
    [...view.container.querySelectorAll('[data-plus-item]')].map((node) =>
      node.getAttribute('data-plus-item'),
    ),
  ).toEqual(
    appUiExtensions
      .list('composer.plus', 'session-maybe')
      .filter((entry) => entry.placement !== 'commands')
      .map((entry) => entry.id),
  );
});

it('关闭专家插件后对应目录退出', async () => {
  await appUiModuleHost.setEnabled('@topos/plugin-subagent', false);
  const view = render(<ConnectorsPane />);
  expect(view.container.querySelector('[data-tab="@topos/plugin-subagent:catalog"]')).toBeNull();
});

it('停用专家与团队不影响技能和系统插件入口', async () => {
  await appUiModuleHost.setEnabled('@topos/plugin-subagent', false);
  await appUiModuleHost.setEnabled('@topos/plugin-team', false);
  const view = render(<ConnectorsPane />);
  expect(view.container.querySelector('[data-tab="@topos/plugin-skill:skills"]')).not.toBeNull();
  expect(view.container.querySelector('[data-tab="plugins"]')).not.toBeNull();
});
