import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { UiMount } from '@topos/ui-extension';
import { SlashPicker } from '@/SlashPicker.js';
import { slashPicks } from '@/slash-picker.js';
import { commandChoice } from '@/../test/fixtures/composer-commands.js';
afterEach(cleanup);
function renderChoice(commandIcon?: UiMount, sourceIcon?: UiMount) {
  const base = commandChoice('custom');
  const choice = {
    ...base,
    source: { ...base.source, ...(sourceIcon === undefined ? {} : { mountIcon: sourceIcon }) },
    command: { ...base.command, ...(commandIcon === undefined ? {} : { mountIcon: commandIcon }) },
  };
  return render(
    <SlashPicker
      items={slashPicks({ extensions: [choice], needle: '' })}
      active={0}
      onHover={() => undefined}
      onPick={() => undefined}
    />,
  );
}
it('命令自己的图标优先于分组图标，并以贡献owner挂载', () => {
  const command = vi.fn<UiMount>(() => undefined);
  const source = vi.fn<UiMount>(() => undefined);
  renderChoice(command, source);
  expect(command).toHaveBeenCalledOnce();
  expect(source).not.toHaveBeenCalled();
  expect(command.mock.calls[0]?.[2].owner).toBe('fixture-command');
});
it('没有命令图标时使用贡献自己的图标', () => {
  const mount = vi.fn<UiMount>(() => undefined);
  renderChoice(undefined, mount);
  expect(mount).toHaveBeenCalledOnce();
});
it('切换或卸载菜单时释放插件图标资源', () => {
  const dispose = vi.fn();
  const result = renderChoice(() => ({ update: () => undefined, dispose }));
  result.unmount();
  expect(dispose).toHaveBeenCalledOnce();
});
it('没有图标贡献也能选择，不依赖闭集资产类型', () => {
  const result = renderChoice();
  expect(result.container.querySelector('[data-command-id="custom"]')).not.toBeNull();
});
