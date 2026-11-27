// @vitest-environment jsdom
import { act, createElement, useContext } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { afterEach, expect, it, vi } from 'vitest';
import { SurfaceConfigProvider } from '@/shared/theme/SurfaceConfigProvider.js';

afterEach(() => vi.unstubAllGlobals());

it.each(['light', 'dark'] as const)(
  '独立根与嵌套浮层在 %s 配色下继承按钮自动空格配置',
  async (scheme) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    let autoInsertSpace: boolean | undefined;
    function Probe() {
      autoInsertSpace = useContext(ConfigProvider.ConfigContext).button?.autoInsertSpace;
      return null;
    }
    try {
      await act(async () =>
        root.render(
          createElement(
            SurfaceConfigProvider,
            { scheme },
            createElement(ConfigProvider, { componentDisabled: true }, createElement(Probe)),
          ),
        ),
      );
      expect(autoInsertSpace).toBe(false);
    } finally {
      await act(async () => root.unmount());
    }
  },
);
