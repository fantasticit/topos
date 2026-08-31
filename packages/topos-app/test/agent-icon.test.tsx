import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

import { AgentIcon } from '@/AgentIcon.js';
import { toolIdentityOf } from '@/agent-identity.js';
import { appPresentations, appUiActivationWarnings, appUiModuleHost } from '@/ui-extensions.js';

const owner = '@topos/plugin-probe';
const icon = `${owner}:calendar-clock`;
const tool = { label: '探针回显', tone: 'cyan', icon, output: 'plain' as const };

afterEach(() => {
  cleanup();
  appPresentations.disposeOwner(owner);
  appUiActivationWarnings.delete(owner);
});

describe('插件图标的通用渲染接线', () => {
  it('未知兼容图标只降级图标，保留合法色调并报告所属插件', () => {
    appPresentations.register(owner, {
      tools: { probe_zzz: { ...tool, icon: 'calendar-clock' } },
    });
    expect(toolIdentityOf('probe_zzz').tone).toBe('cyan');
    expect(appUiActivationWarnings.has(owner)).toBe(true);
    expect(toolIdentityOf('probe_zzz').icon).not.toBe('calendar-clock');
  });

  it('插件自带图标经过注册与工具身份解析进入 SVG，撤销后旧节点也回退', () => {
    const off = appPresentations.register(owner, {
      icons: { [icon]: { paths: ['M 2 2 L 22 22', 'M 22 2 L 2 22'] } },
      tools: { probe_zzz: tool },
    });
    const identity = toolIdentityOf('probe_zzz');
    expect(identity.tone).toBe('cyan');
    expect(identity.icon).toBe(icon);
    const view = render(<AgentIcon icon={identity.icon} />);
    expect(view.container.querySelector('[data-agent-icon]')?.getAttribute('data-agent-icon')).toBe(
      icon,
    );
    expect(view.container.querySelectorAll('svg path')).toHaveLength(2);
    expect(view.container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    act(off);
    expect(
      view.container.querySelector('[data-agent-icon]')?.getAttribute('data-agent-icon'),
    ).not.toBe(icon);
    expect(appPresentations.icon(icon)).toBeUndefined();
    expect(toolIdentityOf('probe_zzz').icon).not.toBe(icon);
  });

  it('真正的模块安装注册图标，卸载及重装更新已挂载节点，旧句柄不伤新实例', async () => {
    const module = {
      owner,
      activateUi: () => undefined,
      presentation: { icons: { [icon]: { paths: ['M 0 0 L 2 2'] } }, tools: { probe_zzz: tool } },
    };
    const handle = appUiModuleHost.install(module);
    await handle.ready;
    const view = render(<AgentIcon icon={toolIdentityOf('probe_zzz').icon} />);
    expect(view.container.querySelector('[data-agent-icon]')?.getAttribute('data-agent-icon')).toBe(
      icon,
    );
    await act(async () => {
      await handle.dispose();
    });
    expect(
      view.container.querySelector('[data-agent-icon]')?.getAttribute('data-agent-icon'),
    ).not.toBe(icon);
    let replacement: ReturnType<typeof appUiModuleHost.install> | undefined;
    await act(async () => {
      replacement = appUiModuleHost.install(module);
      await replacement.ready;
      await handle.dispose();
    });
    expect(view.container.querySelector('[data-agent-icon]')?.getAttribute('data-agent-icon')).toBe(
      icon,
    );
    await act(async () => {
      await replacement?.dispose();
    });
  });
});
