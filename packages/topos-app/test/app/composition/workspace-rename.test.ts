import { expect, it, vi } from 'vitest';
import { renameWorkspace } from '@/app/composition/host-commands.js';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

it('重命名立即更新共享工作区数据，宿主拒绝后恢复且保留无关变动', async () => {
  const one = { id: 'first', name: '原名称' };
  const two = { id: 'second', name: '其他工作区' };
  let live = {
    ...emptyLive(),
    workspaces: [one, two] as ReturnType<typeof emptyLive>['workspaces'],
  };
  let rejectWrite: (error: Error) => void = () => {};
  const call = vi.fn(
    () =>
      new Promise<unknown>((_resolve, reject) => {
        rejectWrite = reject;
      }),
  );
  const result = renameWorkspace({ call } as unknown as HostBridge, one, '新名称', (action) => {
    live = reduceLive(live, action);
  });
  expect(live.workspaces.map((item) => item.name)).toEqual(['新名称', two.name]);
  live = reduceLive(live, {
    type: 'workspace-name',
    id: two.id,
    expected: two.name,
    name: '另一次更新',
  });
  rejectWrite(new Error('写入失败'));
  await expect(result).rejects.toThrow();
  expect(live.workspaces.map((item) => item.name)).toEqual([one.name, '另一次更新']);
});
