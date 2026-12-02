import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppSettings } from '@/app/composition/AppSettings.js';

afterEach(cleanup);
it('从设置导航打开插件设置目录，保留当前设置工作面', () => {
  const dispatch = vi.fn();
  const view = render(<AppSettings initialPane="user" dispatch={dispatch} />);
  fireEvent.click(view.container.querySelector('[data-settings-pane="plugins"]')!);
  expect(dispatch.mock.calls.map(([action]) => action)).toEqual([
    { type: 'open-settings', pane: 'plugins' },
  ]);
});
