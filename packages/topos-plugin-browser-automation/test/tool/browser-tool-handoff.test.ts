/**
 * 接管动作：经平台的真实分发管线调用工具（见 `test/support/tool-harness.ts`），内核是真的，
 * 浏览器驱动是假的，提问通道是用例给的那一个（装配配置里的 `config.ask`）。
 *
 * 时限不靠真实计时：等待时限的信号由用例注入（`handoffDeadline`），用例自己中止它。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { InputRequest, InputResponder } from '@topos/core';
import { createSessionSites } from '@/authority/session-sites.js';
import { createBrowserDetector } from '@/detect.js';
import {
  HANDOFF_CANCEL_CHOICE,
  HANDOFF_DONE_CHOICE,
  HANDOFF_SURFACE_ID,
  PLUGIN_ID,
  type HandoffPayload,
} from '@/handoff-methods.js';
import { createKernelRegistry } from '@/kernel-registry.js';
import { createBrowserKernel } from '@/kernel/kernel.js';
import { browserToolExtension } from '@/runtime.js';
import { createHandoffBrake } from '@/tool/handoff.js';
import { IDLE_RECYCLE_MS } from '@/kernel/idle-recycle.js';
import {
  deferred,
  fakeLauncher,
  manualTimers,
  type FakePage,
} from '@test/kernel/support/fake-driver.js';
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
const REASON = 'The site asks for a sign-in.';

type Reply = Awaited<ReturnType<InputResponder>>;

const harnesses: ToolHarness[] = [];

afterEach(async () => {
  for (const harness of harnesses.splice(0)) {
    await harness.cleanup();
  }
});

/** 记下每一次提问与它收到的信号；作答由用例按次给出。 */
function channel(
  answer: (request: InputRequest, signal: AbortSignal | undefined) => Promise<Reply>,
) {
  const asked: { request: InputRequest; signal: AbortSignal | undefined }[] = [];
  const ask: InputResponder = async (request, { signal }) => {
    asked.push({ request, signal });
    return answer(request, signal);
  };
  return { ask, asked };
}

/** 等信号中止后才按取消回来，与宿主的提问通道收卡同一做法。 */
function untilAborted(signal: AbortSignal | undefined): Promise<Reply> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve({ outcome: 'cancelled' });
    }
    signal?.addEventListener('abort', () => resolve({ outcome: 'cancelled' }), { once: true });
  });
}

/** 一套共用的假浏览器、登记与刹车；同一套上可以起多次运行，都在同一个会话里。 */
function world(timers = manualTimers()) {
  const launcher = fakeLauncher();
  const deadline = { controller: new AbortController() };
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
    brake: createHandoffBrake(),
    handoffDeadline: () => deadline.controller.signal,
    createKernel: ({ gate }) =>
      createBrowserKernel({
        launch: launcher.launch,
        pollMs: 1,
        timers,
        ...(gate === undefined ? {} : { gate }),
      }),
  });
  const run = async (options: Omit<HarnessOptions, 'extension'> = {}) => {
    const harness = await startToolHarness({ extension, mode: 'autonomous', ...options });
    harnesses.push(harness);
    return harness;
  };
  return { launcher, deadline, timers, run };
}

async function openPage(
  harness: ToolHarness,
  launcher: ReturnType<typeof fakeLauncher>,
): Promise<{ tabId: string; page: FakePage }> {
  const tabId = tabIdOf(await harness.call({ action: 'open', url: `${SITE_A}/login` }));
  const page = launcher.browser.pages.at(-1);
  if (page === undefined) {
    throw new Error('no page');
  }
  page.snapshotText = '- textbox "user" [ref=e1]';
  return { tabId, page };
}

const handoff = (tabId: string) => ({ action: 'handoff', tabId, reason: REASON });

