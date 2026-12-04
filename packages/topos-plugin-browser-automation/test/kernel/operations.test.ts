import { describe, expect, it } from 'vitest';
import { BrowserKernelError } from '@/kernel/errors.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import type { OriginGate, OriginVisit } from '@/kernel/types.js';
import { PLAIN_FIELD, fakeLauncher, type FakePage } from '@test/kernel/support/fake-driver.js';

const A = 'http://127.0.0.1:8001/a';
const B = 'http://127.0.0.1:8002/b';
const ORIGIN_A = 'http://127.0.0.1:8001';
const ORIGIN_B = 'http://127.0.0.1:8002';

const FORM = [
  '- textbox "User" [ref=e1]: bob',
  '- textbox "Password" [ref=e2]: s3cret',
  '- button "Sign in" [ref=e3]',
  '- combobox "Color" [ref=e4]',
].join('\n');

async function setup(gate?: OriginGate) {
  const launcher = fakeLauncher();
  const kernel = createBrowserKernel({
    launch: launcher.launch,
    pollMs: 1,
    ...(gate === undefined ? {} : { gate }),
  });
  const { tab } = await kernel.open('s1', A);
  const page = launcher.browser.pages[0] as FakePage;
  page.snapshotText = FORM;
  page.calls.length = 0;
  return { launcher, kernel, tabId: tab.id, page };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof BrowserKernelError ? error.code : `unexpected: ${String(error)}`;
  }
  return 'no-error';
}

/** 从快照文本里按名字取对外编号。 */
function refOf(text: string | undefined, name: string): string {
  const match = new RegExp(`"${name}" \\[ref=([^\\]]+)\\]`, 'u').exec(text ?? '');
  if (match?.[1] === undefined) {
    throw new Error(`no ref for ${name}`);
  }
  return match[1];
}

describe('快照与编号', () => {
  it('快照里的编号带快照序号，序号跨标签页全局递增', async () => {
    const { kernel, tabId, launcher } = await setup();
    const first = await kernel.snapshot('s1', tabId);
    const other = await kernel.open('s2', B);
    (launcher.browser.pages[1] as FakePage).snapshotText = FORM;
    const second = await kernel.snapshot('s2', other.tab.id);
    expect(refOf(first.snapshot?.text, 'Sign in')).toBe('1.e3');
    expect(refOf(second.snapshot?.text, 'Sign in')).toBe('2.e3');
    expect(first.tab.origin).toBe(ORIGIN_A);
  });

  it('超过最大字符数时截断并标明，没给出的编号不影响已给出的', async () => {
    const { kernel, tabId, page } = await setup();
    const full = await kernel.snapshot('s1', tabId);
    expect(full.snapshot).toMatchObject({ truncated: false });
    const cut = await kernel.snapshot('s1', tabId, { maxChars: 40 });
    expect(cut.snapshot?.truncated).toBe(true);
    expect(cut.snapshot?.text.length).toBeLessThanOrEqual(40);
    expect(cut.snapshot?.totalChars).toBeGreaterThan(40);
    await kernel.act('s1', tabId, { kind: 'click', ref: refOf(cut.snapshot?.text, 'User') });
    expect(page.calls).toContain('click e1');
  });

  it('主框架导航后旧编号立即报过期，不去碰页面', async () => {
    const { kernel, tabId, page } = await setup();
    const { snapshot } = await kernel.snapshot('s1', tabId);
    const ref = refOf(snapshot?.text, 'Sign in');
    page.land(`${A}?after`);
    page.calls.length = 0;
    expect(await codeOf(kernel.act('s1', tabId, { kind: 'click', ref }))).toBe('BROWSER_REF_STALE');
    expect(page.calls).toEqual([]);
    const again = await kernel.snapshot('s1', tabId);
    await kernel.act('s1', tabId, { kind: 'click', ref: refOf(again.snapshot?.text, 'Sign in') });
    expect(page.calls).toContain('click e3');
  });

  it('重新取快照后上一份快照的编号过期', async () => {
    const { kernel, tabId } = await setup();
    const first = await kernel.snapshot('s1', tabId);
    await kernel.snapshot('s1', tabId);
    expect(
      await codeOf(
        kernel.act('s1', tabId, { kind: 'click', ref: refOf(first.snapshot?.text, 'Sign in') }),
      ),
    ).toBe('BROWSER_REF_STALE');
  });

  it('编号拿到同一会话的另一个标签页用也报过期', async () => {
    const { kernel, tabId, launcher } = await setup();
    const other = await kernel.open('s1', B);
    const otherPage = launcher.browser.pages[1] as FakePage;
    otherPage.snapshotText = FORM;
    const mine = await kernel.snapshot('s1', tabId);
    await kernel.snapshot('s1', other.tab.id);
    otherPage.calls.length = 0;
    expect(
      await codeOf(
        kernel.act('s1', other.tab.id, {
          kind: 'click',
          ref: refOf(mine.snapshot?.text, 'Sign in'),
        }),
      ),
    ).toBe('BROWSER_REF_STALE');
    expect(otherPage.calls).toEqual([]);
  });

  it('取快照途中页面跳走：这份快照的编号不生效', async () => {
    const { kernel, tabId, page } = await setup();
    page.duringSnapshot = () => page.land(`${A}?mid`);
    const { snapshot } = await kernel.snapshot('s1', tabId);
    page.duringSnapshot = undefined;
    expect(
      await codeOf(
        kernel.act('s1', tabId, { kind: 'click', ref: refOf(snapshot?.text, 'Sign in') }),
      ),
    ).toBe('BROWSER_REF_STALE');
  });

  it('敏感字段的值在快照里打码，普通字段的值照常给出', async () => {
    const { kernel, tabId, page } = await setup();
    page.fields.set('e2', { ...PLAIN_FIELD, type: 'password' });
    const { snapshot } = await kernel.snapshot('s1', tabId);
    expect(snapshot?.text).not.toContain('s3cret');
    expect(snapshot?.text).toContain('bob');
    expect(refOf(snapshot?.text, 'Password')).toBe('1.e2');
  });
});

