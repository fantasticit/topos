import { useContext, useEffect } from 'react';
import { ConfigProvider, type ThemeConfig } from 'antd';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createUiAntdRoot } from '@topos/ui-extension/antd';
import type { UiServices } from '@topos/ui-extension';
import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import { LIQUID_GLASS_SKIN, skinColorsForScheme, surfaceFromSkin } from '@/skin.js';
import { antdTheme } from '@/antd-theme.js';

let shellTheme: ThemeConfig | undefined;
let pluginTheme: ThemeConfig | undefined;
function PluginProbe() {
  pluginTheme = useContext(ConfigProvider.ConfigContext).theme;
  return null;
}
vi.mock('@/AppShell.js', () => ({
  AppShell: function ShellProbe(props: { uiServices: (owner: string) => UiServices }) {
    const { uiServices } = props;
    shellTheme = useContext(ConfigProvider.ConfigContext).theme;
    useEffect(() => {
      const container = document.createElement('div');
      const root = createUiAntdRoot(container, uiServices('fixture-material').appearance);
      root.render(<PluginProbe />);
      return () => root.unmount();
    }, [uiServices]);
    return null;
  },
}));
afterEach(() => {
  cleanup();
  shellTheme = undefined;
  pluginTheme = undefined;
});

it.each(['light', 'dark'] as const)(
  '真实App服务将液态玻璃%s材质传入插件独立主题根',
  async (scheme) => {
    const state = { ...initialState(), skin: LIQUID_GLASS_SKIN, scheme };
    const surface = surfaceFromSkin(skinColorsForScheme(state.skin, scheme), scheme);
    const expected = antdTheme(scheme, state.typeSize, false, surface);
    render(<App initial={state} />);
    await waitFor(() => expect(pluginTheme).toBeDefined());
    expect(shellTheme?.token).toMatchObject(expected.token!);
    expect(pluginTheme?.token).toEqual(shellTheme?.token);
  },
);
