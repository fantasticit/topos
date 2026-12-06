/**
 * 作用在单个标签页上的操作：导航、快照、动作、读取、等待。
 *
 * 归属校验与排队在 `kernel.ts`，这里拿到的已经是本会话自己的标签页。每个操作都以
 * `viewOf` 收尾：带回标签页当前的地址与站点，并让站点闸门决定内容给不给。
 */
import { DriverTimeoutError, type DriverLocator } from './driver.js';
import { BrowserKernelError, detailOf, throwIfCancelled } from './errors.js';
import { withholdForeignFrames, type FrameFilterResult } from './frame-filter.js';
import { httpOriginOf, requireHttpUrl } from './origin.js';
import { resolveRef, type RefClock } from './refs.js';
import { classifySensitiveField, isPrintableKey } from './sensitive.js';
import { maskFieldValues, rewriteRefs, truncateText, valuedFieldRefs } from './snapshot-text.js';
import { refuseUnconfirmedSubmit, submitRisksOf, submitRolesOf } from './submit-risk.js';
import type { Tab } from './tab-registry.js';
import type {
  ActOptions,
  BrowserAction,
  OriginGate,
  ReadOptions,
  ReadResult,
  ScreenshotResult,
  SnapshotContent,
  SnapshotOptions,
  SnapshotResult,
  TabResult,
  WaitCondition,
  WaitOptions,
} from './types.js';

export interface OperationContext {
  readonly gate: OriginGate;
  readonly clock: RefClock;
  readonly actionTimeoutMs: number;
  readonly navigationTimeoutMs: number;
  readonly settleTimeoutMs: number;
  readonly pollMs: number;
  /**
   * 这一次调用的取消信号。调用方在信号中止时已经拿到取消结果（见 `serial-queue.ts`），
   * 这里的检查点管的是还在跑的那一半：下一步是碰页面的就不再做，尽早把会话队列让出来。
   * 已经交给浏览器的那一步撤不回来，等它自己落地或超时。
   */
  readonly signal?: AbortSignal | undefined;
}

const SNAPSHOT_DEFAULT_CHARS = 4_000;
const READ_DEFAULT_CHARS = 8_000;
const READ_MAX_CHARS = 20_000;
const WAIT_DEFAULT_MS = 10_000;
const WAIT_MAX_MS = 30_000;
const SCROLL_DEFAULT_DELTA = 600;

function intOf(value: number | undefined, fallback: number, min: number): number {
  const picked = value ?? fallback;
  if (!Number.isSafeInteger(picked) || picked < min) {
    throw new BrowserKernelError('BROWSER_INPUT_INVALID');
  }
  return picked;
}

/** 标签页的当前视图，以及站点闸门对「返回它的内容」的裁决。 */
export async function viewOf(context: OperationContext, tab: Tab): Promise<TabResult> {
  const url = tab.page.url();
  const origin = httpOriginOf(url);
  const allowed = await context.gate({
    sessionId: tab.sessionId,
    tabId: tab.id,
    url,
    origin,
    phase: 'content',
  });
  if (!allowed) {
    return { tab: { id: tab.id, url, origin }, blocked: true };
  }
  const title = await tab.page.title().catch(() => '');
  return { tab: { id: tab.id, url, origin, title }, blocked: false };
}

/** 导航前先问闸门；不放行就不导航。返回归一后的地址。 */
export async function admitNavigation(
  context: OperationContext,
  sessionId: string,
  tabId: string | undefined,
  url: string,
): Promise<string> {
  const target = requireHttpUrl(url);
  const allowed = await context.gate({
    sessionId,
    tabId,
    url: target,
    origin: httpOriginOf(target),
    phase: 'navigate',
  });
  if (!allowed) {
    throw new BrowserKernelError('BROWSER_ORIGIN_BLOCKED');
  }
  return target;
}

export async function navigateTab(
  context: OperationContext,
  tab: Tab,
  url: string,
): Promise<TabResult> {
  const target = await admitNavigation(context, tab.sessionId, tab.id, url);
  throwIfCancelled(context.signal);
  try {
    await tab.page.goto(target, context.navigationTimeoutMs);
  } catch (error) {
    throw new BrowserKernelError('BROWSER_NAVIGATION_FAILED', detailOf(error));
  }
  // 重定向可能把页面带到别的站点，所以落地之后再裁决一次。
  return viewOf(context, tab);
}

/**
 * 取原始快照，并拿掉不属于顶层页面那个站点的内嵌框架（见 `frame-filter.ts`）。闸门放行的
 * 只是顶层页面的站点，框架里是别的站点的内容。
 */
async function captureOwnSite(context: OperationContext, tab: Tab): Promise<FrameFilterResult> {
  const origin = httpOriginOf(tab.page.url());
  const frameNavigations = tab.page.frameNavigations();
  let raw: string;
  try {
    raw = await tab.page.ariaSnapshot();
  } catch (error) {
    throw new BrowserKernelError('BROWSER_ACTION_FAILED', detailOf(error));
  }
  const filtered = await withholdForeignFrames(raw, origin, (rawRef) =>
    tab.page.locator(rawRef).frameUrl(context.actionTimeoutMs),
  );
  if (tab.page.frameNavigations() === frameNavigations) {
    return filtered;
  }
  // 取的过程中有框架换了文档：查到的地址未必是快照里那份内容的地址，所有框架都不给。
  return withholdForeignFrames(raw, origin, async () => undefined);
}

