import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LaunchInput } from '@/kernel/playwright-driver.js';
import { createProbe, versionOfProduct } from '@/probe.js';
import { FakeBrowser } from '@test/kernel/support/fake-driver.js';

describe('启动检测', () => {
  it('版本从产品串里取，认不出不给', () => {
    expect(versionOfProduct('HeadlessChrome/131.0.6778.86')).toBe('131.0.6778.86');
    expect(versionOfProduct('Chrome')).toBeUndefined();
    expect(versionOfProduct(undefined)).toBeUndefined();
  });

  it('无界面、用临时资料目录起一次；拿到版本后关掉浏览器并删掉临时目录', async () => {
    const seen: LaunchInput[] = [];
    const browser = new FakeBrowser();
    const probe = createProbe(async (input) => {
      seen.push(input);
      return browser;
    });
    expect(await probe('/opt/chrome')).toEqual({ ok: true, version: '1.2.3.4' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ executable: '/opt/chrome', headless: true });
    expect(browser.closeCalls).toBe(1);
    expect(existsSync(seen[0]?.profileDir ?? '')).toBe(false);
  });

  it('起不来答不可用，临时目录照样清掉', async () => {
    let profileDir = '';
    const probe = createProbe(async (input) => {
      profileDir = input.profileDir;
      expect(existsSync(profileDir)).toBe(true);
      throw new Error('cannot launch');
    });
    expect(await probe('/opt/broken')).toEqual({ ok: false });
    expect(existsSync(profileDir)).toBe(false);
  });

  it('起来了但问不到产品串也算不可用，并且仍然关掉浏览器', async () => {
    const browser = new FakeBrowser();
    browser.product = async () => {
      throw new Error('pipe closed');
    };
    expect(await createProbe(async () => browser)('/opt/chrome')).toEqual({ ok: false });
    expect(browser.closeCalls).toBe(1);
  });
});
