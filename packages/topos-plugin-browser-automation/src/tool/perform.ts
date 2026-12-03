/**
 * 把一次校验过的调用交给内核，并把内核看到的标签页站点记回 `SessionSites`。
 */
import type { ToolResult } from '@topos/core';
import type { SessionSites } from '../authority/session-sites.js';
import { BrowserKernelError } from '../kernel/errors.js';
import type { BrowserKernel } from '../kernel/types.js';
import type { BrowserInput } from './input.js';
import { readResult, snapshotResult, tabResult, tabsResult } from './result.js';

export interface PerformContext {
  readonly kernel: BrowserKernel;
  readonly sites: SessionSites;
  readonly sessionId: string;
  /** 平台给这次调用的取消信号，原样交给内核。 */
  readonly signal?: AbortSignal | undefined;
}

type InputOf<A extends BrowserInput['action']> = Extract<BrowserInput, { readonly action: A }>;

type Handlers = {
  readonly [A in BrowserInput['action']]: (
    context: PerformContext,
    input: InputOf<A>,
  ) => Promise<ToolResult>;
};

const HANDLERS: Handlers = {
  async open({ kernel, sites, sessionId, signal }, input) {
    const opened = await kernel.open(sessionId, input.url, signal);
    sites.observe(sessionId, opened.tab);
    return tabResult(opened, 'Opened a new tab.');
  },
  async navigate({ kernel, sites, sessionId, signal }, input) {
    const landed = await kernel.navigate(sessionId, input.tabId, input.url, signal);
    sites.observe(sessionId, landed.tab);
    return tabResult(landed, 'Navigated.');
  },
  async tabs({ kernel, sites, sessionId, signal }) {
    const tabs = await kernel.list(sessionId, signal);
    sites.observeAll(sessionId, tabs);
    return tabsResult(tabs);
  },
  async close({ kernel, sites, sessionId, signal }, input) {
    await kernel.closeTab(sessionId, input.tabId, signal);
    sites.forgetTab(sessionId, input.tabId);
    return { ok: true, output: `Closed tab ${input.tabId}.` };
  },
  async snapshot({ kernel, sites, sessionId, signal }, input) {
    const options = input.maxChars === undefined ? {} : { maxChars: input.maxChars };
    const taken = await kernel.snapshot(sessionId, input.tabId, options, signal);
    sites.observe(sessionId, taken.tab);
    return snapshotResult(taken);
  },
  async act({ kernel, sites, sessionId, signal }, input) {
    // 动作之后总是带回一份新快照：模型下一步要用的编号只能来自它。
    const options = { snapshot: {} };
    const acted = await kernel.act(sessionId, input.tabId, input.step, options, signal);
    sites.observe(sessionId, acted.tab);
    return snapshotResult(acted, `Done: ${input.step.kind}.`);
  },
  async read({ kernel, sites, sessionId, signal }, input) {
    const options = {
      ...(input.maxChars === undefined ? {} : { maxChars: input.maxChars }),
      ...(input.offset === undefined ? {} : { offset: input.offset }),
    };
    const content = await kernel.read(sessionId, input.tabId, options, signal);
    sites.observe(sessionId, content.tab);
    return readResult(content);
  },
  async wait({ kernel, sites, sessionId, signal }, input) {
    const options = input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs };
    const waited = await kernel.wait(sessionId, input.tabId, input.condition, options, signal);
    sites.observe(sessionId, waited.tab);
    return tabResult(waited, 'Condition met.');
  },
};

export function performBrowserAction(
  context: PerformContext,
  input: BrowserInput,
): Promise<ToolResult> {
  const handler = HANDLERS[input.action] as (
    context: PerformContext,
    input: BrowserInput,
  ) => Promise<ToolResult>;
  return handler(context, input);
}

/** 内核报错后把登记对齐：标签页没了就忘掉；站点对不上就重新看一遍各标签页在哪。 */
export async function reconcileAfterFailure(
  { kernel, sites, sessionId }: PerformContext,
  input: BrowserInput,
  error: unknown,
): Promise<void> {
  if (!(error instanceof BrowserKernelError) || !('tabId' in input)) {
    return;
  }
  if (error.code === 'BROWSER_TAB_NOT_FOUND') {
    sites.forgetTab(sessionId, input.tabId);
  }
  if (error.code === 'BROWSER_ORIGIN_BLOCKED') {
    sites.observeAll(sessionId, await kernel.list(sessionId).catch(() => []));
  }
}
