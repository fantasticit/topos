import { describe, expect, it } from 'vitest';

import {
  browserUrlOf,
  createBrowserNavigation,
  moveBrowserNavigation,
  navigateBrowser,
  normalizeBrowserAddress,
  reloadBrowser,
} from '@/features/conversation/model/browser-navigation.js';

describe('侧边栏浏览器地址', () => {
  it.each([
    ['localhost:5173/demo', 'http://localhost:5173/demo'],
    ['127.0.0.1:4173', 'http://127.0.0.1:4173/'],
    ['[::1]:3000/path', 'http://[::1]:3000/path'],
    ['devbox:8080/page', 'https://devbox:8080/page'],
    ['192.0.2.10/docs', 'https://192.0.2.10/docs'],
    ['http://intranet.local/page', 'http://intranet.local/page'],
  ])('把 %s 规范化为 %s', (input, expected) => {
    expect(normalizeBrowserAddress(input)).toEqual({ ok: true, url: expected });
  });

  it.each(['', 'file:///tmp/report.html', 'javascript:alert(1)', 'data:text/plain,hello'])(
    '拒绝不能在预览区安全打开的地址 %s',
    (input) => {
      expect(normalizeBrowserAddress(input).ok).toBe(false);
    },
  );
});

describe('侧边栏浏览器历史', () => {
  it('后退后打开新地址会截断前进分支', () => {
    let state = createBrowserNavigation();
    state = navigateBrowser(state, 'https://one.test/');
    state = navigateBrowser(state, 'https://two.test/');
    state = moveBrowserNavigation(state, -1);

    expect(browserUrlOf(state)).toBe('https://one.test/');
    expect(state.canForward).toBe(true);

    state = navigateBrowser(state, 'https://three.test/');
    expect(state.entries).toEqual(['https://one.test/', 'https://three.test/']);
    expect(state.canForward).toBe(false);
  });

  it('重新加载与重复打开不会制造虚假的历史条目', () => {
    let state = navigateBrowser(createBrowserNavigation(), 'https://one.test/');
    const firstRevision = state.revision;

    state = navigateBrowser(state, 'https://one.test/');
    expect(state.entries).toEqual(['https://one.test/']);
    expect(state.revision).toBeGreaterThan(firstRevision);

    const secondRevision = state.revision;
    state = reloadBrowser(state);
    expect(state.entries).toEqual(['https://one.test/']);
    expect(state.revision).toBeGreaterThan(secondRevision);
  });
});