describe('动作', () => {
  it('六种动作按编号落到对应元素上', async () => {
    const { kernel, tabId, page } = await setup();
    const { snapshot } = await kernel.snapshot('s1', tabId);
    const user = refOf(snapshot?.text, 'User');
    const color = refOf(snapshot?.text, 'Color');
    page.calls.length = 0;
    await kernel.act('s1', tabId, { kind: 'click', ref: user });
    await kernel.act('s1', tabId, { kind: 'type', ref: user, text: 'alice' });
    await kernel.act('s1', tabId, { kind: 'press', ref: user, key: 'Enter' });
    await kernel.act('s1', tabId, { kind: 'select', ref: color, values: ['red'] });
    await kernel.act('s1', tabId, { kind: 'hover', ref: color });
    await kernel.act('s1', tabId, { kind: 'scroll', ref: color });
    await kernel.act('s1', tabId, { kind: 'scroll', deltaY: -300 });
    expect(page.calls.filter((one) => one !== 'settle')).toEqual([
      'click e1',
      'fill[alice] e1',
      'press[Enter] e1',
      'select[red] e4',
      'hover e4',
      'scrollIntoView e4',
      'scrollBy -300',
    ]);
  });

  it('每次动作都带回标签页当前的站点；要了后置快照就一并给出新编号', async () => {
    const { kernel, tabId } = await setup();
    const { snapshot } = await kernel.snapshot('s1', tabId);
    const ref = refOf(snapshot?.text, 'Sign in');
    const plain = await kernel.act('s1', tabId, { kind: 'click', ref });
    expect(plain.tab).toMatchObject({ url: A, origin: ORIGIN_A });
    expect(plain.snapshot).toBeUndefined();
    const withSnapshot = await kernel.act('s1', tabId, { kind: 'click', ref }, { snapshot: {} });
    expect(refOf(withSnapshot.snapshot?.text, 'Sign in')).toBe('2.e3');
  });

  it('元素已不在页面上：报动作超时，不冒充成功', async () => {
    const { kernel, tabId, page } = await setup();
    const { snapshot } = await kernel.snapshot('s1', tabId);
    page.missing.add('e3');
    expect(
      await codeOf(
        kernel.act('s1', tabId, { kind: 'click', ref: refOf(snapshot?.text, 'Sign in') }),
      ),
    ).toBe('BROWSER_ACTION_TIMEOUT');
  });

  it('拒绝向密码、验证码、银行卡字段输入文字或按可打印键；功能键与点击不拦', async () => {
    const { kernel, tabId, page } = await setup();
    const { snapshot } = await kernel.snapshot('s1', tabId);
    const ref = refOf(snapshot?.text, 'Password');
    const sensitive = [
      { ...PLAIN_FIELD, type: 'password' },
      { ...PLAIN_FIELD, autocomplete: 'one-time-code' },
      { ...PLAIN_FIELD, autocomplete: 'cc-number' },
    ];
    for (const facts of sensitive) {
      page.fields.set('e2', facts);
      page.calls.length = 0;
      expect(await codeOf(kernel.act('s1', tabId, { kind: 'type', ref, text: 'hunter2' }))).toBe(
        'BROWSER_FIELD_SENSITIVE',
      );
      expect(await codeOf(kernel.act('s1', tabId, { kind: 'press', ref, key: 'h' }))).toBe(
        'BROWSER_FIELD_SENSITIVE',
      );
      expect(page.calls).toEqual([]);
    }
    await kernel.act('s1', tabId, { kind: 'press', ref, key: 'Enter' });
    await kernel.act('s1', tabId, { kind: 'click', ref });
    expect(page.calls.filter((one) => one !== 'settle')).toEqual(['press[Enter] e2', 'click e2']);
    await kernel.act('s1', tabId, {
      kind: 'type',
      ref: refOf(snapshot?.text, 'User'),
      text: 'alice',
    });
    expect(page.calls).toContain('fill[alice] e1');
  });
});

