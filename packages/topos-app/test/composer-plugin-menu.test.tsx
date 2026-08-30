import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ComposerPlus } from '@/ComposerPlus.js';
import { appUiExtensions } from '@/ui-extensions.js';

afterEach(() => {
  cleanup();
  appUiExtensions.disposeOwner('fixture-menu');
});
it('一级菜单由贡献生成，二级mount收到scope、owner服务与关闭动作', () => {
  const call = vi.fn();
  const mount = vi.fn((container: HTMLElement, input: unknown) => {
    const button = document.createElement('button');
    button.dataset.fixtureChoice = 'true';
    button.onclick = () => (input as { close: () => void }).close();
    container.append(button);
    return () => button.remove();
  });
  appUiExtensions.register('fixture-menu', 'composer.plus', {
    id: 'fixture-menu:choice',
    label: 'Choice',
    mount,
  });
  const view = render(
    <ComposerPlus workspaceId="w" sessionId="s" uiServices={() => ({ control: { call } })} />,
  );
  fireEvent.click(view.container.querySelector('[data-skill-toggle]')!);
  expect(mount).not.toHaveBeenCalled();
  fireEvent.click(view.container.querySelector('[data-plus-item="fixture-menu:choice"]')!);
  expect(mount).toHaveBeenCalledWith(
    expect.any(HTMLElement),
    expect.objectContaining({ workspaceId: 'w', sessionId: 's', close: expect.any(Function) }),
    expect.objectContaining({ owner: 'fixture-menu' }),
  );
  fireEvent.click(view.container.querySelector('[data-fixture-choice]')!);
  expect(view.container.querySelector('[data-plus-menu]')).toBeNull();
});
