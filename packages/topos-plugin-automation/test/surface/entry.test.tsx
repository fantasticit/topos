// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { SurfaceContext } from '@topos/ui/surface.js';

import { automationSurface } from '@/surface/entry.js';

afterEach(cleanup);

it('对话创建从真实页面接线带着五项必填信息回到输入工作台', async () => {
  const user = userEvent.setup();
  const onCompose = vi.fn();
  const context: SurfaceContext = {
    bridge: undefined,
    workspaceId: 'workspace-one',
    workspaces: [],
    models: [],
    assets: [],
    summons: [],
    connectors: undefined,
    capabilities: [],
    onWorkspace: vi.fn(),
    onCompose,
    onConfigureModel: vi.fn(),
    onManageSkills: vi.fn(),
  };
  const Component = automationSurface.Component;
  const view = render(<Component active context={context} />);

  await user.click(view.container.querySelector('[data-automation-chat-create]')!);

  expect(onCompose).toHaveBeenCalledOnce();
  expect(onCompose).toHaveBeenCalledWith(expect.stringMatching(/任务名称/));
  expect(onCompose).toHaveBeenCalledWith(expect.stringMatching(/任务内容/));
  expect(onCompose).toHaveBeenCalledWith(expect.stringMatching(/运行周期/));
  expect(onCompose).toHaveBeenCalledWith(expect.stringMatching(/工作区/));
  expect(onCompose).toHaveBeenCalledWith(expect.stringMatching(/权限/));
});
