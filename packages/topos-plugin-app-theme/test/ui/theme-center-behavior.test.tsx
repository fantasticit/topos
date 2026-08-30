import { act, fireEvent, render, waitFor, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createUiExtensionRegistry,
  type UiAppearance,
  type UiAppearanceSnapshot,
  type UiTheme,
} from '@topos/ui-extension';
import { ThemeCenter } from '@/ui/ThemeCenter';
import { activateUi, owner } from '@/ui/index';

afterEach(cleanup);
function fixture(withoutNative = false) {
  const native: UiTheme = {
    schemaVersion: 1,
    id: 'native',
    name: '原生',
    origin: 'native',
    appearance: 'light',
    hero: null,
    colors: { accent: '', secondary: '', surface: '', text: '' },
  };
  const alternative: UiTheme = { ...native, id: 'native-contrast', name: '高对比' };
  const user: UiTheme = {
    ...native,
    id: 'custom-theme',
    origin: 'user',
    hero: 'data:image/png;base64,aA==',
  };
  const snapshot: UiAppearanceSnapshot = {
    theme: user,
    themes: [user, { ...user, id: 'other' }, native],
    nativeThemes: withoutNative ? [] : [native, alternative],
    scheme: 'dark',
    font: 'serif',
    typeSize: 14,
  };
  const service: UiAppearance = {
    snapshot: () => snapshot,
    subscribe: () => () => undefined,
    apply: vi.fn(),
    importImage: vi.fn(async () => user),
  };
  return { native, alternative, user, snapshot, service };
}
it('主题选择、删除、原生切换与字号交互均传给外观端口', () => {
  const { service, snapshot, native, alternative, user } = fixture();
  const { container } = render(<ThemeCenter service={service} snapshot={snapshot} />);
  fireEvent.click(container.querySelector('[data-skin-option="custom-theme"]')!);
  expect(service.apply).toHaveBeenLastCalledWith({ theme: user });
  fireEvent.click(container.querySelector('[data-forget-skin="custom-theme"]')!);
  expect(service.apply).toHaveBeenLastCalledWith({ forgetThemeId: user.id });
  fireEvent.click(container.querySelector('[data-native-style="contrast"]')!);
  expect(service.apply).toHaveBeenLastCalledWith({ theme: alternative });
  fireEvent.click(container.querySelector('[data-skin-option="native"]')!);
  expect(service.apply).toHaveBeenLastCalledWith({ theme: native });
  fireEvent.click(container.querySelector('[data-scheme-toggle]')!);
  expect(service.apply).toHaveBeenLastCalledWith({ scheme: 'light' });
  fireEvent.click(container.querySelector('[data-type-size-step="20"]')!);
  expect(service.apply).toHaveBeenLastCalledWith({ typeSize: 20 });
  fireEvent.keyDown(container.querySelector('[role="slider"]')!, {
    key: 'ArrowRight',
    keyCode: 39,
  });
  expect(service.apply).toHaveBeenLastCalledWith({ typeSize: 15 });
});
it('真实文件选择只应用成功导入的主题，取消导入不修改当前外观', async () => {
  const { service, snapshot, user } = fixture();
  const importing = vi.mocked(service.importImage);
  importing.mockResolvedValueOnce(user).mockResolvedValueOnce(undefined);
  const { container } = render(<ThemeCenter service={service} snapshot={snapshot} />);
  const file = new File(['image'], 'wallpaper.png', { type: 'image/png' });
  await act(async () => {
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  });
  await waitFor(() => expect(service.apply).toHaveBeenCalledWith({ theme: user }));
  expect(importing).toHaveBeenCalledOnce();
  vi.mocked(service.apply).mockClear();
  await act(async () => {
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  });
  await waitFor(() => expect(importing).toHaveBeenCalledTimes(2));
  expect(service.apply).not.toHaveBeenCalled();
});
it('插件挂载缺少外观端口时明确拒绝，正常挂载的更新保持原订阅', async () => {
  const { service, snapshot } = fixture(true);
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const contribution = registry.list('settings.section')[0]!;
  const container = document.createElement('div');
  expect(() => contribution.mount(container, {}, { owner, services: {} })).toThrow();
  let mounted!: ReturnType<typeof contribution.mount>;
  await act(async () => {
    mounted = contribution.mount(container, {}, { owner, services: { appearance: service } });
  });
  const handle = mounted;
  if (handle && typeof handle !== 'function') {
    await act(async () => {
      handle.update({});
    });
    fireEvent.click(container.querySelector('[data-skin-option="native"]')!);
    expect(service.apply).toHaveBeenCalledWith({ theme: snapshot.theme });
    await act(async () => {
      handle.dispose();
    });
  }
});