/** 取快照、发新代次、给敏感字段的值打码。不做闸门裁决，由调用方负责。 */
async function capture(
  context: OperationContext,
  tab: Tab,
  options: SnapshotOptions,
): Promise<SnapshotContent> {
  const maxChars = intOf(options.maxChars, SNAPSHOT_DEFAULT_CHARS, 1);
  throwIfCancelled(context.signal);
  const navigations = tab.navigations;
  const own = await captureOwnSite(context, tab);
  const seq = context.clock.next();
  const rewritten = rewriteRefs(own.text, seq);
  const submitRoles = submitRolesOf(own.text);
  // 取到一半页面跳走了：这份快照描述的已经不是当前页面，它的编号不能生效。
  tab.refs =
    tab.navigations === navigations
      ? { seq, refs: rewritten.refs, withheld: own.withheld, submitRoles }
      : undefined;
  const sensitive = new Set<string>();
  for (const ref of valuedFieldRefs(rewritten.text)) {
    const rawRef = ref.slice(ref.indexOf('.') + 1);
    // 判不出来（元素已经不在等）时按敏感处理：宁可多打码。
    const kind = await tab.page
      .locator(rawRef)
      .facts(context.actionTimeoutMs)
      .then(classifySensitiveField, () => 'unknown' as const);
    if (kind !== undefined) {
      sensitive.add(ref);
    }
  }
  // 编号没有生效时不必预判：用它们的动作一律报过期。
  const submits =
    tab.refs === undefined
      ? {}
      : await submitRisksOf(tab.page, seq, submitRoles, context.actionTimeoutMs);
  return { ...truncateText(maskFieldValues(rewritten.text, sensitive), maxChars), submits };
}

export async function snapshotTab(
  context: OperationContext,
  tab: Tab,
  options: SnapshotOptions = {},
): Promise<SnapshotResult> {
  const before = await viewOf(context, tab);
  if (before.blocked) {
    return before;
  }
  const snapshot = await capture(context, tab, options);
  // 取的过程中页面可能已经换了站点，交出之前再裁决一次。
  const after = await viewOf(context, tab);
  return after.blocked ? after : { ...after, snapshot };
}

/** 密码、验证码、银行卡字段：不代填，也不替它按可打印的键。 */
async function refuseSensitiveInput(
  context: OperationContext,
  locator: DriverLocator,
  action: BrowserAction,
): Promise<void> {
  const typing = action.kind === 'type' || (action.kind === 'press' && isPrintableKey(action.key));
  if (!typing) {
    return;
  }
  let kind: ReturnType<typeof classifySensitiveField>;
  try {
    kind = classifySensitiveField(await locator.facts(context.actionTimeoutMs));
  } catch (error) {
    throw actionError(error);
  }
  if (kind !== undefined) {
    throw new BrowserKernelError('BROWSER_FIELD_SENSITIVE', kind);
  }
}

/**
 * 上传只认文件输入框本身。点了才弹选择器的按钮、包着输入框的标签都不算：驱动库对它们的处理
 * 没有核实过，不替模型猜真正的输入框是哪一个。
 */
async function requireFileInput(
  context: OperationContext,
  locator: DriverLocator,
  action: BrowserAction,
): Promise<void> {
  if (action.kind !== 'upload') {
    return;
  }
  let facts: Awaited<ReturnType<DriverLocator['facts']>>;
  try {
    facts = await locator.facts(context.actionTimeoutMs);
  } catch (error) {
    throw actionError(error);
  }
  if (facts.tag !== 'input' || facts.type.toLowerCase() !== 'file') {
    throw new BrowserKernelError('BROWSER_NOT_FILE_INPUT', `${facts.tag}[type=${facts.type}]`);
  }
}

function actionError(error: unknown): BrowserKernelError {
  if (error instanceof BrowserKernelError) {
    return error;
  }
  return new BrowserKernelError(
    error instanceof DriverTimeoutError ? 'BROWSER_ACTION_TIMEOUT' : 'BROWSER_ACTION_FAILED',
    detailOf(error),
  );
}

function perform(locator: DriverLocator, action: BrowserAction, timeoutMs: number): Promise<void> {
  switch (action.kind) {
    case 'click':
      return locator.click(timeoutMs);
    case 'type':
      return locator.fill(action.text, timeoutMs);
    case 'press':
      return locator.press(action.key, timeoutMs);
    case 'select':
      return locator.select(action.values, timeoutMs);
    case 'hover':
      return locator.hover(timeoutMs);
    case 'scroll':
      return locator.scrollIntoView(timeoutMs);
    case 'upload':
      return locator.setFiles([action.file], timeoutMs);
  }
}

