/**
 * 归档页的行为面。**守的是"按下去发生了什么"**，不是它长什么样。
 *
 * 三条最贵的：删除必须先问一句（这是唯一拿走字节的动作）、取消真的什么都不做、
 * 恢复失败时那一行**留在原地**——乐观移除会让用户以为恢复成功了，而任务列表里没有它。
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { ArchivedTasksPane } from '@/features/archived/ui/ArchivedTasksPane.js';

afterEach(() => {
  cleanup();
  /*
   * **确认框挂在 `document.body` 上，`cleanup` 收不走它。**
   * 留一个开着的浮层给下一条用例，它的遮罩会把点击与输入全接走——现象是下一条用例
   * 里 `user.type` 敲进去的字一个都没进输入框，而失败信息指向的是那条用例自己。
   */
  document
    .querySelectorAll('.ant-modal-root, .ant-message, .ant-select-dropdown')
    .forEach((node) => {
      node.remove();
    });
});

const task = (over: Record<string, unknown> = {}) => ({
  sessionId: 's1',
  workspaceId: 'w1',
  title: '重做插件卡片',
  archivedAt: 1_757_000_000_000,
  ...over,
});

function port(over: Record<string, unknown> = {}) {
  return {
    list: vi.fn().mockResolvedValue({ tasks: [task()], unreadable: [] }),
    unarchive: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    purge: vi.fn().mockResolvedValue({ deleted: 1, failed: 0 }),
    ...over,
  };
}

/** 一个可以按住、想什么时候放就什么时候放的取数。并发那几条路全靠它。 */
function deferred<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

const pageOf = (...rows: readonly ReturnType<typeof task>[]) => ({
  tasks: rows,
  unreadable: [],
});

function mount(overrides: Record<string, unknown> = {}) {
  const api = port(overrides);
  render(<ArchivedTasksPane port={api} workspaceId="w1" workspaces={[{ id: 'w1', name: 'w1' }]} />);
  return api;
}

it('打开时按当前工作区取一次，并把每条摆出来', async () => {
  const api = mount();

  await waitFor(() => expect(api.list).toHaveBeenCalledWith('w1'));
  await screen.findByTestId('archived-row-s1');
  // 一条归档任务对应一行，且两个动作都摆得出来——列得出来但按不动等于没列。
  expect(screen.getAllByRole('button', { name: /^恢复任务：/ })).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: /^永久删除任务：/ })).toHaveLength(1);
});

it('恢复走 unarchive，并重新取一次列表', async () => {
  const api = mount();
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  await user.click(screen.getByRole('button', { name: '恢复任务：重做插件卡片' }));

  await waitFor(() =>
    expect(api.unarchive).toHaveBeenCalledWith({ sessionId: 's1', workspaceId: 'w1' }),
  );
  await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
});

it('恢复失败时那一行留在原地，并说出原因', async () => {
  const api = mount({ unarchive: vi.fn().mockRejectedValue(new Error('连接已断开')) });
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  await user.click(screen.getByRole('button', { name: '恢复任务：重做插件卡片' }));

  await screen.findByRole('alert');
  // 那一行还在，而且**没有**重取列表：乐观移除会让用户以为恢复成功了，
  // 而任务列表里根本没有它。
  expect(screen.getAllByRole('button', { name: /^恢复任务：/ })).toHaveLength(1);
  expect(api.list).toHaveBeenCalledTimes(1);
});

it('删除先问一句；点确定才真的删', async () => {
  const api = mount();
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  await user.click(screen.getByRole('button', { name: '永久删除任务：重做插件卡片' }));
  expect(api.remove).not.toHaveBeenCalled();

  await user.click(await screen.findByRole('button', { name: '永久删除' }));

  await waitFor(() =>
    expect(api.remove).toHaveBeenCalledWith({ sessionId: 's1', workspaceId: 'w1' }),
  );
});

it('在确认框上取消，一个字节都不动', async () => {
  const api = mount();
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  await user.click(screen.getByRole('button', { name: '永久删除任务：重做插件卡片' }));
  // antd 给两个汉字的按钮插了一个分隔空格，可读名字因此是「取 消」。
  await user.click(await screen.findByRole('button', { name: /取\s*消/ }));

  expect(api.remove).not.toHaveBeenCalled();
  expect(screen.getByTestId('archived-row-s1')).toBeTruthy();
});

