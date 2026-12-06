/**
 * 截图动作：经平台的真实分发管线调用（见 `test/support/tool-harness.ts`），内核是真的，
 * 浏览器驱动是假的。判据落在模型那一侧：截图要真的进到下一次模型请求里。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_READ_IMAGE_BYTES } from '@topos/core';
import { createSessionSites } from '@/authority/session-sites.js';
import { createBrowserDetector } from '@/detect.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { browserToolExtension } from '@/runtime.js';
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
const BROWSER = '/usr/bin/chromium';
const IMAGE = ['text', 'image'] as const;

const harnesses: ToolHarness[] = [];

afterEach(async () => {
  for (const harness of harnesses.splice(0)) {
    await harness.cleanup();
  }
});

function world() {
  const launcher = fakeLauncher();
  const extension = browserToolExtension({
    policies: fixedSitePolicies('every-site'),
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
      createBrowserKernel({
        launch: launcher.launch,
        pollMs: 1,
        ...(gate === undefined ? {} : { gate }),
      }),
  });
  const session = async (options: Omit<HarnessOptions, 'extension'> = {}) => {
    const harness = await startToolHarness({ extension, ...options });
    harnesses.push(harness);
    return harness;
  };
  return { launcher, session };
}

async function openPage(harness: ToolHarness, launcher: ReturnType<typeof fakeLauncher>) {
  const opened = await harness.call({ action: 'open', url: `${SITE_A}/a` });
  const page = launcher.browser.pages.at(-1);
  if (page === undefined) {
    throw new Error(`open failed: ${opened.result.output}`);
  }
  return { page, tabId: tabIdOf(opened) };
}

/** 截图之后那一次模型请求里随请求内联的图。 */
function inlinedAfterLastCall(harness: ToolHarness): readonly string[] {
  const request = harness.fixture.transport.requests.at(-1);
  return Object.values(request?.inlineMedia ?? {}).map((one) => one.base64);
}

describe('截图', () => {
  it('主模型收图时，截图作为模型可见的图像附件进入下一次模型请求', async () => {
    const { launcher, session } = world();
    const harness = await session({ modelInputModalities: IMAGE });
    const { page, tabId } = await openPage(harness, launcher);

    const shot = await harness.call({ action: 'screenshot', tabId });

    expect(shot.status).toBe('ok');
    expect(page.calls).toContain('screenshot');
    expect(shot.result.attachments).toEqual([
      expect.objectContaining({ mediaType: 'image/jpeg', modelVisible: true }),
    ]);
    expect(inlinedAfterLastCall(harness)).toEqual([
      Buffer.from(page.screenshotBytes).toString('base64'),
    ]);
  });

  it('主模型不收图时不截图，返回可区分的错误码', async () => {
    const { launcher, session } = world();
    const harness = await session();
    const { page, tabId } = await openPage(harness, launcher);

    const shot = await harness.call({ action: 'screenshot', tabId });

    expect(shot.status).toBe('error');
    expect(shot.result.output.startsWith('BROWSER_IMAGE_UNSUPPORTED:')).toBe(true);
    expect(shot.result.attachments).toBeUndefined();
    expect(page.calls).not.toContain('screenshot');
  });

  it('页面在截图途中去了未获准的站点：不返回图', async () => {
    const { launcher, session } = world();
    const harness = await session({ modelInputModalities: IMAGE });
    const { page, tabId } = await openPage(harness, launcher);
    page.duringScreenshot = () => page.land(`${SITE_B}/b`);

    const shot = await harness.call({ action: 'screenshot', tabId });

    expect(shot.result.output).toContain('BROWSER_ORIGIN_UNAPPROVED');
    expect(shot.result.attachments).toBeUndefined();
    expect(inlinedAfterLastCall(harness)).toEqual([]);
  });

  it('超过单张上限的截图不随请求发出，返回可区分的错误码', async () => {
    const { launcher, session } = world();
    const harness = await session({ modelInputModalities: IMAGE });
    const { page, tabId } = await openPage(harness, launcher);
    const big = new Uint8Array(MAX_READ_IMAGE_BYTES + 1);
    big.set([0xff, 0xd8, 0xff]);
    page.screenshotBytes = big;

    const shot = await harness.call({ action: 'screenshot', tabId });

    expect(shot.status).toBe('error');
    expect(shot.result.output.startsWith('BROWSER_SCREENSHOT_TOO_LARGE:')).toBe(true);
    expect(shot.result.attachments).toBeUndefined();
  });
});
