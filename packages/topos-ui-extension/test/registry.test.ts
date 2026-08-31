import { describe, expect, it, vi } from 'vitest';

import { createUiExtensionRegistry, UI_SLOT_NAMES } from '@/index.js';

const mount = () => undefined;

describe('界面扩展注册表', () => {
  it('围栏语言拒绝空白或大小写歧义，避免永远无法匹配的注册', () => {
    const registry = createUiExtensionRegistry();
    for (const key of ['', 'fixture ui', 'Fixture-UI']) {
      expect(() =>
        registry.register('alpha', 'markdown.fence', {
          id: 'alpha:fence',
          key,
          mount,
        }),
      ).toThrow(/language/);
    }
    expect(registry.list('markdown.fence')).toEqual([]);
  });
  it('围栏语言只由一个 owner 持有，撤销后允许其他插件接管', () => {
    const registry = createUiExtensionRegistry();
    registry.register('alpha', 'markdown.fence', { id: 'alpha:fence', key: 'fixture-ui', mount });
    expect(registry.keyed('markdown.fence', 'fixture-ui')?.owner).toBe('alpha');
    expect(() =>
      registry.register('beta', 'markdown.fence', {
        id: 'beta:fence',
        key: 'fixture-ui',
        mount,
      }),
    ).toThrow(/fixture-ui/);
    registry.disposeOwner('alpha');
    registry.register('beta', 'markdown.fence', { id: 'beta:fence', key: 'fixture-ui', mount });
    expect(registry.keyed('markdown.fence', 'fixture-ui')?.owner).toBe('beta');
  });
  it('来自JavaScript的未知座位在注册边界拒绝，不进入不可清理的隐藏集合', () => {
    const registry = createUiExtensionRegistry();
    expect(() =>
      registry.register('alpha', 'unknown' as 'transcript.aside', {
        id: 'alpha:unknown',
        mount,
      }),
    ).toThrow(/slot/);
  });
  it('公开的座位与应用契约保持同一全集', () => {
    expect(UI_SLOT_NAMES).toEqual([
      'markdown.fence',
      'transcript.row',
      'transcript.tool',
      'transcript.turnTail',
      'transcript.aside',
      'panes.tab',
      'panes.action',
      'panes.route',
      'nav.item',
      'composer.plus',
      'composer.action',
      'mention.source',
      'settings.section',
    ]);
  });

  it('列表座位按 order、owner、id 稳定排序', () => {
    const registry = createUiExtensionRegistry();
    registry.register('zeta', 'nav.item', {
      id: 'zeta:later',
      label: 'Z',
      order: 20,
      route: 'plugin:zeta:main',
      mount,
    });
    registry.register('alpha', 'nav.item', {
      id: 'alpha:second',
      label: 'A2',
      order: 10,
      route: 'plugin:alpha:second',
      mount,
    });
    registry.register('alpha', 'nav.item', {
      id: 'alpha:first',
      label: 'A1',
      order: 10,
      route: 'plugin:alpha:first',
      mount,
    });

    expect(registry.list('nav.item').map((one) => one.id)).toEqual([
      'alpha:first',
      'alpha:second',
      'zeta:later',
    ]);
  });

  it('keyed 座位拒绝抢占已有 key，不能由后装者静默覆盖', () => {
    const registry = createUiExtensionRegistry();
    registry.register('alpha', 'transcript.tool', {
      id: 'alpha:tool',
      key: 'alpha_tool',
      mount,
    });

    expect(() =>
      registry.register('beta', 'transcript.tool', {
        id: 'beta:tool',
        key: 'alpha_tool',
        mount,
      }),
    ).toThrow(/alpha_tool/);
    expect(registry.keyed('transcript.tool', 'alpha_tool')?.owner).toBe('alpha');
  });

  it('校验 owner、贡献 id 与插件路由的归属关系', () => {
    const registry = createUiExtensionRegistry();
    expect(() =>
      registry.register('../escape', 'nav.item', {
        id: '../escape:main',
        label: '坏入口',
        route: 'plugin:../escape:main',
        mount,
      }),
    ).toThrow(/owner/);
    expect(() =>
      registry.register('alpha', 'nav.item', {
        id: 'beta:main',
        label: '错归属',
        route: 'plugin:alpha:main',
        mount,
      }),
    ).toThrow(/id/);
    expect(() =>
      registry.register('alpha', 'nav.item', {
        id: 'alpha:main',
        label: '错路由',
        route: 'plugin:beta:main',
        mount,
      }),
    ).toThrow(/route/);
  });

  it('按 scope 过滤，session 座位不会在没有会话时泄露', () => {
    const registry = createUiExtensionRegistry();
    registry.register('alpha', 'transcript.turnTail', {
      id: 'alpha:tail',
      order: 1,
      scope: 'session',
      mount,
    });
    registry.register('beta', 'transcript.turnTail', {
      id: 'beta:tail',
      order: 2,
      scope: 'session-maybe',
      mount,
    });

    expect(registry.list('transcript.turnTail', 'root')).toEqual([]);
    expect(registry.list('transcript.turnTail', 'session-maybe').map((one) => one.owner)).toEqual([
      'beta',
    ]);
    expect(registry.list('transcript.turnTail', 'session').map((one) => one.owner)).toEqual([
      'alpha',
      'beta',
    ]);
  });

  it('一次 activate 要么整体生效，要么一项都不留下', async () => {
    const registry = createUiExtensionRegistry();
    await expect(
      registry.activate('alpha', (registrar) => {
        registrar.register('nav.item', {
          id: 'alpha:main',
          label: '入口',
          route: 'plugin:alpha:main',
          mount,
        });
        registrar.register('panes.route', {
          id: 'wrong:main',
          key: 'plugin:alpha:main',
          title: '页面',
          mount,
        });
      }),
    ).rejects.toThrow(/id/);
    expect(registry.list('nav.item')).toEqual([]);
  });

  it('订阅者只看到原子提交后的完整快照，disposeOwner 一次撤干净', async () => {
    const registry = createUiExtensionRegistry();
    const seen = vi.fn();
    registry.subscribe(seen);
    registry.register('alpha', 'composer.action', {
      id: 'alpha:action',
      label: '动作',
      mount,
    });
    await registry.activate('alpha', (registrar) => {
      registrar.register('nav.item', {
        id: 'alpha:main',
        label: '入口',
        route: 'plugin:alpha:main',
        mount,
      });
      registrar.register('panes.route', {
        id: 'alpha:main-route',
        key: 'plugin:alpha:main',
        title: '页面',
        mount,
      });
    });

    expect(seen).toHaveBeenCalledTimes(2);
    expect(registry.list('nav.item')).toHaveLength(1);
    expect(registry.list('panes.route')).toHaveLength(1);

    registry.disposeOwner('alpha');
    expect(registry.list('nav.item')).toEqual([]);
    expect(registry.list('panes.route')).toEqual([]);
    expect(registry.list('composer.action')).toEqual([]);
    expect(seen).toHaveBeenCalledTimes(4);
  });
});