describe('读取与等待', () => {
  it('按偏移与长度分段读可见文字，没读完给出下一段的偏移', async () => {
    const { kernel, tabId, page } = await setup();
    page.text = '0123456789';
    const head = await kernel.read('s1', tabId, { maxChars: 4 });
    expect(head.content).toEqual({ text: '0123', offset: 0, nextOffset: 4, totalChars: 10 });
    const tail = await kernel.read('s1', tabId, { maxChars: 4, offset: 8 });
    expect(tail.content).toEqual({ text: '89', offset: 8, totalChars: 10 });
    expect(await codeOf(kernel.read('s1', tabId, { maxChars: 0 }))).toBe('BROWSER_INPUT_INVALID');
    expect(await codeOf(kernel.read('s1', tabId, { offset: -1 }))).toBe('BROWSER_INPUT_INVALID');
  });

  it('等文字出现：轮询到出现为止', async () => {
    const { kernel, tabId, page } = await setup();
    let reads = 0;
    page.visibleText = async () => (++reads >= 3 ? 'now ready' : 'loading');
    const result = await kernel.wait('s1', tabId, { text: 'ready' });
    expect(reads).toBe(3);
    expect(result.tab.origin).toBe(ORIGIN_A);
  });

  it('等文字消失与等元素出现、消失', async () => {
    const { kernel, tabId, page } = await setup();
    page.text = 'spinner';
    let reads = 0;
    page.visibleText = async () => (++reads >= 2 ? 'done' : 'spinner');
    await kernel.wait('s1', tabId, { text: 'spinner', state: 'hidden' });
    expect(reads).toBe(2);
    const { snapshot } = await kernel.snapshot('s1', tabId);
    const ref = refOf(snapshot?.text, 'Sign in');
    await kernel.wait('s1', tabId, { ref });
    page.hidden.add('e3');
    await kernel.wait('s1', tabId, { ref, state: 'hidden' });
    expect(await codeOf(kernel.wait('s1', tabId, { ref }, { timeoutMs: 5 }))).toBe(
      'BROWSER_WAIT_TIMEOUT',
    );
  });

  it('等不到就按超时失败', async () => {
    const { kernel, tabId, page } = await setup();
    page.text = 'nothing here';
    expect(await codeOf(kernel.wait('s1', tabId, { text: 'ready' }, { timeoutMs: 5 }))).toBe(
      'BROWSER_WAIT_TIMEOUT',
    );
  });
});

