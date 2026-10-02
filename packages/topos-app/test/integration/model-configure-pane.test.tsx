/**
 * **「配置自定义模型」要落在模型那一页上。**
 *
 * 那颗按钮此前只 `dispatch({ type: 'open-settings' })`，不带 `pane`——设置浮层
 * 于是停在缺省那一页，用户还得自己再找一次「模型」。动作类型本来就收 `pane`
 * （`app-state.ts` 的 `open-settings`），同一屏的「思考强度」那条也一直传对着，
 * 漏的只是模型选择器这几处。
 *
 * 判据落在**打开之后当前页是哪一页**，不落在「dispatch 收到了什么参数」——
 * 后者绕不开实现，而这条路上真正会断的是中间那几层传参。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

async function find(selector: string): Promise<HTMLElement> {
  return await waitFor(() => {
    const found = document.querySelector<HTMLElement>(selector);
    expect(found, selector).not.toBeNull();
    return found as HTMLElement;
  });
}

it('从模型选择器里点「配置自定义模型」，设置停在模型那一页', async () => {
  const user = userEvent.setup();
  render(<App bridge={createFakeHost()} />);

  await user.click(await find('[data-composer-model]'));
  await user.click(await find('[data-model-configure]'));

  await find('[data-settings-pane="model"][data-active="true"]');
});
