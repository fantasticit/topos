/**
 * 敏感提交判定的内核这一层：快照时预判出「编号 → 密码或银行卡」的表，动作执行前复核。
 * 浏览器驱动是假的，表单归属与字段事实由用例登记。
 */
import { describe, expect, it } from 'vitest';
import { BrowserKernelError } from '@/kernel/errors.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import type { FieldFacts } from '@/kernel/driver.js';
import { PLAIN_FIELD, fakeLauncher, type FakePage } from '@test/kernel/support/fake-driver.js';

const URL_A = 'http://127.0.0.1:8001/a';
const PASSWORD: FieldFacts = { ...PLAIN_FIELD, type: 'password' };
const CARD: FieldFacts = { ...PLAIN_FIELD, autocomplete: 'cc-number' };
const OTP: FieldFacts = { ...PLAIN_FIELD, autocomplete: 'one-time-code' };

const PAGE = [
  '- textbox "User" [ref=e1]',
  '- textbox "Secret" [ref=e2]',
  '- button "Sign in" [ref=e3]',
  '- link "Help" [ref=e4]',
  '- checkbox "Remember" [ref=e5]',
].join('\n');

async function setup() {
  const launcher = fakeLauncher();
  const kernel = createBrowserKernel({ launch: launcher.launch, pollMs: 1 });
  const { tab } = await kernel.open('s1', URL_A);
  const page = launcher.browser.pages[0] as FakePage;
  page.snapshotText = PAGE;
  page.calls.length = 0;
  return { kernel, tabId: tab.id, page };
}

/** 用户名、第二个字段（种类由用例给）、提交按钮与勾选框同在一张表单里；链接在表单外。 */
function loginForm(page: FakePage, secret: FieldFacts) {
  page.fields.set('e1', PLAIN_FIELD);
  page.fields.set('e2', secret);
  for (const ref of ['e1', 'e2', 'e3', 'e5']) {
    page.forms.set(ref, 'login');
  }
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof BrowserKernelError ? error.code : `unexpected: ${String(error)}`;
  }
  return 'no-error';
}

describe('快照时预判', () => {
  it('密码表单：提交按钮点击与回车、输入框回车都在表里；表单外的链接与勾选框不在', async () => {
    const { kernel, tabId, page } = await setup();
    loginForm(page, PASSWORD);
    const taken = await kernel.snapshot('s1', tabId);
    expect(taken.snapshot?.submits).toEqual({
      '1.e1': { enter: 'password' },
      '1.e2': { enter: 'password' },
      '1.e3': { click: 'password', enter: 'password' },
    });
  });

  it('银行卡表单记银行卡；只有验证码的表单不记', async () => {
    const card = await setup();
    loginForm(card.page, CARD);
    expect((await card.kernel.snapshot('s1', card.tabId)).snapshot?.submits['1.e3']).toEqual({
      click: 'card',
      enter: 'card',
    });
    const otp = await setup();
    loginForm(otp.page, OTP);
    expect((await otp.kernel.snapshot('s1', otp.tabId)).snapshot?.submits).toEqual({});
  });

  it('没有表单的页面上有密码框：按钮与链接的点击一律在表里', async () => {
    const { kernel, tabId, page } = await setup();
    page.fields.set('e2', PASSWORD);
    const submits = (await kernel.snapshot('s1', tabId)).snapshot?.submits;
    expect(submits?.['1.e3']).toEqual({ click: 'password', enter: 'password' });
    expect(submits?.['1.e4']).toEqual({ click: 'password', enter: 'password' });
    expect(submits?.['1.e5']).toBeUndefined();
  });

  it('文档里没有敏感字段时只做一次页面级探测，不逐个取提交事实', async () => {
    const { kernel, tabId, page } = await setup();
    page.fields.set('e1', PLAIN_FIELD);
    page.fields.set('e2', OTP);
    expect((await kernel.snapshot('s1', tabId)).snapshot?.submits).toEqual({});
    expect(page.fieldProbes).toBe(1);
    expect(page.submitFactsCalls).toEqual([]);
  });

  it('取提交事实失败的编号按敏感记「判不出」；页面级探测失败则逐个去取', async () => {
    const { kernel, tabId, page } = await setup();
    page.fieldProbeFailure = new Error('frame detached');
    page.submitFactsFailing.add('e3');
    const submits = (await kernel.snapshot('s1', tabId)).snapshot?.submits;
    expect(submits?.['1.e3']).toEqual({ click: 'unknown', enter: 'unknown' });
    expect(submits?.['1.e4']).toBeUndefined();
    expect(page.submitFactsCalls).toContain('e4');
  });
});

