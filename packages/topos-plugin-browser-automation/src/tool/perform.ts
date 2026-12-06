/**
 * 把一次校验过的调用交给内核，并把内核看到的标签页站点记回 `SessionSites`、把快照带回的
 * 敏感提交预判记进 `SensitiveRefs`。
 */
import type { BlobStore, ToolResult } from '@topos/core';
import type { SensitiveRefs } from '../authority/sensitive-refs.js';
import type { SessionSites } from '../authority/session-sites.js';
import { BrowserKernelError } from '../kernel/errors.js';
import type { BrowserKernel, SnapshotResult } from '../kernel/types.js';
import type { BrowserInput } from './input.js';
import {
  browserFailure,
  readResult,
  screenshotResult,
  snapshotResult,
  tabResult,
  tabsResult,
} from './result.js';

export interface PerformContext {
  readonly kernel: BrowserKernel;
  readonly sites: SessionSites;
  readonly sensitive: SensitiveRefs;
  readonly sessionId: string;
  /** 平台给这次调用的取消信号，原样交给内核。 */
  readonly signal?: AbortSignal | undefined;
  /** 截图的字节写进这里，结果只带定位符。 */
  readonly blobs: BlobStore;
  /** 本次运行的主模型收图（平台的 `ToolContext.imageInput`）；不收时不截图。 */
  readonly imageInput: boolean;
}

/** 交给内核执行的那些调用；接管在工具层等用户，见 `handoff.ts`。 */
export type PerformedInput = Exclude<BrowserInput, { readonly action: 'handoff' }>;

type InputOf<A extends PerformedInput['action']> = Extract<PerformedInput, { readonly action: A }>;

/** 记下快照带回的站点与敏感提交预判；没有带回快照（站点被拦）时清掉旧表，旧编号本已失效。 */
function observeSnapshot(
  { sites, sensitive, sessionId }: PerformContext,
  result: SnapshotResult,
): void {
  sites.observe(sessionId, result.tab);
  sensitive.record(sessionId, result.tab.id, result.snapshot?.submits ?? {});
}

/** 取一份快照并记下；`done` 是结果最前那一句回执。 */
async function takeSnapshot(
  context: PerformContext,
  tabId: string,
  maxChars: number | undefined,
  done?: string,
): Promise<ToolResult> {
  const { kernel, sessionId, signal } = context;
  const options = maxChars === undefined ? {} : { maxChars };
  const taken = await kernel.snapshot(sessionId, tabId, options, signal);
  observeSnapshot(context, taken);
  return snapshotResult(taken, done);
}

/** 用户在接管卡上说做完了：取一份新快照交回，提醒模型这只是用户的说法。 */
export function confirmHandoff(context: PerformContext, tabId: string): Promise<ToolResult> {
  return takeSnapshot(
    context,
    tabId,
    undefined,
    'The user says the step in the browser is done. Check the page below before continuing.',
  );
}

type Handlers = {
  readonly [A in PerformedInput['action']]: (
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
  async close({ kernel, sites, sensitive, sessionId, signal }, input) {
    await kernel.closeTab(sessionId, input.tabId, signal);
    sites.forgetTab(sessionId, input.tabId);
    sensitive.forgetTab(sessionId, input.tabId);
    return { ok: true, output: `Closed tab ${input.tabId}.` };
  },
  snapshot: (context, input) => takeSnapshot(context, input.tabId, input.maxChars),
  async act(context, input) {
    const { kernel, sensitive, sessionId, signal } = context;
    // 动作之后总是带回一份新快照：模型下一步要用的编号只能来自它。审批时安全声明查的是同一张
    // 表：查得到，平台就已要求用户当场单次放行，这里据此告诉内核这次按敏感提交放行过。
    const options = {
      snapshot: {},
      sensitiveSubmitConfirmed:
        sensitive.submitOf(sessionId, input.tabId, input.step) !== undefined,
    };
    const acted = await kernel.act(sessionId, input.tabId, input.step, options, signal);
    observeSnapshot(context, acted);
    return snapshotResult(acted, `Done: ${input.step.kind}.`);
  },
  async upload(context, input) {
    // `path` 已由工具层落到工作区内的真实文件；审批时已要求用户当场单次放行。
    const { kernel, sessionId, signal } = context;
    const step = { kind: 'upload', ref: input.ref, file: input.path } as const;
    const acted = await kernel.act(sessionId, input.tabId, step, { snapshot: {} }, signal);
    observeSnapshot(context, acted);
    return snapshotResult(acted, 'Done: upload.');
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
  async screenshot({ kernel, sites, sessionId, signal, blobs, imageInput }, input) {
    // 主模型不收图时附件不会随请求发出，截了也看不到；明确拒绝，模型改用快照或读取。
    if (!imageInput) {
      return browserFailure('BROWSER_IMAGE_UNSUPPORTED');
    }
    const shot = await kernel.screenshot(sessionId, input.tabId, signal);
    sites.observe(sessionId, shot.tab);
    return screenshotResult(shot, blobs);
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
  input: PerformedInput,
): Promise<ToolResult> {
  const handler = HANDLERS[input.action] as (
    context: PerformContext,
    input: PerformedInput,
  ) => Promise<ToolResult>;
  return handler(context, input);
}

/** 内核报错后把登记对齐：标签页没了就忘掉；站点对不上就重新看一遍各标签页在哪。 */
export async function reconcileAfterFailure(
  { kernel, sites, sensitive, sessionId }: PerformContext,
  input: BrowserInput,
  error: unknown,
): Promise<void> {
  if (!(error instanceof BrowserKernelError) || !('tabId' in input)) {
    return;
  }
  if (error.code === 'BROWSER_TAB_NOT_FOUND') {
    sites.forgetTab(sessionId, input.tabId);
    sensitive.forgetTab(sessionId, input.tabId);
  }
  if (error.code === 'BROWSER_ORIGIN_BLOCKED') {
    sites.observeAll(sessionId, await kernel.list(sessionId).catch(() => []));
  }
}
