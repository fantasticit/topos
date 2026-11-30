import { createBackgroundVisibilityPreview } from '@/shared/theme/background-visibility-preview.js';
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

it('已经打开的弹窗和输入随根主题提交更新，portal 保留配色上下文', async () => {
  const { Input, theme } = await import('antd');
  const { AppModal: Modal } = await import('@/shared/ui/AppOverlay.js');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  function Probe() {
    const { token } = theme.useToken();
    const config = useContext(ConfigProvider.ConfigContext);
    const input = config.theme?.components?.Input?.colorBgContainer;
    return createElement(
      Modal,
      {
        open: true,
        footer: null,
        rootClassName: token.colorBgElevated === 'light-overlay' ? 'theme-light' : 'theme-dark',
      },
      createElement(Input, {
        'data-control-role': input === 'light-control' ? 'light' : 'dark',
      }),
    );
  }
  const native = window.getComputedStyle;
  vi.stubGlobal('getComputedStyle', (element: Element) =>
    element === document.documentElement
      ? {
          getPropertyValue: (key: string) => {
            if (key === '--surface-overlay') {
              return `${document.documentElement.dataset.scheme}-overlay`;
            }
            if (key === '--surface-control') {
              return `${document.documentElement.dataset.scheme}-control`;
            }
            return '';
          },
        }
      : native(element),
  );
  try {
    document.documentElement.dataset.scheme = 'dark';
    await act(async () =>
      root.render(createElement(SurfaceConfigProvider, { scheme: 'dark' }, createElement(Probe))),
    );
    expect(document.querySelector('.theme-dark [data-control-role="dark"]')).not.toBeNull();
    await act(async () => {
      document.documentElement.dataset.scheme = 'light';
    });
    expect(document.querySelector('.theme-light [data-control-role="light"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    delete document.documentElement.dataset.scheme;
  }
});

it('渲染新配色时不读取尚未提交的旧文档颜色', async () => {
  const { antdTheme } = await import('@/shared/theme/antd-theme.js');
  const read = vi.fn(() => ({ getPropertyValue: () => '' }));
  vi.stubGlobal('getComputedStyle', read);
  document.documentElement.dataset.scheme = 'dark';
  try {
    antdTheme('light');
    expect(read).not.toHaveBeenCalled();
  } finally {
    delete document.documentElement.dataset.scheme;
  }
});

it.each([true, false])('背景预览不改变主题上下文或重绘消费组件（媒体层=%s）', async (existing) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const container = document.createElement('div');
  document.body.append(container);
  const layer = document.createElement('div');
  layer.dataset.backgroundPreviewLayer = 'true';
  if (existing) {
    document.body.append(layer);
  }
  const root = createRoot(container);
  let renders = 0;
  function Probe() {
    useContext(ConfigProvider.ConfigContext);
    renders++;
    return null;
  }
  const preview = createBackgroundVisibilityPreview(document.documentElement);
  try {
    await act(async () =>
      root.render(createElement(SurfaceConfigProvider, { scheme: 'light' }, createElement(Probe))),
    );
    const before = renders;
    await act(async () => {
      for (let value = 10; value < 60; value++) {
        preview.update(value);
      }
      frame?.(0);
    });
    expect(renders).toBe(before);
  } finally {
    preview.clear();
    await act(async () => root.unmount());
    container.remove();
    layer.remove();
  }
});
