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
    expect(intro?.querySelector('h1[data-launchpad-greeting]')).not.toBeNull();
    expect(intro?.querySelector('[data-launchpad-description]')).not.toBeNull();
  });
});
