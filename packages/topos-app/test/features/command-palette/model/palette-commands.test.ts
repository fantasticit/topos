import { describe, expect, it } from 'vitest';

import {
  paletteCommands,
  type CommandContext,
} from '@/features/command-palette/model/palette-commands.js';
import { PRIMARY_NAV, routeForNav } from '@/app/routing/nav.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/index.js';

const base: CommandContext = {
  shortcuts: DEFAULT_APP_SHORTCUTS,
  busy: false,
  scheme: 'light',
};

function byId(id: string, context: CommandContext = base) {
  return paletteCommands(context).find((item) => item.id === id);
}

describe('命令表', () => {
  it('每条命令带上当前绑定，改过键就跟着变', () => {
    expect(byId('command:new-task')?.binding).toBe(DEFAULT_APP_SHORTCUTS.newTask);
    expect(
      byId('command:new-task', {
        ...base,
        shortcuts: { ...DEFAULT_APP_SHORTCUTS, newTask: 'modifier|shift|KeyN' },
      })?.binding,
    ).toBe('modifier|shift|KeyN');
  });

  it('绑定被清成不启用时不显示键位，但命令本身还在', () => {
    const item = byId('command:new-task', {
      ...base,
      shortcuts: { ...DEFAULT_APP_SHORTCUTS, newTask: 'none' },
    });
    expect(item?.action).toEqual({ type: 'new-task' });
    expect(item?.binding).toBeUndefined();
  });

  it('没有任务在执行时「停止生成」禁用并说明原因', () => {
    expect(byId('command:stop-generation')?.disabledReason).not.toBeUndefined();
    expect(
      byId('command:stop-generation', { ...base, busy: true })?.disabledReason,
    ).toBeUndefined();
  });

  it('没有当前任务时归档禁用；有当前任务时归档指向那一条，且是破坏性动作', () => {
    expect(byId('command:archive')?.disabledReason).not.toBeUndefined();
    const withSession = byId('command:archive', { ...base, currentSessionId: 's-1' });
    expect(withSession?.action).toEqual({ type: 'archive-session', sessionId: 's-1' });
    expect(withSession?.danger).toBe(true);
  });

  it('主导航的五个去处都有一条前往命令，顺序跟着侧边栏那张表走', () => {
    /*
     * **顺序不再各写一遍。** `palette-commands.ts` 自称"顺序与侧边栏一致"，而侧边栏那
     * 张表（`PRIMARY_NAV`）改过之后，这里不会有任何东西报错——那句话就只是句话。
     * 「工作区」不在一级导航里（它没有自己的一格），排在最前。
     */
    expect(
      paletteCommands(base)
        .filter((item) => item.action.type === 'route')
        .map((item) => (item.action.type === 'route' ? item.action.route : '')),
    ).toEqual(['workspaces', ...PRIMARY_NAV.map(routeForNav)]);
  });

  it('「前往」组里平台的「插件」按 order 插在插件一级入口之间，与侧栏同序', () => {
    const routes = paletteCommands({
      ...base,
      pluginsOrder: 50,
      primaryRoutes: [
        { id: 'first-nav', title: '文件', order: 0 },
        { id: 'second-nav', title: '插件页二', order: 100 },
        { id: 'third-nav', title: '插件页三', order: 200 },
        { id: 'fourth-nav', title: '插件页四', order: 300 },
      ],
    })
      .filter((item) => item.action.type === 'route')
      .map((item) => (item.action.type === 'route' ? item.action.route : ''));
    expect(routes).toEqual([
      'workspaces',
      'first-nav',
      'plugins',
      'second-nav',
      'third-nav',
      'fourth-nav',
    ]);
  });

  it('命令一律属于命令那一类，不混进别的分组', () => {
    expect(paletteCommands(base).every((item) => item.kind === 'command')).toBe(true);
  });
});
