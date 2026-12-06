/**
 * 上传的工具层用例：经平台的真实分发管线与审批闸门（`test/support/tool-harness.ts`），内核是
 * 真的，浏览器驱动是假的。断言落在平台发出的审批请求与页面收到的动作上。
 */
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSensitiveRefs } from '@/authority/sensitive-refs.js';
import { createSessionSites } from '@/authority/session-sites.js';
import { uploadFileAction } from '@/copy.js';
import { createBrowserDetector } from '@/detect.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { browserToolExtension } from '@/runtime.js';
import { fakeLauncher, PLAIN_FIELD, type FakePage } from '@test/kernel/support/fake-driver.js';
import { fixedSitePolicies } from '@test/support/site-policies.js';
import {
  startToolHarness,
  tabIdOf,
  type HarnessOptions,
  type ToolHarness,
} from '@test/support/tool-harness.js';

const SITE = 'http://127.0.0.1:8001';
const BROWSER = '/usr/bin/chromium';

const harnesses: ToolHarness[] = [];
const scratch: string[] = [];

afterEach(async () => {
  for (const harness of harnesses.splice(0)) {
    await harness.cleanup();
  }
  for (const dir of scratch.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function start(options: Omit<HarnessOptions, 'extension'> = {}) {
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
    sensitive: createSensitiveRefs(),
    createKernel: ({ gate }) =>
      createBrowserKernel({ launch: launcher.launch, ...(gate === undefined ? {} : { gate }) }),
  });
  const harness = await startToolHarness({ extension, ...options });
  harnesses.push(harness);
  const tabId = tabIdOf(await harness.call({ action: 'open', url: `${SITE}/upload` }));
  const page = launcher.browser.pages.at(-1) as FakePage;
  page.snapshotText = ['- button "Attachment" [ref=e1]', '- button "Plain" [ref=e2]'].join('\n');
  page.fields.set('e1', { ...PLAIN_FIELD, type: 'file' });
  await harness.call({ action: 'snapshot', tabId });
  const workspace = await realpath(harness.fixture.workspaceRoot);
  const upload = (file: string, ref = '1.e1') =>
    harness.call({ action: 'upload', tabId, ref, path: file });
  return { harness, page, workspace, upload };
}

/** 页面收到的设置文件动作。 */
const uploads = (page: FakePage) => page.calls.filter((call) => call.startsWith('setFiles'));

async function outsideFile(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'upload-outside-'));
  scratch.push(dir);
  const file = path.join(dir, 'secret.txt');
  await writeFile(file, 'outside');
  return file;
}

describe('上传', () => {
  it('工作区外的路径（绝对路径、..、指向外面的符号链接）都失败，页面没有收到文件', async () => {
    const { harness, page, workspace, upload } = await start({
      mode: 'autonomous',
      answer: () => 'call',
    });
    const outside = await outsideFile();
    await writeFile(path.join(workspace, '..', 'beside.txt'), 'beside');
    await symlink(outside, path.join(workspace, 'link.txt'));

    for (const file of [outside, '../beside.txt', 'link.txt']) {
      const refused = await upload(file);
      expect(refused.status).toBe('error');
      expect(refused.result.code).toBe('path-outside-workspace');
      expect(refused.result.output.startsWith('BROWSER_PATH_OUTSIDE_WORKSPACE:')).toBe(true);
    }
    expect(uploads(page)).toEqual([]);
    expect(harness.requests).toHaveLength(3);
  });

  it('工作区内的文件：自主模式下仍出请求、只能允许一次；允许后输入框拿到这个文件', async () => {
    const { harness, page, workspace, upload } = await start({
      mode: 'autonomous',
      answer: () => 'call',
    });
    await mkdir(path.join(workspace, 'docs'));
    await writeFile(path.join(workspace, 'docs', 'report.txt'), 'report');

    const done = await upload('docs/report.txt');
    expect(done.status).toBe('ok');
    expect(uploads(page)).toEqual([`setFiles[${path.join(workspace, 'docs', 'report.txt')}] e1`]);
    expect(harness.requests).toHaveLength(1);
    const [request] = harness.requests;
    expect(request?.userOnce).toBe(true);
    expect(request?.candidates?.map(({ action, scope }) => ({ action, scope }))).toEqual([
      { action: 'allow', scope: 'call' },
    ]);
  });

  it('审批卡的操作说明只带路径末段的文件名', async () => {
    const { harness, workspace, upload } = await start({
      mode: 'autonomous',
      answer: () => 'call',
    });
    await mkdir(path.join(workspace, 'a', 'b'), { recursive: true });
    await writeFile(path.join(workspace, 'a', 'b', 'report.txt'), 'report');
    await upload(path.join(workspace, 'a', 'b', 'report.txt'));
    expect(harness.requests.map((request) => request.action)).toEqual([
      uploadFileAction('report.txt'),
    ]);
  });

  it('用户不允许时页面没有收到文件', async () => {
    const { page, workspace, upload } = await start({ mode: 'autonomous', answer: () => 'deny' });
    await writeFile(path.join(workspace, 'report.txt'), 'report');
    expect((await upload('report.txt')).status).toBe('rejected');
    expect(uploads(page)).toEqual([]);
  });

  it('目标不是文件输入框：如实失败，页面没有收到文件', async () => {
    const { page, workspace, upload } = await start({ mode: 'autonomous', answer: () => 'call' });
    await writeFile(path.join(workspace, 'report.txt'), 'report');
    const refused = await upload('report.txt', '1.e2');
    expect(refused.result.output.startsWith('BROWSER_NOT_FILE_INPUT:')).toBe(true);
    expect(uploads(page)).toEqual([]);
  });

  it('工作区里没有这个文件：如实失败', async () => {
    const { page, upload } = await start({ mode: 'autonomous', answer: () => 'call' });
    const missing = await upload('nowhere.txt');
    expect(missing.result.output.startsWith('BROWSER_FILE_NOT_FOUND:')).toBe(true);
    expect(uploads(page)).toEqual([]);
  });

  it('只读沙箱下闸门直接拒，不出请求，页面没有收到文件', async () => {
    const { harness, page, workspace, upload } = await start({
      sandbox: 'read-only',
      mode: 'autonomous',
      answer: () => 'call',
    });
    await writeFile(path.join(workspace, 'report.txt'), 'report');
    const refused = await upload('report.txt');
    expect(refused.status).toBe('rejected');
    expect(harness.requests).toEqual([]);
    expect(uploads(page)).toEqual([]);
  });
});