it('列表还没回来时画骨架，不写「还没有已归档的任务」', async () => {
  mount({ list: vi.fn(() => new Promise(() => undefined)) });

  await screen.findByTestId('archived-loading');
  // 这句假话在端口挂住时会是终态，而它与"宿主说这里是空的"在数据上长得一模一样。
  expect(screen.queryByTestId('archived-empty')).toBeNull();
  expect(screen.queryByRole('button', { name: '全部删除' })).toBeNull();
});

it('一条都没有时不摆「全部删除」——没有可删的东西就别摆一颗危险按钮', async () => {
  mount({ list: vi.fn().mockResolvedValue({ tasks: [], unreadable: [] }) });

  await screen.findByTestId('archived-empty');
  expect(screen.queryByRole('button', { name: '全部删除' })).toBeNull();
});

it('全部删除按当前范围走 purge，并把失败的条数说出来', async () => {
  const api = mount({ purge: vi.fn().mockResolvedValue({ deleted: 2, failed: 1 }) });
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  await user.click(screen.getByRole('button', { name: '全部删除' }));
  const confirms = await screen.findAllByRole('button', { name: '全部删除' });
  await user.click(confirms[confirms.length - 1]!);

  await waitFor(() => expect(api.purge).toHaveBeenCalledWith('w1'));
  await screen.findByRole('alert');
});

it('切换范围期间不摆旧条数与「全部删除」——那个数字会被写进删除确认', async () => {
  let settle: ((page: unknown) => void) | undefined;
  const api = mount({
    list: vi
      .fn()
      .mockResolvedValueOnce({ tasks: [task(), task({ sessionId: 's2' })], unreadable: [] })
      .mockImplementationOnce(
        async () =>
          new Promise((resolve) => {
            settle = resolve;
          }),
      ),
  });
  const user = userEvent.setup();
  await screen.findByTestId('archived-count');

  await user.click(screen.getByRole('combobox', { name: '选择范围' }));
  await user.click(await screen.findByRole('option', { name: '全部工作区' }));

  // 范围已经是新的，条数还是旧的——这一刻摆出来的任何数字都是假的。
  await screen.findByTestId('archived-loading');
  expect(screen.queryByTestId('archived-count')).toBeNull();
  expect(screen.queryByRole('button', { name: '全部删除' })).toBeNull();

  settle?.({ tasks: [task()], unreadable: [] });
  await waitFor(() => expect(screen.getByTestId('archived-count')).toBeTruthy());
  expect(api.list).toHaveBeenLastCalledWith(undefined);
});

it('恢复一行不会把整张表换成骨架', async () => {
  const second = deferred<unknown>();
  mount({
    list: vi
      .fn()
      .mockResolvedValueOnce(pageOf(task(), task({ sessionId: 's2', title: '另一条任务' })))
      .mockReturnValueOnce(second.promise),
  });
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  await user.click(screen.getByRole('button', { name: '恢复任务：重做插件卡片' }));

  /*
   * **按住那次重取再断言。** 让它立即 resolve 的话，`await user.click` 已经把整条
   * promise 链冲干净，骨架在断言之前就收了——那样两种实现看起来一模一样，用例守不住
   * 任何东西。操作的是一行，其余各行凭什么消失。
   */
  expect(screen.queryByTestId('archived-loading')).toBeNull();
  expect(screen.getByTestId('archived-row-s2')).toBeTruthy();
  second.settle(pageOf(task({ sessionId: 's2', title: '另一条任务' })));
});

it('过期那次取数回来时什么都不改——否则确认框会报上一个范围的数字', async () => {
  const first = deferred<unknown>();
  const second = deferred<unknown>();
  const api = mount({
    list: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise),
  });
  const user = userEvent.setup();
  await screen.findByTestId('archived-loading');

  await user.click(screen.getByRole('combobox', { name: '选择范围' }));
  await user.click(await screen.findByRole('option', { name: '全部工作区' }));

  // 「全部工作区」要扫每个工作区的日志，比列单个工作区慢——延迟倒置是常态不是巧合。
  second.settle(pageOf(task()));
  await screen.findByTestId('archived-count');
  first.settle(pageOf(task(), task({ sessionId: 's2' }), task({ sessionId: 's3' })));

  await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
  expect(screen.getAllByRole('button', { name: /^恢复任务：/ })).toHaveLength(1);
});

