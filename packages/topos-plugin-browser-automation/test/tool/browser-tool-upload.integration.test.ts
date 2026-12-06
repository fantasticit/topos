/**
 * 上传的真实浏览器集成测试：模型的工具调用经平台分发管线与审批闸门到本插件的工具，再到本机的
 * Chrome / Chromium 与本机静态站点的 `/upload` 页（见 `test/kernel/support/static-site.ts`）。
 * 自主审批模式下跑：站点访问不出卡，出的卡只可能是上传那一张。
 * 本机找不到浏览器时整组跳过并打印原因。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createSensitiveRefs } from '@/authority/sensitive-refs.js';
import { createSessionSites } from '@/authority/session-sites.js';
import { isExecutableFile } from '@/detect.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { listProfileProcesses } from '@/kernel/process-exit.js';
import { locateBrowser } from '@/locate.js';
import { browserToolExtension, DATA_DIR_NAME } from '@/runtime.js';
import { startStaticSite, type StaticSite } from '@test/kernel/support/static-site.js';
import { fixedSitePolicies } from '@test/support/site-policies.js';
import { refOf, startToolHarness, tabIdOf, type ToolHarness } from '@test/support/tool-harness.js';

const located = locateBrowser({
  platform: process.platform,
  env: process.env,
  homedir: homedir(),
  isExecutable: isExecutableFile,
});
if (located.kind !== 'found') {
  console.warn('跳过上传的真实浏览器集成测试：本机没有找到 Chrome 或 Chromium。');
}

describe.skipIf(located.kind !== 'found')('真实浏览器上的上传', { timeout: 120_000 }, () => {
  let site: StaticSite;
  let outside: string;
  const started: { harness: ToolHarness; kernels: ReturnType<typeof createKernelRegistry> }[] = [];

  beforeAll(async () => {
    site = await startStaticSite();
    outside = await mkdtemp(path.join(tmpdir(), 'upload-outside-'));
  });
  afterAll(async () => {
    await site.close();
    await rm(outside, { recursive: true, force: true });
  });
  afterEach(async () => {
    for (const { harness, kernels } of started.splice(0)) {
      const { runtime, workspace } = harness.fixture;
      const profileDir = path.join(
        runtime.layout.user(workspace.userId).dataDir(DATA_DIR_NAME),
        'profile',
      );
      try {
        await kernels.closeUser(workspace.userId);
        expect(await listProfileProcesses(profileDir)).toEqual([]);
      } finally {
        await harness.cleanup();
      }
    }
  });

  /** 打开上传页并取快照；卡一律按「允许一次」答。 */
  const openUpload = async () => {
    const kernels = createKernelRegistry();
    const harness = await startToolHarness({
      extension: browserToolExtension({
        policies: fixedSitePolicies('every-site'),
        kernels,
        sites: createSessionSites(),
        sensitive: createSensitiveRefs(),
      }),
      mode: 'autonomous',
      answer: () => 'call',
    });
    started.push({ harness, kernels });
    const tabId = tabIdOf(await harness.call({ action: 'open', url: `${site.base}/upload` }));
    const snapshot = await harness.call({ action: 'snapshot', tabId });
    const upload = (name: string, file: string) =>
      harness.call({ action: 'upload', tabId, ref: refOf(snapshot, name), path: file });
    const text = async () => (await harness.call({ action: 'read', tabId })).result.output;
    return { harness, upload, text, workspace: harness.fixture.workspaceRoot };
  };

  it('工作区外的文件：执行失败，页面的文件输入框里没有文件', async () => {
    const { upload, text } = await openUpload();
    const secret = path.join(outside, 'secret.txt');
    await writeFile(secret, 'outside');
    const refused = await upload('Attachment', secret);
    expect(refused.result.code).toBe('path-outside-workspace');
    expect(await text()).not.toContain('secret.txt');
  });

  it('工作区内的文件：出单次放行的请求，允许后输入框里就是这个文件', async () => {
    const { harness, upload, text, workspace } = await openUpload();
    await writeFile(path.join(workspace, 'report.txt'), 'report');
    expect((await upload('Attachment', 'report.txt')).status).toBe('ok');
    expect(harness.requests.map((request) => request.userOnce)).toEqual([true]);
    expect(await text()).toContain('picked:report.txt/6');
  });

  it('目标不是文件输入框：如实失败，输入框里没有文件', async () => {
    const { upload, text, workspace } = await openUpload();
    await writeFile(path.join(workspace, 'report.txt'), 'report');
    const refused = await upload('Plain', 'report.txt');
    expect(refused.result.output.startsWith('BROWSER_NOT_FILE_INPUT:')).toBe(true);
    expect(await text()).not.toContain('report.txt');
  });
});
