import { act } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
  createUiExtensionRegistry,
  type UiServices,
  type UiMountHandle,
} from '@topos/ui-extension';
import { createSummonUi } from '@/ui/summon-ui.js';

const owner = '@fixture/execution';
async function commands(cards: unknown[], kind: 'expert' | 'team' = 'expert', query = '') {
  const registry = createUiExtensionRegistry();
  const ui = createSummonUi(owner, kind);
  const off = await registry.activate(owner, (registrar) => ui.register(registrar));
  const call = vi.fn(async () => ({
    experts: kind === 'expert' ? cards : [],
    teams: kind === 'team' ? cards : [],
  }));
  const services: UiServices = { control: { call } };
  const list = await registry.list('composer.plus')[0]!.commands!(
    { query, workspaceId: 'w' },
    { owner, services },
  );
  return { list, off, services };
}
it('专家命令保留展示名职业和展示摘要，职业也能检索', async () => {
  const { list, off } = await commands(
    [
      {
        id: 'engineer',
        displayName: '寇豆码',
        profession: '开发工程师',
        description: 'raw',
        displayDescription: '展示摘要',
      },
    ],
    'expert',
    '开发工程师',
  );
  expect(list.map(({ id, label, description }) => ({ id, label, description }))).toEqual([
    { id: 'engineer', label: '寇豆码 · 开发工程师', description: '展示摘要' },
  ]);
  off();
});
it('无展示字段时保留源id和模型摘要', async () => {
  const { list, off } = await commands([{ id: 'plain', description: 'raw' }]);
  expect(list.map(({ id, label, description }) => ({ id, label, description }))).toEqual([
    { id: 'plain', label: 'plain', description: 'raw' },
  ]);
  off();
});
it('团队按目录顺序去重，workspace同id覆盖包但不丢条目', async () => {
  const { list, off } = await commands(
    [
      { id: 'same', source: 'package', description: 'package' },
      { id: 'other', source: 'package' },
      { id: 'same', source: 'team-md', description: 'workspace' },
      { id: 'other', source: 'package' },
    ],
    'team',
  );
  expect(list.map(({ id, description }) => ({ id, description }))).toEqual([
    { id: 'same', description: 'workspace' },
    { id: 'other', description: undefined },
  ]);
  off();
});
it('头像命令把包引用与owner交给通用端口，卸载释放图片', async () => {
  const { list, off } = await commands([
    { id: 'engineer', lead: 'person', avatar: 'avatars/me.png' },
  ]);
  const node = document.createElement('div');
  const dispose = vi.fn();
  const mount = vi.fn((container: HTMLElement) => {
    const image = document.createElement('img');
    image.src = 'data:image/png;base64,YQ==';
    container.append(image);
    return { update: vi.fn(), dispose };
  });
  let handle: UiMountHandle | undefined;
  await act(async () => {
    handle = list[0]!.mountIcon!(
      node,
      {},
      { owner, services: { avatar: { mount } } },
    ) as UiMountHandle;
  });
  expect(mount.mock.calls[0]?.[0].querySelector('img')).not.toBeNull();
  expect(mount).toHaveBeenCalledWith(
    expect.any(HTMLElement),
    expect.objectContaining({ reference: { owner, id: 'engineer', path: 'avatars/me.png' } }),
  );
  await act(async () => handle?.dispose());
  expect(dispose).toHaveBeenCalledOnce();
  off();
});
