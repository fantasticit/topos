/**
 * 工具层的真实浏览器集成测试：模型的工具调用经平台分发管线（预检、审批、执行）到本插件
 * 的工具，再到本机的 Chrome / Chromium 与本机静态站点。浏览器程序由插件自己的侦测器
 * 找，资料目录落在平台给的用户数据目录之下（测试临时家目录里）。
 * 本机找不到浏览器时整组跳过并打印原因。
 */
import { homedir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createSessionSites } from '@/authority/session-sites.js';
import { isExecutableFile } from '@/detect.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { listProfileProcesses } from '@/kernel/process-exit.js';
import { locateBrowser } from '@/locate.js';
import { browserToolExtension, DATA_DIR_NAME } from '@/runtime.js';
import { startStaticSite, type StaticSite } from '@test/kernel/support/static-site.js';
import { fixedSitePolicies } from '@test/support/site-policies.js';
import {
  refOf,
  startToolHarness,
  tabIdOf,
  type HarnessOptions,
  type ToolHarness,
} from '@test/support/tool-harness.js';

const located = locateBrowser({
  platform: process.platform,
  env: process.env,
  homedir: homedir(),
  isExecutable: isExecutableFile,
});
if (located.kind !== 'found') {
  console.warn('跳过工具层真实浏览器集成测试：本机没有找到 Chrome 或 Chromium。');
}

const targetOf = (site: StaticSite) => {
  const url = new URL(site.origin);
  return { kind: 'network', protocol: 'http', host: url.hostname, port: Number(url.port) };
};

