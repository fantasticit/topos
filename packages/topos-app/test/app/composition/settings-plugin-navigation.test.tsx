import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppSettings } from '@/app/composition/AppSettings.js';

afterEach(cleanup);
it('从设置导航进入插件管理，关闭设置覆盖层后打开管理路由', () => {
  const dispatch = vi.fn();
  const view = render(<AppSettings initialPane="user" dispatch={dispatch} />);
  fireEvent.click(view.container.querySelector('[data-settings-pane="plugins"]')!);
  expect(dispatch.mock.calls.map(([action]) => action)).toEqual([
    { type: 'close-settings' },
    { type: 'route', route: 'plugins' },
  ]);
});
