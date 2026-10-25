import { afterEach, describe, expect, it, vi } from 'vitest';

import { pluginSurfaceUrl, surfaceSessionOf } from '@/app/routing/plugin-surface-session.js';

const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15';
const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const base = {
  path: '/plugin-surface/token/dist/surface.js',
  nonce: 'nonce',
  sessionToken: 'token',
  generation: 1,
};

function asTauri(userAgent: string): void {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('surfaceSessionOf', () => {
  it('缺省执行域按 isolated 解读，不凭空带出导出名', () => {
    expect(surfaceSessionOf(base)).toEqual({ ...base, execution: 'isolated' });
  });

  it('embedded 会话保留宿主签发的导出名', () => {
    expect(
      surfaceSessionOf({ ...base, execution: 'embedded', exportName: 'mountPluginSurface' }),
    ).toEqual({ ...base, execution: 'embedded', exportName: 'mountPluginSurface' });
  });

  it.each([
    ['不是对象', 'session'],
    ['空值', null],
    ['执行域不在闭集', { ...base, execution: 'trusted' }],
    ['导出名不是字符串', { ...base, execution: 'embedded', exportName: 42 }],
    ['嵌入式缺少挂载入口', { ...base, execution: 'embedded' }],
    ['缺少会话令牌', { ...base, sessionToken: undefined }],
    ['代数不是数字', { ...base, generation: '1' }],
  ])('%s 时整条拒收', (_label, value) => {
    expect(surfaceSessionOf(value)).toBeNull();
  });
});

describe('pluginSurfaceUrl', () => {
  it('浏览器形态下两种执行域都走后台服务的预览源', () => {
    expect(pluginSurfaceUrl('http://127.0.0.1:43110', base.path)).toBe(
      `http://127.0.0.1:43110${base.path}`,
    );
    expect(pluginSurfaceUrl('http://127.0.0.1:43110', base.path, 'embedded')).toBe(
      `http://127.0.0.1:43110${base.path}`,
    );
  });

  it('没有预览源或预览源不可解析时给不出地址', () => {
    expect(pluginSurfaceUrl(undefined, base.path)).toBeNull();
    expect(pluginSurfaceUrl('not a url', base.path)).toBeNull();
  });

  it('桌面壳里 embedded 模块改走受控协议：macOS 用自定义 scheme', () => {
    asTauri(MAC_UA);

    expect(pluginSurfaceUrl(undefined, base.path, 'embedded')).toBe(
      `topos-plugin://localhost${base.path}`,
    );
  });

  it('桌面壳里 embedded 模块改走受控协议：Windows 用 WebView2 的 localhost 映射', () => {
    asTauri(WINDOWS_UA);

    expect(pluginSurfaceUrl(undefined, base.path, 'embedded')).toBe(
      `http://topos-plugin.localhost${base.path}`,
    );
  });

  it('桌面壳里 isolated 界面仍走预览源，不进受控协议', () => {
    asTauri(MAC_UA);

    expect(pluginSurfaceUrl('http://127.0.0.1:43110', base.path, 'isolated')).toBe(
      `http://127.0.0.1:43110${base.path}`,
    );
    expect(pluginSurfaceUrl(undefined, base.path, 'isolated')).toBeNull();
  });
});