export async function actOnTab(
  context: OperationContext,
  tab: Tab,
  action: BrowserAction,
  options: ActOptions = {},
): Promise<SnapshotResult> {
  if ((await viewOf(context, tab)).blocked) {
    throw new BrowserKernelError('BROWSER_ORIGIN_BLOCKED');
  }
  const ref = action.ref;
  if (ref === undefined) {
    // 只有整页滚动不带编号。
    const deltaY = (action.kind === 'scroll' ? action.deltaY : undefined) ?? SCROLL_DEFAULT_DELTA;
    if (!Number.isFinite(deltaY)) {
      throw new BrowserKernelError('BROWSER_INPUT_INVALID');
    }
    throwIfCancelled(context.signal);
    await tab.page.scrollBy(deltaY).catch((error: unknown) => {
      throw actionError(error);
    });
  } else {
    const rawRef = resolveRef(tab.refs, ref);
    const locator = tab.page.locator(rawRef);
    await refuseSensitiveInput(context, locator, action);
    await requireFileInput(context, locator, action);
    await refuseUnconfirmedSubmit(
      tab.page,
      tab.refs,
      rawRef,
      action,
      options.sensitiveSubmitConfirmed === true,
      context.actionTimeoutMs,
    );
    // 取消之后不再把动作发到页面上：点击与输入是有后果的。
    throwIfCancelled(context.signal);
    await perform(locator, action, context.actionTimeoutMs).catch((error: unknown) => {
      throw actionError(error);
    });
  }
  // 动作可能引发导航；等文档就绪，带回的地址与后置快照才是新页面的。
  await tab.page.settle(context.settleTimeoutMs).catch(() => undefined);
  const after = await viewOf(context, tab);
  if (after.blocked || options.snapshot === undefined) {
    return after;
  }
  const snapshot = await capture(context, tab, options.snapshot);
  const final = await viewOf(context, tab);
  return final.blocked ? final : { ...final, snapshot };
}

export async function readTab(
  context: OperationContext,
  tab: Tab,
  options: ReadOptions = {},
): Promise<ReadResult> {
  const maxChars = Math.min(intOf(options.maxChars, READ_DEFAULT_CHARS, 1), READ_MAX_CHARS);
  const offset = intOf(options.offset, 0, 0);
  const before = await viewOf(context, tab);
  if (before.blocked) {
    return before;
  }
  throwIfCancelled(context.signal);
  let full: string;
  try {
    full = await tab.page.visibleText();
  } catch (error) {
    throw actionError(error);
  }
  const after = await viewOf(context, tab);
  if (after.blocked) {
    return after;
  }
  const text = full.slice(offset, offset + maxChars);
  const end = offset + text.length;
  return {
    ...after,
    content: {
      text,
      offset,
      totalChars: full.length,
      ...(end < full.length ? { nextOffset: end } : {}),
    },
  };
}

/** 截视口：与读取一样，截图前后各过一次闸门，后一次不放行就不给图。 */
export async function screenshotTab(
  context: OperationContext,
  tab: Tab,
): Promise<ScreenshotResult> {
  const before = await viewOf(context, tab);
  if (before.blocked) {
    return before;
  }
  throwIfCancelled(context.signal);
  let image: Uint8Array;
  try {
    image = await tab.page.screenshot(context.actionTimeoutMs);
  } catch (error) {
    throw actionError(error);
  }
  const after = await viewOf(context, tab);
  return after.blocked ? after : { ...after, image };
}

async function conditionMet(tab: Tab, condition: WaitCondition): Promise<boolean> {
  const wantVisible = (condition.state ?? 'visible') === 'visible';
  if ('ref' in condition) {
    // 每一轮都重新解析：等的过程中页面导航了，编号过期要如实报出来。
    const visible = await tab.page.locator(resolveRef(tab.refs, condition.ref)).isVisible();
    return visible === wantVisible;
  }
  return (await tab.page.visibleText()).includes(condition.text) === wantVisible;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function waitOnTab(
  context: OperationContext,
  tab: Tab,
  condition: WaitCondition,
  options: WaitOptions = {},
): Promise<TabResult> {
  const timeoutMs = Math.min(intOf(options.timeoutMs, WAIT_DEFAULT_MS, 1), WAIT_MAX_MS);
  if ('text' in condition && condition.text === '') {
    throw new BrowserKernelError('BROWSER_INPUT_INVALID');
  }
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    throwIfCancelled(context.signal);
    // 未放行的站点上不做任何探测：条件成立与否本身就是页面内容。
    const view = await viewOf(context, tab);
    if (view.blocked) {
      return view;
    }
    let met: boolean;
    try {
      met = await conditionMet(tab, condition);
    } catch (error) {
      throw actionError(error);
    }
    if (met) {
      return viewOf(context, tab);
    }
    if (Date.now() >= deadline) {
      throw new BrowserKernelError('BROWSER_WAIT_TIMEOUT');
    }
    await pause(context.pollMs);
  }
}