describe('接管：提问通道答复', () => {
  it('答「已完成」→ 成功并带回一份新快照；请求指向本插件的接管卡，带站点与原因', async () => {
    const { launcher, run } = world();
    const current: { page?: FakePage } = {};
    const { ask, asked } = channel(async () => {
      // 用户在浏览器里登录完成：页面换了内容。
      if (current.page !== undefined) {
        current.page.snapshotText = '- heading "after-sign-in" [ref=e9]';
      }
      return { outcome: 'answered', choiceId: HANDOFF_DONE_CHOICE };
    });
    const harness = await run({ ask });
    const opened = await openPage(harness, launcher);
    current.page = opened.page;

    const outcome = await harness.call(handoff(opened.tabId));

    expect(outcome.status).toBe('ok');
    expect(outcome.result.output).toContain('after-sign-in');
    expect(asked).toHaveLength(1);
    const request = asked[0]!.request;
    expect(request.configuration).toMatchObject({
      pluginId: PLUGIN_ID,
      surfaceId: HANDOFF_SURFACE_ID,
    });
    const payload = request.configuration?.payload as HandoffPayload;
    expect(payload).toMatchObject({ tabId: opened.tabId, site: SITE_A, reason: REASON });
    expect(typeof payload.sessionId).toBe('string');
    expect(request.choices?.map((choice) => choice.id)).toEqual([
      HANDOFF_DONE_CHOICE,
      HANDOFF_CANCEL_CHOICE,
    ]);
    expect(request.allowCustom).toBe(false);
  });

  it('答「取消」→ 失败且自报取消，结局记取消', async () => {
    const { launcher, run } = world();
    const { ask } = channel(async () => ({ outcome: 'answered', choiceId: HANDOFF_CANCEL_CHOICE }));
    const harness = await run({ ask });
    const { tabId } = await openPage(harness, launcher);

    const outcome = await harness.call(handoff(tabId));

    expect(outcome.status).toBe('cancelled');
    expect(outcome.result.ok).toBe(false);
    expect(outcome.result.cancelled).toBe(true);
    expect(outcome.result.output.startsWith('BROWSER_HANDOFF_CANCELLED:')).toBe(true);
  });

  it('通道回取消（不是超时、不是运行中止）同样按用户取消', async () => {
    const { launcher, run } = world();
    const { ask } = channel(async () => ({ outcome: 'cancelled' }));
    const harness = await run({ ask });
    const { tabId } = await openPage(harness, launcher);

    const outcome = await harness.call(handoff(tabId));

    expect(outcome.status).toBe('cancelled');
    expect(outcome.result.cancelled).toBe(true);
  });

  it('到时限 → 失败、不自报取消，通道收到的信号已中止', async () => {
    const { launcher, deadline, run } = world();
    const { ask, asked } = channel(async (_request, signal) => {
      deadline.controller.abort();
      return untilAborted(signal);
    });
    const harness = await run({ ask });
    const { tabId } = await openPage(harness, launcher);

    const outcome = await harness.call(handoff(tabId));

    expect(outcome.status).toBe('error');
    expect(outcome.result.cancelled).toBeUndefined();
    expect(outcome.result.code).toBe('timeout');
    expect(outcome.result.output.startsWith('BROWSER_HANDOFF_TIMEOUT:')).toBe(true);
    expect(asked[0]?.signal?.aborted).toBe(true);
  });

  it('通道回不可用 → 失败，不自报取消', async () => {
    const { launcher, run } = world();
    const { ask } = channel(async () => ({ outcome: 'unavailable' }));
    const harness = await run({ ask });
    const { tabId } = await openPage(harness, launcher);

    const outcome = await harness.call(handoff(tabId));

    expect(outcome.status).toBe('error');
    expect(outcome.result.cancelled).toBeUndefined();
    expect(outcome.result.output.startsWith('BROWSER_HANDOFF_UNAVAILABLE:')).toBe(true);
  });

  it('这次装配没有提问通道 → 失败，同一个错误码', async () => {
    const { launcher, run } = world();
    const harness = await run();
    const { tabId } = await openPage(harness, launcher);

    const outcome = await harness.call(handoff(tabId));

    expect(outcome.status).toBe('error');
    expect(outcome.result.output.startsWith('BROWSER_HANDOFF_UNAVAILABLE:')).toBe(true);
  });

  it('运行中止 → 交给通道的信号随之中止，结果不自报取消', async () => {
    const { launcher, run } = world();
    const { ask, asked } = channel(async (_request, signal) => untilAborted(signal));
    const harness = await run({ ask });
    const { tabId } = await openPage(harness, launcher);
    const stop = new AbortController();

    const pending = harness.execute(handoff(tabId), stop.signal);
    await expect.poll(() => asked.length).toBe(1);
    expect(asked[0]?.signal?.aborted).toBe(false);
    stop.abort();
    const result = await pending;

    expect(asked[0]?.signal?.aborted).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.cancelled).toBeUndefined();
  });
});