describe.skipIf(located.kind !== 'found')('真实浏览器上的工具调用', { timeout: 120_000 }, () => {
  let site: StaticSite;
  /** 另一个端口上的同一份站点：与主站点主机相同、端口不同，是另一个站点。 */
  let other: StaticSite;
  let harness: ToolHarness | undefined;
  let kernels = createKernelRegistry();

  beforeAll(async () => {
    other = await startStaticSite();
    site = await startStaticSite({ otherSite: other.base });
  });
  afterAll(async () => {
    await site.close();
    await other.close();
  });
  afterEach(async () => {
    const started = harness;
    harness = undefined;
    if (started === undefined) {
      return;
    }
    const { runtime, workspace } = started.fixture;
    const profileDir = path.join(
      runtime.layout.user(workspace.userId).dataDir(DATA_DIR_NAME),
      'profile',
    );
    try {
      await kernels.closeUser(workspace.userId);
      expect(await listProfileProcesses(profileDir)).toEqual([]);
    } finally {
      await started.cleanup();
    }
  });

  const start = async (options: Omit<HarnessOptions, 'extension'> = {}) => {
    kernels = createKernelRegistry();
    harness = await startToolHarness({
      extension: browserToolExtension({
        policies: fixedSitePolicies('every-site'),
        kernels,
        sites: createSessionSites(),
      }),
      ...options,
    });
    return harness;
  };

  it('截图：主模型收图时把真实页面视口的 JPEG 交给下一次模型请求（含外站框架的页面也能截）', async () => {
    const tools = await start({ modelInputModalities: ['text', 'image'] });
    const tabId = tabIdOf(await tools.call({ action: 'open', url: `${site.base}/framed` }));
    const shot = await tools.call({ action: 'screenshot', tabId });
    expect(shot.status).toBe('ok');
    const inlined = Object.values(tools.fixture.transport.requests.at(-1)?.inlineMedia ?? {});
    expect(inlined.map((one) => one.mediaType)).toEqual(['image/jpeg']);
    const bytes = Buffer.from(inlined[0]?.base64 ?? '', 'base64');
    expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  });

  it('打开、取快照、按编号输入与点击、读取：首次到站点出一张卡，之后不再出', async () => {
    const tools = await start();
    const opened = await tools.call({ action: 'open', url: `${site.base}/` });
    expect(opened.status).toBe('ok');
    expect(opened.result.output).toContain('title: Home');
    const tabId = tabIdOf(opened);

    const snapshot = await tools.call({ action: 'snapshot', tabId });
    expect(snapshot.result.output).toContain('heading "Home page"');
    const typed = await tools.call({
      action: 'act',
      tabId,
      kind: 'type',
      ref: refOf(snapshot, 'Name'),
      text: 'Ada',
    });
    expect(typed.status).toBe('ok');
    // 动作之后带回新快照，下一步的编号取自它；旧快照的编号此时已经作废。
    const stale = await tools.call({
      action: 'act',
      tabId,
      kind: 'click',
      ref: refOf(snapshot, 'Greet'),
    });
    expect(stale.result.output.startsWith('BROWSER_REF_STALE:')).toBe(true);
    const clicked = await tools.call({
      action: 'act',
      tabId,
      kind: 'click',
      ref: refOf(typed, 'Greet'),
    });
    expect(clicked.status).toBe('ok');

    const read = await tools.call({ action: 'read', tabId });
    expect(read.result.output).toContain('Hello, Ada');
    expect(tools.cards).toEqual([targetOf(site)]);
  });

  it('密码框拒填，页面上的输入事件一次都没有发生', async () => {
    const tools = await start();
    const tabId = tabIdOf(await tools.call({ action: 'open', url: `${site.base}/` }));
    const snapshot = await tools.call({ action: 'snapshot', tabId });
    expect(snapshot.result.output).not.toContain('s3cret');
    const typed = await tools.call({
      action: 'act',
      tabId,
      kind: 'type',
      ref: refOf(snapshot, 'Password'),
      text: 'hunter2',
    });
    expect(typed.result.output.startsWith('BROWSER_FIELD_SENSITIVE:')).toBe(true);
    const read = await tools.call({ action: 'read', tabId });
    expect(read.result.output).toContain('typed:0');
  });

  it('等一段不会出现的文字时取消：远早于等待时限就按取消结算，随后同一标签页照常取快照', async () => {
    const tools = await start();
    const tabId = tabIdOf(await tools.call({ action: 'open', url: `${site.base}/` }));
    const cancel = new AbortController();
    const startedAt = Date.now();
    const waiting = tools.execute(
      { action: 'wait', tabId, text: 'text that never appears', timeoutMs: 30_000 },
      cancel.signal,
    );
    // 刻意错开：让等待先在真实页面上轮询起来，再取消。
    setTimeout(() => cancel.abort(), 500);
    const waited = await waiting;
    expect(waited.ok).toBe(false);
    expect(waited.output.startsWith('BROWSER_CANCELLED:')).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(10_000);

    const snapshot = await tools.call({ action: 'snapshot', tabId });
    expect(snapshot.status).toBe('ok');
    expect(snapshot.result.output).toContain('heading "Home page"');
  });

  it('点击跳到另一个端口上的站点后内容被拦；再次调用为新站点出卡后才给内容', async () => {
    const tools = await start();
    const tabId = tabIdOf(await tools.call({ action: 'open', url: `${site.base}/` }));
    const snapshot = await tools.call({ action: 'snapshot', tabId });
    const clicked = await tools.call({
      action: 'act',
      tabId,
      kind: 'click',
      ref: refOf(snapshot, 'Other site'),
    });
    expect(clicked.status).toBe('ok');
    expect(clicked.result.output).toContain('BROWSER_ORIGIN_UNAPPROVED');
    expect(clicked.result.output).toContain(other.origin);
    expect(clicked.result.output).not.toContain('Second page');
    expect(clicked.result.output).not.toContain('title:');
    expect(tools.cards).toEqual([targetOf(site)]);

    const read = await tools.call({ action: 'read', tabId });
    expect(tools.cards).toEqual([targetOf(site), targetOf(other)]);
    expect(read.result.output).toContain('Second page');
  });
});
