/**
 * 敏感提交的工具层用例：经平台的真实分发管线与审批闸门（`test/support/tool-harness.ts`），
 * 内核是真的，浏览器驱动是假的。断言落在平台发出的审批请求与页面收到的动作上。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createSensitiveRefs } from '@/authority/sensitive-refs.js';
import { createSessionSites } from '@/authority/session-sites.js';
import { SUBMIT_PASSWORD_FORM, SUBMIT_PAYMENT_FORM } from '@/copy.js';
import { createBrowserDetector } from '@/detect.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import type { FieldFacts } from '@/kernel/driver.js';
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
const SESSION = 'session-submit';
const PASSWORD: FieldFacts = { ...PLAIN_FIELD, type: 'password' };
const CARD: FieldFacts = { ...PLAIN_FIELD, autocomplete: 'cc-number' };

const harnesses: ToolHarness[] = [];

afterEach(async () => {
  for (const harness of harnesses.splice(0)) {
    await harness.cleanup();
  }
});

async function start(options: Omit<HarnessOptions, 'extension' | 'sessionId'> = {}) {
  const launcher = fakeLauncher();
  const sensitive = createSensitiveRefs();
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
    sensitive,
    createKernel: ({ gate }) =>
      createBrowserKernel({ launch: launcher.launch, ...(gate === undefined ? {} : { gate }) }),
  });
  const harness = await startToolHarness({ extension, sessionId: SESSION, ...options });
  harnesses.push(harness);
  return { harness, launcher, sensitive };
}

/** 打开一页：一张表单（第二个字段的种类由用例给）与表单外的一个链接。 */
async function openForm(
  harness: ToolHarness,
  launcher: ReturnType<typeof fakeLauncher>,
  secret: FieldFacts,
) {
  const tabId = tabIdOf(await harness.call({ action: 'open', url: `${SITE}/login` }));
  const page = launcher.browser.pages.at(-1) as FakePage;
  page.snapshotText = [
    '- textbox "User" [ref=e1]',
    '- textbox "Secret" [ref=e2]',
    '- button "Sign in" [ref=e3]',
    '- link "Help" [ref=e4]',
  ].join('\n');
  page.fields.set('e1', PLAIN_FIELD);
  page.fields.set('e2', secret);
  for (const ref of ['e1', 'e2', 'e3']) {
    page.forms.set(ref, 'login');
  }
  return { tabId, page };
}

const click = (tabId: string, ref: string) => ({ action: 'act', tabId, kind: 'click', ref });

