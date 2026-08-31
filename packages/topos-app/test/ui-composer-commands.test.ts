import { afterEach, expect, it, vi } from 'vitest';
import { appUiExtensions } from '@/ui-extensions.js';
import { queryComposerCommands, executeComposerCommand } from '@/ui-composer-commands.js';

afterEach(() => {
  appUiExtensions.disposeOwner('command-a');
  appUiExtensions.disposeOwner('command-b');
});
it('多个插件的同名命令按贡献隔离，并以贡献owner的服务执行', async () => {
  const execute = vi.fn();
  for (const owner of ['command-a', 'command-b']) {
    appUiExtensions.register(owner, 'composer.plus', {
      id: `${owner}:picker`,
      label: owner,
      mount: () => undefined,
      commands: async () => [{ id: 'same', label: '同名', execute }],
    });
  }
  const services = vi.fn(() => ({}));
  const choices = await queryComposerCommands(
    appUiExtensions.list('composer.plus').filter((one) => one.owner.startsWith('command-')),
    { query: '' },
    services,
  );
  expect(choices).toHaveLength(2);
  expect(new Set(choices.map((one) => one.id)).size).toBe(2);
  await executeComposerCommand(choices[0]!, services);
  expect(execute).toHaveBeenCalledWith(expect.objectContaining({ owner: 'command-a' }));
});
it('贡献卸载后旧菜单项拒绝执行，重新加载同名贡献也不能复用旧闭包', async () => {
  const execute = vi.fn();
  const spec = {
    id: 'command-a:picker',
    label: 'A',
    mount: () => undefined,
    commands: async () => [{ id: 'same', label: '同名', execute }],
  };
  appUiExtensions.register('command-a', 'composer.plus', spec);
  const [choice] = await queryComposerCommands(
    appUiExtensions.list('composer.plus').filter((one) => one.owner.startsWith('command-')),
    { query: '' },
  );
  appUiExtensions.disposeOwner('command-a');
  appUiExtensions.register('command-a', 'composer.plus', spec);
  await expect(executeComposerCommand(choice!)).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
});
it('坏来源不阻断正常来源，单一来源重复id拒绝产生歧义项', async () => {
  appUiExtensions.register('command-a', 'composer.plus', {
    id: 'command-a:picker',
    label: 'A',
    mount: () => undefined,
    commands: async () => {
      throw new Error('读取失败');
    },
  });
  appUiExtensions.register('command-b', 'composer.plus', {
    id: 'command-b:picker',
    label: 'B',
    mount: () => undefined,
    commands: async () => [
      { id: 'one', label: 'A', execute: () => undefined },
      { id: 'one', label: 'B', execute: () => undefined },
    ],
  });
  const error = vi.fn();
  const choices = await queryComposerCommands(
    appUiExtensions.list('composer.plus').filter((one) => one.owner.startsWith('command-')),
    { query: '' },
    () => ({ feedback: { error } }),
  );
  expect(choices).toEqual([]);
  expect(error).toHaveBeenCalledTimes(2);
});
