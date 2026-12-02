import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';

afterEach(cleanup);

it('普通对话的标题栏只显示标题，不摆通用对话图标；有身份的对话由 leading 自己画', () => {
  const view = render(
    <AppWorkbar route="transcript" connected threadId="s1" threadTitle="示例标题" hideTaskTools />,
  );
  const thread = view.container.querySelector('[data-workbar-thread]')!;
  expect(thread.getAttribute('data-thread-title')).toBe('示例标题');
  expect(thread.querySelector('svg')).toBeNull();

  view.rerender(
    <AppWorkbar
      route="transcript"
      connected
      threadId="s1"
      threadTitle="示例标题"
      hideTaskTools
      leading={<span data-fixture-leading />}
    />,
  );
  expect(view.container.querySelector('[data-fixture-leading]')).not.toBeNull();
});
