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
  mount();
  const user = userEvent.setup();
  await screen.findByTestId('archived-row-s1');

  await user.click(screen.getByRole('button', { name: '恢复任务：重做插件卡片' }));

  // 操作的是一行，其余各行凭什么消失——那一行自己的忙碌状态也会跟着列表一起没掉。
  expect(screen.queryByTestId('archived-loading')).toBeNull();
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