describe('站点闸门', () => {
  function recordingGate(allowed: Set<string>) {
    const visits: OriginVisit[] = [];
    const gate: OriginGate = (visit) => {
      visits.push(visit);
      return visit.origin !== null && allowed.has(visit.origin);
    };
    return { visits, gate };
  }

  it('导航发生前先问闸门，不放行就不导航也不开页', async () => {
    const { visits, gate } = recordingGate(new Set([ORIGIN_A]));
    const { kernel, tabId, page, launcher } = await setup(gate);
    expect(visits[0]).toEqual({
      sessionId: 's1',
      tabId: undefined,
      url: A,
      origin: ORIGIN_A,
      phase: 'navigate',
    });
    expect(await codeOf(kernel.navigate('s1', tabId, B))).toBe('BROWSER_ORIGIN_BLOCKED');
    expect(page.calls).toEqual([]);
    expect(await codeOf(kernel.open('s1', B))).toBe('BROWSER_ORIGIN_BLOCKED');
    expect(launcher.browser.pages).toHaveLength(1);
  });

  it('页面自己跳到未放行的站点：内容一律不返回，只告知地址与站点', async () => {
    const { gate } = recordingGate(new Set([ORIGIN_A]));
    const { kernel, tabId, page } = await setup(gate);
    page.text = 'secret words';
    page.pageTitle = 'secret title';
    page.land(B);
    const snapshot = await kernel.snapshot('s1', tabId);
    expect(snapshot).toEqual({ blocked: true, tab: { id: tabId, url: B, origin: ORIGIN_B } });
    const read = await kernel.read('s1', tabId);
    expect(read).toEqual({ blocked: true, tab: { id: tabId, url: B, origin: ORIGIN_B } });
    const waited = await kernel.wait('s1', tabId, { text: 'secret' });
    expect(waited.blocked).toBe(true);
    expect(await kernel.list('s1')).toEqual([{ id: tabId, url: B, origin: ORIGIN_B }]);
    expect(await codeOf(kernel.act('s1', tabId, { kind: 'scroll' }))).toBe(
      'BROWSER_ORIGIN_BLOCKED',
    );
    expect(page.calls).not.toContain('scrollBy 600');
  });

  it('导航被重定向到未放行的站点、或动作把页面带走：结果标明被拦且不带快照', async () => {
    const { gate } = recordingGate(new Set([ORIGIN_A]));
    const { kernel, tabId, page } = await setup(gate);
    page.redirectTo = B;
    const redirected = await kernel.navigate('s1', tabId, `${A}?jump`);
    expect(redirected).toEqual({ blocked: true, tab: { id: tabId, url: B, origin: ORIGIN_B } });
    page.redirectTo = undefined;
    await kernel.navigate('s1', tabId, A);
    const { snapshot } = await kernel.snapshot('s1', tabId);
    const original = page.locator.bind(page);
    page.locator = (raw) => ({
      ...original(raw),
      click: async () => {
        page.land(B);
      },
    });
    const acted = await kernel.act(
      's1',
      tabId,
      { kind: 'click', ref: refOf(snapshot?.text, 'Sign in') },
      { snapshot: {} },
    );
    expect(acted).toEqual({ blocked: true, tab: { id: tabId, url: B, origin: ORIGIN_B } });
  });

  const FRAMED = [
    '- heading "Outer" [ref=e1]',
    '- iframe [ref=e2]:',
    '  - button "Same site" [ref=f1e1]',
    '- iframe [ref=e3]:',
    '  - textbox "Other field" [ref=f2e1]: other value',
    '  - button "Other button" [ref=f2e2]',
  ].join('\n');

  async function framedSetup() {
    const { gate } = recordingGate(new Set([ORIGIN_A]));
    const made = await setup(gate);
    made.page.snapshotText = FRAMED;
    made.page.frameUrls.set('e2', `${ORIGIN_A}/inner`).set('e3', B);
    return made;
  }

  it('内嵌的别站框架：内容不进快照，里面的编号和框架元素本身都不可操作', async () => {
    const { kernel, tabId, page } = await framedSetup();
    const { snapshot } = await kernel.snapshot('s1', tabId);
    expect(snapshot?.text).not.toContain('Other');
    expect(snapshot?.text).not.toContain('other value');
    expect(snapshot?.text).toContain(ORIGIN_B);
    for (const ref of ['1.f2e2', '1.f2e1', '1.e3']) {
      expect(await codeOf(kernel.act('s1', tabId, { kind: 'click', ref }))).toBe(
        'BROWSER_FRAME_BLOCKED',
      );
      expect(await codeOf(kernel.wait('s1', tabId, { ref }))).toBe('BROWSER_FRAME_BLOCKED');
    }
    expect(page.calls.filter((call) => call.startsWith('click'))).toEqual([]);
    // 动作之后带回的快照同样不含它。
    const acted = await kernel.act(
      's1',
      tabId,
      { kind: 'click', ref: refOf(snapshot?.text, 'Same site') },
      { snapshot: {} },
    );
    expect(page.calls).toContain('click f1e1');
    expect(acted.snapshot?.text).not.toContain('Other');
    expect(acted.snapshot?.text).toContain('button "Same site"');
  });

  it('取快照途中有框架换了文档：所有内嵌框架的内容都不给', async () => {
    const { kernel, tabId, page } = await framedSetup();
    // 取的时候那个框架还在别的站点，查地址之前它已经换回本站。
    page.duringSnapshot = () => {
      page.frameNavigationCount += 1;
      page.frameUrls.set('e3', `${ORIGIN_A}/inner`);
    };
    const { snapshot } = await kernel.snapshot('s1', tabId);
    expect(snapshot?.text).not.toContain('Other');
    expect(snapshot?.text).not.toContain('Same site');
    expect(snapshot?.text).toContain('heading "Outer"');
    expect(await codeOf(kernel.act('s1', tabId, { kind: 'click', ref: '1.f2e2' }))).toBe(
      'BROWSER_FRAME_BLOCKED',
    );
  });

  it('放行的站点照常返回内容与标题', async () => {
    const { gate } = recordingGate(new Set([ORIGIN_A]));
    const { kernel, tabId, page } = await setup(gate);
    page.pageTitle = 'welcome';
    page.text = 'hello';
    const read = await kernel.read('s1', tabId);
    expect(read.blocked).toBe(false);
    expect(read.tab.title).toBe('welcome');
    expect(read.content?.text).toBe('hello');
  });
});
