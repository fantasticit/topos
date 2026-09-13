import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

afterEach(cleanup);

describe('新建任务工作台', () => {
  it('把任务说明、错误位置与输入区组织在同一条阅读轴上', () => {
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        workspaces={[{ id: 'w1', name: 'Topos 研发' }]}
      />,
    );

    const axis = document.querySelector('[data-launchpad-axis]');
    const intro = document.querySelector('[data-view="launchpad"]');
    const composer = document.querySelector('[data-composer-dock="center"]');

    expect(axis).not.toBeNull();
    expect(intro?.parentElement).toBe(axis);
    expect(composer?.parentElement).toBe(axis);
    expect(intro?.nextElementSibling).toBe(composer);
  });

  it('任务说明以主标题与补充说明两层呈现，不重复页面入口', () => {
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        workspaces={[{ id: 'w1', name: 'Topos 研发' }]}
      />,
    );

    const intro = document.querySelector('[data-view="launchpad"]');
    expect(intro?.querySelector('[data-launchpad-eyebrow]')).toBeNull();
    expect(document.querySelector('[data-workbar-route="launchpad"]')).toBeNull();
    expect(intro?.querySelector('h1[data-launchpad-greeting]')).not.toBeNull();
    expect(intro?.querySelector('[data-launchpad-description]')).not.toBeNull();
  });

  it('侧栏热区与液态玻璃交互态遵循桌面工作台基线', () => {
    render(
      <App
        initial={{ ...initialState(), workspaceId: 'w1', route: 'launchpad' }}
        workspaces={[{ id: 'w1', name: 'Topos 研发' }]}
      />,
    );
    const source = (file: string): string =>
      readFileSync(
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/', file),
        'utf8',
      ).replace(/\/\*[\s\S]*?\*\//gu, '');
    const sidebar = source('shared/ui/sidebar.module.css');
    const nav = source('app/shell/nav-item.module.css');
    const tokens = source('shared/theme/tokens.css');
    const layout = source('shared/ui/layout.module.css');
    const composer = source('features/conversation/ui/composer/app-composer.module.css');

    expect(sidebar).toMatch(/\.workspaceRow\s*\{[^}]*height:\s*32px/su);
    expect(sidebar).toMatch(/\.hoverRow\s*\{[^}]*height:\s*32px/su);
    expect(sidebar).toMatch(/\.row\s*\{[^}]*height:\s*32px/su);
    expect(sidebar).toMatch(/\.hoverRow\s*\{[^}]*min-height:\s*32px/su);
    expect(sidebar).toMatch(/\.rowAction\s*\{[^}]*width:\s*32px[^}]*height:\s*32px/su);
    expect(nav).toMatch(
      /liquid-glass[^}]*\.item[^}]*:hover\s*\{[^}]*background:\s*var\(--hover-bg\)/su,
    );
    expect(nav).toMatch(/liquid-glass[^}]*\.item[^}]*:active\s*\{[^}]*background:\s*hsl\(/su);
    expect(tokens).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*:root\s*\{[^}]*--motion:\s*0\.01ms/su,
    );
    expect(nav).toContain('var(--motion)');
    expect(sidebar).toContain('var(--motion)');
    expect(composer).toContain('var(--motion)');
    expect(layout).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*\.responsiveSider\s*\{[^}]*transition:\s*none\s*!important/su,
    );
    expect(layout).toMatch(/\.bodyCentered\s*\{[^}]*justify-content:\s*center/su);
    expect(nav).toMatch(/\.item\s*\{[^}]*min-height:\s*36px/su);
    expect(sidebar).toMatch(/\.nav\s*\{[^}]*gap:\s*0/su);
    const newTask = document.querySelector('[data-nav="new"]');
    const plugin = document.querySelector('[data-nav="catalog"]');
    expect(newTask?.className).toBe(plugin?.className);
    expect(newTask?.getAttribute('data-active')).toBe('true');
    expect(sidebar).not.toContain('.composeBtn');
  });
});
