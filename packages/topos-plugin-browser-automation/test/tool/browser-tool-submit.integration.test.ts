/**
 * 敏感提交判定的真实浏览器集成测试：模型的工具调用经平台分发管线与审批闸门到本插件的工具，
 * 再到本机的 Chrome / Chromium 与本机静态站点（页面见 `test/kernel/support/submit-pages.ts`）。
 * 一律在自主审批模式下跑：站点访问不出卡，出的卡只可能是敏感提交那一张。
 * 本机找不到浏览器时整组跳过并打印原因。
 */
import { homedir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createSensitiveRefs } from '@/authority/sensitive-refs.js';
import { createSessionSites } from '@/authority/session-sites.js';
import { SUBMIT_PASSWORD_FORM, SUBMIT_PAYMENT_FORM } from '@/copy.js';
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
  type CardAnswer,
  type ToolHarness,
} from '@test/support/tool-harness.js';

const located = locateBrowser({
  platform: process.platform,
  env: process.env,
  homedir: homedir(),
  isExecutable: isExecutableFile,
});
if (located.kind !== 'found') {
  console.warn('跳过敏感提交的真实浏览器集成测试：本机没有找到 Chrome 或 Chromium。');
}

describe.skipIf(located.kind !== 'found')('真实浏览器上的敏感提交', { timeout: 120_000 }, () => {
  let site: StaticSite;
  /** 本条用例起过的每一套：各自一个浏览器，用例结束时逐个关掉并核对没有残留进程。 */
  const started: { harness: ToolHarness; kernels: ReturnType<typeof createKernelRegistry> }[] = [];

  beforeAll(async () => {
    site = await startStaticSite();
  });
  afterAll(async () => {
    await site.close();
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

  /** 打开一页并取快照；卡一律按「允许一次」答，除非用例另给。 */
  const openPage = async (pathname: string, answer: CardAnswer = 'call') => {
    const kernels = createKernelRegistry();
    const harness = await startToolHarness({
      extension: browserToolExtension({
        policies: fixedSitePolicies('every-site'),
        kernels,
        sites: createSessionSites(),
        sensitive: createSensitiveRefs(),
      }),
      mode: 'autonomous',
      answer: () => answer,
    });
    started.push({ harness, kernels });
    const tools = harness;
    const tabId = tabIdOf(await tools.call({ action: 'open', url: `${site.base}${pathname}` }));
    const snapshot = await tools.call({ action: 'snapshot', tabId });
    const act = (kind: string, name: string, extra: Record<string, unknown> = {}) =>
      tools.call({ action: 'act', tabId, kind, ref: refOf(snapshot, name), ...extra });
    const text = async () => (await tools.call({ action: 'read', tabId })).result.output;
    return { tools, tabId, snapshot, act, text };
  };

  it('密码表单：提交按钮出单次放行的请求、说明是密码那一句；无关链接不出', async () => {
    const { tools, act, text } = await openPage('/login');
    expect((await act('click', 'Sign in')).status).toBe('ok');
    expect(tools.requests).toHaveLength(1);
    expect(tools.requests[0]?.userOnce).toBe(true);
    expect(tools.requests[0]?.action).toBe(SUBMIT_PASSWORD_FORM);
    expect(await text()).toContain('submitted:login');

    const fresh = await openPage('/login');
    expect((await fresh.act('click', 'Help')).status).toBe('ok');
    expect(fresh.tools.requests).toEqual([]);
  });

  it('密码框里按回车（隐式提交）出请求；不允许时表单没有提交', async () => {
    const { tools, act, text } = await openPage('/login', 'deny');
    expect((await act('press', 'Password', { key: 'Enter' })).status).toBe('rejected');
    expect(tools.requests.map((request) => request.action)).toEqual([SUBMIT_PASSWORD_FORM]);
    expect(await text()).not.toContain('submitted:login');
  });

  it('银行卡表单的说明是支付信息那一句', async () => {
    const { tools, act, text } = await openPage('/pay');
    await act('click', 'Pay now');
    expect(tools.requests.map((request) => request.action)).toEqual([SUBMIT_PAYMENT_FORM]);
    expect(await text()).toContain('submitted:pay');
  });

  it('没有表单的页面上有密码框：按钮的点击出请求', async () => {
    const { tools, act, text } = await openPage('/formless');
    await act('click', 'Sign in');
    expect(tools.requests.map((request) => request.userOnce)).toEqual([true]);
    expect(await text()).toContain('clicked:formless');
  });

  it('只有验证码字段的表单不出请求', async () => {
    const { tools, act, text } = await openPage('/otp');
    expect((await act('click', 'Verify')).status).toBe('ok');
    expect(tools.requests).toEqual([]);
    expect(await text()).toContain('submitted:otp');
  });

  it('密码框在表单内的开放影子树里：提交按钮出请求', async () => {
    const { tools, act } = await openPage('/shadow');
    await act('click', 'Sign in');
    expect(tools.requests.map((request) => request.action)).toEqual([SUBMIT_PASSWORD_FORM]);
  });

  it('靠 form 属性归到表单的密码框：归属那张表单的按钮出请求，别的按钮不出', async () => {
    const other = await openPage('/form-attr');
    await other.act('click', 'Other');
    expect(other.tools.requests).toEqual([]);
    const { tools, act } = await openPage('/form-attr');
    await act('click', 'Sign in');
    expect(tools.requests.map((request) => request.action)).toEqual([SUBMIT_PASSWORD_FORM]);
  });

  it('快照后页面脚本加了密码框：点击被复核拒绝、页面没有收到；重新快照后出请求', async () => {
    const { tools, tabId, act, text } = await openPage('/late');
    site.raiseFlag();
    expect((await tools.call({ action: 'wait', tabId, text: 'ready' })).status).toBe('ok');

    const refused = await act('click', 'Continue');
    expect(refused.result.output.startsWith('BROWSER_SUBMIT_UNCONFIRMED:')).toBe(true);
    expect(tools.requests).toEqual([]);
    expect(await text()).not.toContain('submitted:late');

    const again = await tools.call({ action: 'snapshot', tabId });
    const clicked = await tools.call({
      action: 'act',
      tabId,
      kind: 'click',
      ref: refOf(again, 'Continue'),
    });
    expect(clicked.status).toBe('ok');
    expect(tools.requests.map((request) => request.userOnce)).toEqual([true]);
    expect(await text()).toContain('submitted:late');
  });
});