describe('执行前复核', () => {
  it('快照后页面加了密码框：未按敏感放行的点击被拒，页面没有收到点击', async () => {
    const { kernel, tabId, page } = await setup();
    loginForm(page, PLAIN_FIELD);
    const taken = await kernel.snapshot('s1', tabId);
    expect(taken.snapshot?.submits).toEqual({});
    page.fields.set('e2', PASSWORD);
    expect(await codeOf(kernel.act('s1', tabId, { kind: 'click', ref: '1.e3' }))).toBe(
      'BROWSER_SUBMIT_UNCONFIRMED',
    );
    expect(page.calls).not.toContain('click e3');
  });

  it('按敏感放行过的点击照常执行；重新快照后表里有它', async () => {
    const { kernel, tabId, page } = await setup();
    loginForm(page, PLAIN_FIELD);
    await kernel.snapshot('s1', tabId);
    page.fields.set('e2', PASSWORD);
    const again = await kernel.snapshot('s1', tabId);
    expect(again.snapshot?.submits['2.e3']).toEqual({ click: 'password', enter: 'password' });
    await kernel.act(
      's1',
      tabId,
      { kind: 'click', ref: '2.e3' },
      { sensitiveSubmitConfirmed: true },
    );
    expect(page.calls).toContain('click e3');
  });

  it('回车在密码表单的输入框里被拒；Tab 与输入、悬停不复核', async () => {
    const { kernel, tabId, page } = await setup();
    loginForm(page, PLAIN_FIELD);
    await kernel.snapshot('s1', tabId);
    page.fields.set('e2', PASSWORD);
    expect(
      await codeOf(kernel.act('s1', tabId, { kind: 'press', ref: '1.e1', key: 'Enter' })),
    ).toBe('BROWSER_SUBMIT_UNCONFIRMED');
    await kernel.act('s1', tabId, { kind: 'press', ref: '1.e1', key: 'Tab' });
    await kernel.act('s1', tabId, { kind: 'hover', ref: '1.e3' });
    expect(page.calls).toEqual(expect.arrayContaining(['press[Tab] e1', 'hover e3']));
    expect(page.calls).not.toContain('press[Enter] e1');
  });

  it('在提交按钮上按空格等同点击', async () => {
    const { kernel, tabId, page } = await setup();
    loginForm(page, PLAIN_FIELD);
    await kernel.snapshot('s1', tabId);
    page.fields.set('e2', PASSWORD);
    expect(
      await codeOf(kernel.act('s1', tabId, { kind: 'press', ref: '1.e3', key: 'Space' })),
    ).toBe('BROWSER_SUBMIT_UNCONFIRMED');
    expect(page.calls).not.toContain('press[Space] e3');
  });

  it('复核时页面上有敏感字段而取不到元素的提交事实：按敏感拒绝', async () => {
    const { kernel, tabId, page } = await setup();
    await kernel.snapshot('s1', tabId);
    page.fields.set('e2', PASSWORD);
    page.submitFactsFailing.add('e3');
    expect(await codeOf(kernel.act('s1', tabId, { kind: 'click', ref: '1.e3' }))).toBe(
      'BROWSER_SUBMIT_UNCONFIRMED',
    );
    expect(page.calls).not.toContain('click e3');
  });

  it('页面上没有敏感字段时复核只做页面级探测，不取元素的提交事实', async () => {
    const { kernel, tabId, page } = await setup();
    await kernel.snapshot('s1', tabId);
    page.submitFactsFailing.add('e3');
    await kernel.act('s1', tabId, { kind: 'click', ref: '1.e3' });
    expect(page.calls).toContain('click e3');
    expect(page.submitFactsCalls).toEqual([]);
  });

  it('不敏感的点击照常执行，动作后的快照带回新表', async () => {
    const { kernel, tabId, page } = await setup();
    loginForm(page, PLAIN_FIELD);
    await kernel.snapshot('s1', tabId);
    const acted = await kernel.act('s1', tabId, { kind: 'click', ref: '1.e3' }, { snapshot: {} });
    expect(page.calls).toContain('click e3');
    expect(acted.snapshot?.submits).toEqual({});
  });
});