describe('敏感提交逐次审批', () => {
  it('自主审批模式下点击密码表单的提交按钮仍出请求：只能允许一次，带操作说明', async () => {
    const { harness, launcher } = await start({ mode: 'autonomous', answer: () => 'call' });
    const { tabId, page } = await openForm(harness, launcher, PASSWORD);
    await harness.call({ action: 'snapshot', tabId });
    expect(harness.requests).toEqual([]);

    const clicked = await harness.call(click(tabId, '1.e3'));
    expect(clicked.status).toBe('ok');
    expect(page.calls).toContain('click e3');
    expect(harness.requests).toHaveLength(1);
    const [request] = harness.requests;
    expect(request?.userOnce).toBe(true);
    expect(request?.action).toBe(SUBMIT_PASSWORD_FORM);
    expect(request?.candidates?.map(({ action, scope }) => ({ action, scope }))).toEqual([
      { action: 'allow', scope: 'call' },
    ]);
  });

  it('表单外的无关链接不出请求', async () => {
    const { harness, launcher } = await start({ mode: 'autonomous' });
    const { tabId, page } = await openForm(harness, launcher, PASSWORD);
    await harness.call({ action: 'snapshot', tabId });
    expect((await harness.call(click(tabId, '1.e4'))).status).toBe('ok');
    expect(page.calls).toContain('click e4');
    expect(harness.requests).toEqual([]);
  });

  it('银行卡表单的说明是支付信息那一句；回车提交同样出请求', async () => {
    const { harness, launcher } = await start({ mode: 'autonomous', answer: () => 'call' });
    const { tabId } = await openForm(harness, launcher, CARD);
    await harness.call({ action: 'snapshot', tabId });
    await harness.call({ action: 'act', tabId, kind: 'press', ref: '1.e1', key: 'Enter' });
    expect(harness.requests.map((request) => request.action)).toEqual([SUBMIT_PAYMENT_FORM]);
  });

  it('标准模式下站点已按本会话允许，敏感提交仍另出一张只能允许一次的卡', async () => {
    const { harness, launcher } = await start({
      answer: (request) => (request.userOnce === true ? 'call' : 'session'),
    });
    const { tabId, page } = await openForm(harness, launcher, PASSWORD);
    await harness.call({ action: 'snapshot', tabId });
    expect(harness.requests).toHaveLength(1);
    await harness.call(click(tabId, '1.e3'));
    expect(harness.requests.map((request) => request.userOnce)).toEqual([undefined, true]);
    expect(page.calls).toContain('click e3');
  });

  it('用户不允许时页面没有收到点击', async () => {
    const { harness, launcher } = await start({ mode: 'autonomous', answer: () => 'deny' });
    const { tabId, page } = await openForm(harness, launcher, PASSWORD);
    await harness.call({ action: 'snapshot', tabId });
    expect((await harness.call(click(tabId, '1.e3'))).status).toBe('rejected');
    expect(page.calls).not.toContain('click e3');
  });

  it('快照后页面加了密码框：执行前复核拒绝、不出请求；重新快照后再点就出请求', async () => {
    const { harness, launcher } = await start({ mode: 'autonomous', answer: () => 'call' });
    const { tabId, page } = await openForm(harness, launcher, PLAIN_FIELD);
    await harness.call({ action: 'snapshot', tabId });
    page.fields.set('e2', PASSWORD);

    const refused = await harness.call(click(tabId, '1.e3'));
    expect(refused.result.output.startsWith('BROWSER_SUBMIT_UNCONFIRMED:')).toBe(true);
    expect(page.calls).not.toContain('click e3');
    expect(harness.requests).toEqual([]);

    await harness.call({ action: 'snapshot', tabId });
    expect((await harness.call(click(tabId, '2.e3'))).status).toBe('ok');
    expect(harness.requests.map((request) => request.userOnce)).toEqual([true]);
    expect(page.calls).toContain('click e3');
  });

  it('取提交事实失败按敏感：出单次放行的请求，不给说明', async () => {
    const { harness, launcher } = await start({ mode: 'autonomous', answer: () => 'call' });
    const { tabId, page } = await openForm(harness, launcher, PLAIN_FIELD);
    page.fields.set('e2', PASSWORD);
    page.submitFactsFailing.add('e4');
    await harness.call({ action: 'snapshot', tabId });
    await harness.call(click(tabId, '1.e4'));
    expect(harness.requests).toHaveLength(1);
    expect(harness.requests[0]?.userOnce).toBe(true);
    expect(harness.requests[0]?.action).toBeUndefined();
  });

  it('会话结束后这个会话的表清掉；关掉的标签页也清掉', async () => {
    const { harness, launcher, sensitive } = await start({ mode: 'autonomous' });
    const { tabId } = await openForm(harness, launcher, PASSWORD);
    await harness.call({ action: 'snapshot', tabId });
    const step = { kind: 'click', ref: '1.e3' } as const;
    expect(sensitive.submitOf(SESSION, tabId, step)).toBe('password');
    sensitive.endSession(SESSION);
    expect(sensitive.submitOf(SESSION, tabId, step)).toBeUndefined();

    await harness.call({ action: 'snapshot', tabId });
    expect(sensitive.submitOf(SESSION, tabId, { kind: 'click', ref: '2.e3' })).toBe('password');
    await harness.call({ action: 'close', tabId });
    expect(sensitive.submitOf(SESSION, tabId, { kind: 'click', ref: '2.e3' })).toBeUndefined();
  });
});
