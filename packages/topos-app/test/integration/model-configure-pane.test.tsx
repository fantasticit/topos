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
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

/**
 * **轮询的截止时间要自己给。**
 *
 * `waitFor` 的缺省截止是 1 秒，而这一条要先把整个 `App` 渲染出来再去找输入坞里的
 * 那颗按钮——满负载下（本仓全量是四个 worker 并行）一秒不够，实测红过一次。
 * 这不是「睡够 N 毫秒再断言」：它仍然是一有就走，只是把截止线放到了负载下也够用的
 * 位置。红了就是真的有问题，才是门禁该有的样子。
 */
const DEADLINE = 8_000;

async function find(selector: string): Promise<HTMLElement> {
  return await waitFor(
    () => {
      const found = document.querySelector<HTMLElement>(selector);
      expect(found, selector).not.toBeNull();
      return found as HTMLElement;
    },
    { timeout: DEADLINE },
  );
}

it('从模型选择器里点「配置自定义模型」，设置停在模型那一页', async () => {
  const user = userEvent.setup();
  render(<App bridge={createFakeHost()} />);

  await user.click(await find('[data-composer-model]'));
  await user.click(await find('[data-model-configure]'));

  await find('[data-settings-pane="model"][data-active="true"]');
});

/*
 * **插件面里那个模型选择器走的是另一条路，这里用源码扫描守。**
 *
 * `@topos/plugin-automation` 的定时任务编辑器把同一颗「配置自定义模型」接在
 * `onConfigureModel` 这个面板端口上（`AutomationCompose.tsx`），而端口的实现在
 * `WorkspaceRoutes`。要用真交互覆盖它得把整个定时任务编辑器开出来，代价远大于
 * 它能挡住的那一类错。
 *
 * 所以这一条退而扫源码：**凡是把设置浮层交给模型配置的入口，都必须带上落哪一页**。
 * 这不如上面那条硬，但它确实杀得死「又忘了传 pane」这个变异——上面那条杀不死它，
 * 这是变异检验当场量出来的，不是推断。
 */
it('插件面那条端口也得带上落哪一页', async () => {
  /* jsdom 档下 `import.meta.url` 不是 file 协议，所以从包根走相对路径。 */
  const source = await readFile(
    resolve(process.cwd(), 'src/app/composition/WorkspaceRoutes.tsx'),
    'utf8',
  );
  const wiring = source
    .split('\n')
    .filter((line) => line.includes('onConfigureModel'))
    .filter((line) => !line.trimStart().startsWith('*'));

  expect(wiring).not.toHaveLength(0);
  for (const line of wiring) {
    expect(line, line.trim()).toContain("pane: 'model'");
  }
});