describe('接管：等待与之后', () => {
  it('等待期间同一会话的另一个调用照常完成', async () => {
    const { launcher, run } = world();
    const answer = deferred();
    const { ask, asked } = channel(async () => {
      await answer.promise;
      return { outcome: 'answered', choiceId: HANDOFF_DONE_CHOICE };
    });
    const harness = await run({ ask });
    const { tabId } = await openPage(harness, launcher);

    const waiting = harness.execute(handoff(tabId), new AbortController().signal);
    await expect.poll(() => asked.length).toBe(1);
    let read = false;
    const reading = harness.execute({ action: 'read', tabId }, new AbortController().signal);
    void reading.then(() => {
      read = true;
    });
    await expect.poll(() => read, { timeout: 2_000 }).toBe(true);
    expect((await reading).ok).toBe(true);

    answer.release();
    expect((await waiting).ok).toBe(true);
  });

  it('等待期间浏览器不被空闲回收（用户正在里面操作）', async () => {
    const { launcher, timers, run } = world();
    const answer = deferred();
    const { ask, asked } = channel(async () => {
      await answer.promise;
      return { outcome: 'answered', choiceId: HANDOFF_DONE_CHOICE };
    });
    const harness = await run({ ask });
    const { tabId } = await openPage(harness, launcher);

    const waiting = harness.execute(handoff(tabId), new AbortController().signal);
    await expect.poll(() => asked.length).toBe(1);
    timers.advance(IDLE_RECYCLE_MS * 2);
    expect(launcher.browser.closeCalls).toBe(0);

    answer.release();
    expect((await waiting).ok).toBe(true);
  });

  it('完成后页面在别的站点 → 不返回页面内容', async () => {
    const { launcher, run } = world();
    const current: { page?: FakePage } = {};
    const { ask } = channel(async () => {
      if (current.page !== undefined) {
        current.page.land(`${SITE_B}/home`);
        current.page.snapshotText = '- heading "elsewhere-content" [ref=e2]';
      }
      return { outcome: 'answered', choiceId: HANDOFF_DONE_CHOICE };
    });
    const harness = await run({ ask });
    const opened = await openPage(harness, launcher);
    current.page = opened.page;

    const outcome = await harness.call(handoff(opened.tabId));

    expect(outcome.result.output).toContain('BROWSER_ORIGIN_UNAPPROVED');
    expect(outcome.result.output).not.toContain('elsewhere-content');
  });

  it('用户取消后立刻再发起 → 不出卡；该标签页有过一次别的成功调用后再发起才出卡', async () => {
    const { launcher, run } = world();
    const { ask, asked } = channel(async () => ({
      outcome: 'answered',
      choiceId: HANDOFF_CANCEL_CHOICE,
    }));
    const harness = await run({ ask });
    const { tabId } = await openPage(harness, launcher);

    expect((await harness.call(handoff(tabId))).status).toBe('cancelled');
    const again = await harness.call(handoff(tabId));

    expect(asked).toHaveLength(1);
    expect(again.status).toBe('error');
    expect(again.result.cancelled).toBeUndefined();
    expect(again.result.output.startsWith('BROWSER_HANDOFF_DECLINED:')).toBe(true);

    expect((await harness.call({ action: 'snapshot', tabId })).status).toBe('ok');
    await harness.call(handoff(tabId));
    expect(asked).toHaveLength(2);
  });

  it('超时之后再发起照常出卡（刹车只认用户取消）', async () => {
    const { launcher, deadline, run } = world();
    const { ask, asked } = channel(async (_request, signal) => {
      deadline.controller.abort();
      return untilAborted(signal);
    });
    const harness = await run({ ask });
    const { tabId } = await openPage(harness, launcher);

    await harness.call(handoff(tabId));
    deadline.controller = new AbortController();
    await harness.call(handoff(tabId));

    expect(asked).toHaveLength(2);
  });

  it('只读沙箱下照常出卡（动手的是用户）', async () => {
    const { launcher, run } = world();
    const { ask, asked } = channel(async () => ({
      outcome: 'answered',
      choiceId: HANDOFF_DONE_CHOICE,
    }));
    const writer = await run();
    const { tabId } = await openPage(writer, launcher);
    const harness = await run({ ask, sandbox: 'read-only' });

    const outcome = await harness.call(handoff(tabId));

    expect(asked).toHaveLength(1);
    expect(outcome.status).toBe('ok');
  });

  it('入参：原因必填且有上限', async () => {
    const { launcher, run } = world();
    const harness = await run();
    const { tabId } = await openPage(harness, launcher);

    const missing = await harness.call({ action: 'handoff', tabId });
    const long = await harness.call({ action: 'handoff', tabId, reason: 'x'.repeat(201) });

    expect(missing.result.output.startsWith('BROWSER_INPUT_INVALID:')).toBe(true);
    expect(long.result.output.startsWith('BROWSER_INPUT_INVALID:')).toBe(true);
  });
});