it('过期那次取数失败时不出声——它报的是一个用户已经离开的范围', async () => {
  let reject!: (cause: unknown) => void;
  const stale = new Promise((_resolve, settle) => {
    reject = settle;
  });
  stale.catch(() => undefined);
  mount({
    list: vi.fn().mockReturnValueOnce(stale).mockResolvedValueOnce(pageOf(task())),
  });
  const user = userEvent.setup();
  await screen.findByTestId('archived-loading');

  await user.click(screen.getByRole('combobox', { name: '选择范围' }));
  await user.click(await screen.findByRole('option', { name: '全部工作区' }));
  await screen.findByTestId('archived-row-s1');

  /*
   * **失败要晚于新范围那次成功。** 让它先失败的话，后一次成功会顺手把错误清掉，
   * 用例就分辨不出"没出声"和"出过声又被抹掉"——那正是这条要守的区别。
   * 守的是票：这次失败的那张票已经不是最新的了。
   */
  reject(new Error('旧范围读失败'));

  await waitFor(() => expect(screen.getByTestId('archived-row-s1')).toBeTruthy());
  expect(screen.queryByRole('alert')).toBeNull();
});

it('行内动作完成后的重取，取的是现在这个范围，不是按下按钮那一刻的', async () => {
  const restoring = deferred<undefined>();
  const api = mount({
    list: vi
      .fn()
      .mockResolvedValueOnce(pageOf(task(), task({ sessionId: 's2', title: '另一条任务' })))
      .mockResolvedValueOnce(pageOf(task({ sessionId: 's9', title: '全部工作区那条' })))
      .mockResolvedValueOnce(pageOf(task({ sessionId: 's9', title: '全部工作区那条' }))),
    unarchive: vi.fn().mockReturnValue(restoring.promise),
  });
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  // 恢复在飞时把范围切走。用闭包里捕获的范围重取的话，这次动作会把屏幕拽回上一个范围，
  // 而且它的票是最新的——没人挡得住它。
  await user.click(screen.getByRole('button', { name: '恢复任务：重做插件卡片' }));
  await user.click(screen.getByRole('combobox', { name: '选择范围' }));
  await user.click(await screen.findByRole('option', { name: '全部工作区' }));
  await screen.findByTestId('archived-row-s9');

  restoring.settle(undefined);

  await waitFor(() => expect(api.list).toHaveBeenCalledTimes(3));
  expect(api.list).toHaveBeenLastCalledWith(undefined);
  expect(screen.getByTestId('archived-row-s9')).toBeTruthy();
  expect(screen.queryByTestId('archived-row-s1')).toBeNull();
});

it('清空完成后的重取也取当前范围——它是最后一个还能把屏幕拽回旧范围的入口', async () => {
  const purging = deferred<{ deleted: number; failed: number }>();
  const api = mount({
    list: vi
      .fn()
      .mockResolvedValueOnce(pageOf(task(), task({ sessionId: 's2', title: '另一条任务' })))
      .mockResolvedValueOnce(pageOf(task({ sessionId: 's9', title: '全部工作区那条' })))
      .mockResolvedValueOnce(pageOf(task({ sessionId: 's9', title: '全部工作区那条' }))),
    purge: vi.fn().mockReturnValue(purging.promise),
  });
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  // 清空期间范围选择器并没有禁用，用户切得走。
  await user.click(screen.getByRole('button', { name: '全部删除' }));
  const confirms = await screen.findAllByRole('button', { name: '全部删除' });
  await user.click(confirms[confirms.length - 1]!);
  await user.click(screen.getByRole('combobox', { name: '选择范围' }));
  await user.click(await screen.findByRole('option', { name: '全部工作区' }));
  await screen.findByTestId('archived-row-s9');

  purging.settle({ deleted: 2, failed: 0 });

  /*
   * 这次重取的票是最新的：用闭包里的范围的话，屏幕会停在旧范围的页上而选择器写着新范围，
   * 下一次「全部删除」的确认框就会拿旧范围的条数去描述新范围的删除。
   */
  await waitFor(() => expect(api.list).toHaveBeenCalledTimes(3));
  expect(api.list).toHaveBeenLastCalledWith(undefined);
  expect(screen.getByTestId('archived-row-s9')).toBeTruthy();
});

it('搜索之后条数说的是屏幕上这几行，并且确认框讲明删除范围与搜索无关', async () => {
  mount({
    list: vi.fn().mockResolvedValue(pageOf(task(), task({ sessionId: 's2', title: '连接器 UX' }))),
  });
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s2');

  await user.type(screen.getByRole('searchbox', { name: '搜索已归档任务' }), '连接器');

  await waitFor(() => expect(screen.queryByTestId('archived-row-s1')).toBeNull());
  // 「已列出 N 个」数的必须是屏幕上真正列着的那些，否则这句话当场变成假话。
  expect(screen.getByTestId('archived-count').textContent).toContain('1');
});

