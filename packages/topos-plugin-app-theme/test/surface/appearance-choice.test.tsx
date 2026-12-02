// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { MediaSettings } from '@/surface/MediaSettings.js';
import { wallpaperVisibilityLimit } from '@topos/ui/shared/theme/wallpaper-contrast.js';
import { SchemeSection } from '@/surface/theme-catalog.js';
import type { SurfaceAppearance } from '@/surface/model.js';

let root: Root;
const container = document.createElement('div');
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('方向键选择壁纸经真实控制端口保存，选中语义同步更新', async () => {
  let selectedId: string | null = 'bundled:first';
  const callControl = vi.fn(async (method: string, params?: { id?: string | null }) => {
    if (method === 'theme.media.select') {
      selectedId = params?.id ?? null;
      return undefined;
    }
    if (method === 'theme.media.list') {
      return {
        selectedId,
        selectionMode: 'override',
        assets: [],
        bundled: [
          { id: 'bundled:first', title: '壁纸甲', mimeType: 'image/png' },
          { id: 'bundled:second', title: '壁纸乙', mimeType: 'image/png' },
        ],
        playback: 'static',
        composition: { visibility: 34, blurPx: 0 },
      };
    }
    return { dataUrl: 'data:image/png;base64,iVBORw==' };
  });
  await act(async () =>
    root.render(<MediaSettings client={{ callControl } as unknown as PluginSurfaceClient} />),
  );
  expect(callControl).toHaveBeenCalledWith('theme.media.bundled.read', {
    id: 'bundled:first',
    previewOnly: false,
  });
  const slider = container.querySelector<HTMLElement>('[role="slider"]')!;
  expect(Number(slider.getAttribute('aria-valuemax'))).toBe(100);
  expect(Number(slider.getAttribute('aria-valuenow'))).toBe(34);
  await act(async () => {
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', keyCode: 35, bubbles: true }));
  });
  await act(async () => {
    slider.dispatchEvent(new KeyboardEvent('keyup', { key: 'End', keyCode: 35, bubbles: true }));
  });
  expect(callControl).toHaveBeenCalledWith(
    'theme.media.configure',
    expect.objectContaining({
      composition: expect.objectContaining({ visibility: wallpaperVisibilityLimit('light') }),
    }),
  );
  const choices = container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]');
  expect(choices[1]?.getAttribute('aria-pressed')).toBe('true');
  await act(async () => {
    choices[1]!.focus();
    choices[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(callControl).toHaveBeenCalledWith(
    'theme.media.select',
    expect.objectContaining({ id: 'bundled:second' }),
  );
  const updated = container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]');
  expect(updated[1]?.getAttribute('aria-pressed')).toBe('false');
  expect(updated[2]?.getAttribute('aria-pressed')).toBe('true');
  expect(document.activeElement).toBe(updated[2]);
  await act(async () => updated[0]!.click());
  const inactive = container.querySelector<HTMLElement>('[role="slider"]');
  expect(inactive?.getAttribute('aria-disabled')).toBe('true');
  expect(inactive?.getAttribute('aria-valuenow')).toBe('0');
  expect(callControl).toHaveBeenCalledWith('theme.media.select', { id: null });
});

it('显示模式方向键选择更新偏好，始终只有一项处于选中状态', async () => {
  const applied = vi.fn();
  function Fixture() {
    const [current, setCurrent] = useState<SurfaceAppearance>({
      scheme: 'light',
      schemePreference: 'light',
      font: 'system',
      typeSize: 14,
      monoFont: 'system',
      codeSize: 13,
      motion: 'reduce',
      fontSmoothing: true,
      themeId: 'base',
    });
    return (
      <SchemeSection
        current={current}
        apply={(patch) => {
          applied(patch);
          setCurrent({ ...current, ...patch });
        }}
      />
    );
  }
  await act(async () => root.render(<Fixture />));
  const choices = container.querySelectorAll<HTMLButtonElement>('[data-scheme-option]');
  await act(async () => {
    choices[0]!.focus();
    choices[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  });
  expect(applied).toHaveBeenCalledWith({ schemePreference: 'system' });
  expect(container.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
  expect(choices[2]?.getAttribute('aria-pressed')).toBe('true');
  expect(document.activeElement).toBe(choices[2]);
});
