/**
 * 网站访问审批（U33）：经平台的真实分发管线与审批闸门（`test/support/tool-harness.ts`），
 * 内核是真的，浏览器驱动是假的。断言落在平台出过的审批卡与浏览器收到的动作上。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createSessionSites } from '@/authority/session-sites.js';
import { createBrowserDetector } from '@/detect.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { browserToolExtension } from '@/runtime.js';
import type { SitePolicy } from '@/settings.js';
import { fakeLauncher } from '@test/kernel/support/fake-driver.js';
import { fixedSitePolicies } from '@test/support/site-policies.js';
import {
  startToolHarness,
  tabIdOf,
  type HarnessOptions,
  type ToolHarness,
} from '@test/support/tool-harness.js';

const SITE_A = 'http://127.0.0.1:8001';
const SITE_B = 'http://127.0.0.1:8002';
const TARGET_A = { kind: 'network', protocol: 'http', host: '127.0.0.1', port: 8001 };
const TARGET_B = { kind: 'network', protocol: 'http', host: '127.0.0.1', port: 8002 };
const BROWSER = '/usr/bin/chromium';
const IMAGE = ['text', 'image'] as const;

const harnesses: ToolHarness[] = [];

afterEach(async () => {
  for (const harness of harnesses.splice(0)) {
    await harness.cleanup();
  }
});

async function start(
  policy: SitePolicy | undefined,
  options: Omit<HarnessOptions, 'extension'> = {},
) {
  const launcher = fakeLauncher();
  const extension = browserToolExtension({
    policies: fixedSitePolicies(policy),
    detector: createBrowserDetector({
      facts: () => ({
        platform: 'linux',
        env: {},
        homedir: '/home/someone',
        isExecutable: (file) => file === BROWSER,
      }),
    }),
    kernels: createKernelRegistry(),
    sites: createSessionSites(),
    createKernel: ({ gate }) =>
      createBrowserKernel({ launch: launcher.launch, pollMs: 1, ...(gate ? { gate } : {}) }),
  });
  const harness = await startToolHarness({ extension, modelInputModalities: IMAGE, ...options });
  harnesses.push(harness);
  return { harness, launcher };
}

async function openPage(
  harness: ToolHarness,
  launcher: ReturnType<typeof fakeLauncher>,
  url: string,
) {
  const opened = await harness.call({ action: 'open', url });
  const page = launcher.browser.pages.at(-1);
  if (page === undefined) {
    throw new Error(`open failed: ${opened.result.output}`);
  }
  page.snapshotText = `- button "go" [ref=e1]\n- text "structure-of-${url}"`;
  page.text = `text-of-${url}`;
  return { opened, page, tabId: tabIdOf(opened) };
}

describe('仅在操作网页时询问', () => {
  it('打开、快照、读取、截图、等待都不出卡且照常返回内容；点击按网站出卡', async () => {
    const { harness, launcher } = await start('interactions');
    const { opened, page, tabId } = await openPage(harness, launcher, `${SITE_A}/a`);
    const reads = [
      opened,
      await harness.call({ action: 'snapshot', tabId }),
      await harness.call({ action: 'read', tabId }),
      await harness.call({ action: 'screenshot', tabId }),
      await harness.call({ action: 'wait', tabId, text: 'text-of' }),
    ];
    expect(reads.map((one) => one.status)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(reads[2]?.result.output).toContain(`text-of-${SITE_A}/a`);
    expect(harness.cards).toEqual([]);

    const acted = await harness.call({ action: 'act', tabId, kind: 'click', ref: '1.e1' });
    expect(acted.status).toBe('ok');
    expect(page.calls).toContain('click e1');
    expect(harness.cards).toEqual([TARGET_A]);

    // 换到另一个网站：读取不出卡。
    const moved = await harness.call({ action: 'navigate', tabId, url: `${SITE_B}/b` });
    expect(moved.status).toBe('ok');
    expect(harness.cards).toEqual([TARGET_A]);
  });

  it('点击被拒时不执行；读取照常', async () => {
    const { harness, launcher } = await start('interactions', { answer: () => 'deny' });
    const { page, tabId } = await openPage(harness, launcher, `${SITE_A}/a`);
    await harness.call({ action: 'snapshot', tabId });
    const acted = await harness.call({ action: 'act', tabId, kind: 'click', ref: '1.e1' });
    expect(acted.status).toBe('rejected');
    expect(page.calls).not.toContain('click e1');
    expect(harness.cards).toEqual([TARGET_A]);
  });

  it('用户对某网站加的拒绝规则照样拦住打开', async () => {
    const { harness, launcher } = await start('interactions');
    harness.rules.push({
      id: 'deny-a',
      effect: 'deny',
      scope: 'workspace',
      matcher: TARGET_A,
      enabled: true,
      createdAt: new Date(0).toISOString(),
    } as (typeof harness.rules)[number]);
    const opened = await harness.call({ action: 'open', url: `${SITE_A}/a` });
    expect(opened.status).toBe('rejected');
    expect(launcher.launches).toBe(0);
  });
});

describe('逐站询问', () => {
  it.each([['every-site' as const], [undefined]])(
    '选了逐站询问（%s；未记到同此）时，打开新网站照旧出卡',
    async (policy) => {
      const { harness, launcher } = await start(policy);
      await openPage(harness, launcher, `${SITE_A}/a`);
      await openPage(harness, launcher, `${SITE_B}/b`);
      expect(harness.cards).toEqual([TARGET_A, TARGET_B]);
    },
  );
});