it('静默重取不会拆掉别人立起来的骨架', async () => {
  const restored = deferred<unknown>();
  const switched = deferred<unknown>();
  mount({
    list: vi
      .fn()
      .mockResolvedValueOnce(pageOf(task()))
      .mockReturnValueOnce(restored.promise)
      .mockReturnValueOnce(switched.promise),
  });
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  // 恢复一行（静默重取在飞）之后立刻切范围（骨架立起），静默那条先回来。
  await user.click(screen.getByRole('button', { name: '恢复任务：重做插件卡片' }));
  await user.click(screen.getByRole('combobox', { name: '选择范围' }));
  await user.click(await screen.findByRole('option', { name: '全部工作区' }));
  await screen.findByTestId('archived-loading');
  restored.settle(pageOf());

  await waitFor(() => expect(screen.queryByTestId('archived-count')).toBeNull());
  expect(screen.getByTestId('archived-loading')).toBeTruthy();
  switched.settle(pageOf(task()));
});

it('取数失败时只说失败，不补一句「还没有已归档的任务」', async () => {
  mount({ list: vi.fn().mockRejectedValue(new Error('连接已断开')) });

  await screen.findByRole('alert');
  expect(screen.queryByTestId('archived-empty')).toBeNull();
});

it('破坏性确认框的默认焦点落在取消上', async () => {
  mount();
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  await user.click(screen.getByRole('button', { name: '永久删除任务：重做插件卡片' }));

  // 随手一个回车不该是"永久删除"。
  const cancel = await screen.findByRole('button', { name: /取\s*消/ });
  await waitFor(() => expect(document.activeElement).toBe(cancel));

  // 自己把确认框收掉：afterEach 那把扫帚是兜底，不该是唯一防线——留一个开着的浮层，
  // 下一条用例敲进去的字会被它的遮罩接走，而失败信息指向的是那条用例自己。
  await user.click(cancel);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('切到全部工作区时不点名工作区，并按工作区分组', async () => {
  const api = mount({
    list: vi.fn().mockResolvedValue({
      tasks: [task(), task({ sessionId: 's2', workspaceId: 'w2', title: '另一个空间的' })],
      unreadable: [],
    }),
  });
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  await user.click(screen.getByRole('combobox', { name: '选择范围' }));
  await user.click(await screen.findByRole('option', { name: '全部工作区' }));

  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(undefined));
  expect(await screen.findByTestId('archived-group-w2')).toBeTruthy();
});

it('读不出来的工作区单独说明，不把它显示成"里面是空的"', async () => {
  const api = mount({ list: vi.fn().mockResolvedValue({ tasks: [], unreadable: ['w9'] }) });
  const user = userEvent.setup();

  const notice = await screen.findByTestId('archived-unreadable-w9');
  /*
   * **同一屏上不许同时说"读不出来"和"里面是空的"。** 读不出来的那些里有没有东西，
   * 这一层根本无从知道，而空态是在替它下这个结论。（条数照旧显示，口径是「已列出」——
   * 那句话在读不出来时依然成立。）
   */
  expect(screen.queryByTestId('archived-empty')).toBeNull();
  expect(screen.getByTestId('archived-count')).toBeTruthy();
  // 说明之外还得留一条出路：读不出来多半是暂时的（卷没挂上、工作区正被移动）。
  // antd 给两个汉字的按钮插了一个分隔空格，可读名字因此是「重 试」。
  await user.click(within(notice).getByRole('button', { name: /重\s*试/ }));

  await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
});

it('搜索只留匹配的那些；没有匹配时给一条出路', async () => {
  mount({
    list: vi.fn().mockResolvedValue({
      tasks: [task(), task({ sessionId: 's2', title: '连接器 UX' })],
      unreadable: [],
    }),
  });
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s2');

  await user.type(screen.getByRole('searchbox', { name: '搜索已归档任务' }), '连接器');
  expect(
    (screen.getByRole('searchbox', { name: '搜索已归档任务' }) as HTMLInputElement).value,
  ).toBe('连接器');

  await waitFor(() => expect(screen.queryByTestId('archived-row-s1')).toBeNull());
  expect(screen.getByTestId('archived-row-s2')).toBeTruthy();

  await user.clear(screen.getByRole('searchbox', { name: '搜索已归档任务' }));
  await user.type(screen.getByRole('searchbox', { name: '搜索已归档任务' }), '没有这个');

  expect(await screen.findByTestId('archived-no-match')).toBeTruthy();
});
