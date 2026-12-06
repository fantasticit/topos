/**
 * 把内核的结果与错误整形成给模型的工具结果。
 *
 * 正文是写给模型的英文：稳定的错误码在最前，后面一句说明下一步。已批的中文句子（拒填、
 * 离站、接管的取消、超时与无法显示）跟在后面，供模型转述给用户。页面内容一律放在不可信
 * 内容提示之后。
 */
import {
  MAX_READ_IMAGE_BYTES,
  type BlobStore,
  type ToolErrorCode,
  type ToolResult,
} from '@topos/core';
import { toolFailure, untrustedContentNote } from '@topos/core/extension';
import {
  FIELD_NOT_FILLED,
  HANDOFF_CANCELLED,
  HANDOFF_TIMED_OUT,
  HANDOFF_UNAVAILABLE,
  leftSiteNote,
} from '../copy.js';
import type { BrowserStatus } from '../detect.js';
import { BrowserKernelError, type BrowserErrorCode } from '../kernel/errors.js';
import type {
  ReadResult,
  ScreenshotResult,
  SnapshotResult,
  TabResult,
  TabView,
} from '../kernel/types.js';
import { LIMITS } from './input.js';

/** 工具层自己的错误码；与内核的错误码同一种写法，模型不必区分来源。 */
export type ToolLayerCode =
  | 'BROWSER_URL_FORBIDDEN'
  | 'BROWSER_TAB_NOT_WEB'
  | 'BROWSER_ORIGIN_UNAPPROVED'
  | 'BROWSER_UNAVAILABLE'
  | 'BROWSER_READ_ONLY'
  | 'BROWSER_PATH_OUTSIDE_WORKSPACE'
  | 'BROWSER_FILE_NOT_FOUND'
  | 'BROWSER_HANDOFF_CANCELLED'
  | 'BROWSER_HANDOFF_DECLINED'
  | 'BROWSER_HANDOFF_TIMEOUT'
  | 'BROWSER_HANDOFF_UNAVAILABLE'
  | 'BROWSER_IMAGE_UNSUPPORTED'
  | 'BROWSER_SCREENSHOT_TOO_LARGE';

export type BrowserResultCode = BrowserErrorCode | ToolLayerCode;

const RESNAPSHOT = 'Take a new snapshot of the tab and use a ref from it.';

interface Explanation {
  /** 循环与宿主据以分类的码：能不能靠改入参纠正、算不算一次失败。 */
  readonly kind: ToolErrorCode;
  readonly text: string;
  /** 跟在说明后面、可转述给用户的已批句子。 */
  readonly userNote?: string;
}

const EXPLANATIONS: Readonly<Record<BrowserResultCode, Explanation>> = {
  BROWSER_LAUNCH_FAILED: {
    kind: 'launch-failed',
    text: 'The browser could not be started. Retrying will not help; tell the user to check the browser automation settings.',
  },
  BROWSER_CLOSED: {
    kind: 'command-failed',
    text: 'The browser has been shut down and its tabs are gone. Open the page again to continue.',
  },
  BROWSER_OPEN_FAILED: {
    kind: 'command-failed',
    text: 'The browser did not provide a new tab in time. Try again.',
  },
  BROWSER_URL_INVALID: {
    kind: 'invalid-input',
    text: 'Only http and https addresses can be opened.',
  },
  BROWSER_URL_FORBIDDEN: {
    kind: 'invalid-input',
    text: 'Cloud metadata and link-local addresses cannot be opened. Do not retry with another spelling of the address.',
  },
  BROWSER_INPUT_INVALID: {
    kind: 'invalid-input',
    text: 'The input was rejected.',
  },
  BROWSER_TAB_NOT_FOUND: {
    kind: 'resource-not-found',
    text: 'No such tab in this session. Use action "tabs" to list your tabs, or "open" to open a page.',
  },
  BROWSER_TAB_NOT_WEB: {
    kind: 'invalid-input',
    text: 'The tab is not showing an http or https page, so it cannot be read or operated. Use action "navigate" to load a page in it, or "close" it.',
  },
  BROWSER_REF_INVALID: {
    kind: 'invalid-input',
    text: `This ref is not in the latest snapshot of the tab. ${RESNAPSHOT}`,
  },
  BROWSER_REF_STALE: {
    kind: 'invalid-input',
    text: `The page changed after this ref was issued. ${RESNAPSHOT}`,
  },
  BROWSER_FRAME_BLOCKED: {
    kind: 'invalid-input',
    text: 'This ref is inside an embedded frame from a site that is not approved for this call, so nothing was done. Content and elements of such frames are not available; do not retry or guess other refs.',
  },
  BROWSER_FIELD_SENSITIVE: {
    kind: 'invalid-input',
    text: 'The target is a password, verification-code or payment-card field. Nothing was entered. It must be filled in by the user in person in the browser window; do not retry or work around it. Call action "handoff" on this tab with a short reason so the user can complete it, then continue from the snapshot it returns.',
    userNote: FIELD_NOT_FILLED,
  },
  BROWSER_HANDOFF_CANCELLED: {
    kind: 'command-failed',
    text: 'The user cancelled the handoff; the step in the browser was not completed. Do not start another handoff on this tab right away; ask the user in the conversation how to proceed.',
    userNote: HANDOFF_CANCELLED,
  },
  BROWSER_HANDOFF_DECLINED: {
    kind: 'invalid-input',
    text: 'The user cancelled the previous handoff on this tab, so no new request was shown. Ask the user in the conversation how to proceed; a handoff can be requested again after another successful action on this tab.',
    userNote: HANDOFF_CANCELLED,
  },
  BROWSER_HANDOFF_TIMEOUT: {
    kind: 'timeout',
    text: 'The user did not confirm within the time limit; the step in the browser may not be completed. Ask the user in the conversation whether to continue.',
    userNote: HANDOFF_TIMED_OUT,
  },
  BROWSER_HANDOFF_UNAVAILABLE: {
    kind: 'command-failed',
    text: 'The request could not be shown to the user in this conversation. Tell the user what to complete in the browser window and wait for them to say it is done before continuing.',
    userNote: HANDOFF_UNAVAILABLE,
  },
  BROWSER_SUBMIT_UNCONFIRMED: {
    kind: 'invalid-input',
    text: `This action would submit a form that contains password or payment-card fields, and the page changed after the snapshot, so the user has not confirmed it. Nothing was done. ${RESNAPSHOT} Repeating the action then asks the user to confirm it.`,
  },
  BROWSER_NOT_FILE_INPUT: {
    kind: 'invalid-input',
    text: `Upload only works on a file input element itself (input type=file); nothing was uploaded. ${RESNAPSHOT} If the page only offers a button that opens a file picker, uploading there is not supported.`,
  },
  BROWSER_PATH_OUTSIDE_WORKSPACE: {
    kind: 'path-outside-workspace',
    text: 'Only files inside the workspace can be uploaded; this path resolves outside it, so nothing was uploaded. Do not retry with another spelling of the path; if the file is needed, ask the user to upload it themselves.',
  },
  BROWSER_FILE_NOT_FOUND: {
    kind: 'resource-not-found',
    text: 'No such file in the workspace; nothing was uploaded. Check the path.',
  },
  BROWSER_ORIGIN_BLOCKED: {
    kind: 'invalid-input',
    text: 'The tab has moved to a site that is not approved for this call, so nothing was done. Call the tool again on this tab (for example action "snapshot") to request access to its current site.',
  },
  BROWSER_ORIGIN_UNAPPROVED: {
    kind: 'invalid-input',
    text: 'The page is now on a site that is not approved for this call. No page content was returned.',
  },
  BROWSER_NAVIGATION_FAILED: {
    kind: 'command-failed',
    text: 'The page could not be loaded: the address is unreachable or loading timed out.',
  },
  BROWSER_ACTION_TIMEOUT: {
    kind: 'timeout',
    text: `The action did not complete in time; the element may be gone, covered or disabled. ${RESNAPSHOT}`,
  },
  BROWSER_ACTION_FAILED: {
    kind: 'command-failed',
    text: 'The browser reported an error while performing the action.',
  },
  BROWSER_WAIT_TIMEOUT: {
    kind: 'timeout',
    text: 'The condition was not met within the time limit.',
  },
  // 只有码、没有说明句：取消的结局由分发层按取消信号认定，这里不另写一句话。
  BROWSER_CANCELLED: { kind: 'invalid-input', text: '' },
  BROWSER_UNAVAILABLE: {
    kind: 'launch-failed',
    text: 'No usable browser is available on this computer. Retrying will not help; tell the user to check the browser automation settings.',
  },
  BROWSER_IMAGE_UNSUPPORTED: {
    kind: 'invalid-input',
    text: 'The current model does not accept images, so no screenshot was taken. Use action "snapshot" or "read" instead.',
  },
  BROWSER_SCREENSHOT_TOO_LARGE: {
    kind: 'command-failed',
    text: `The screenshot exceeds the ${String(MAX_READ_IMAGE_BYTES / (1024 * 1024))} MiB image limit and was not attached. Use action "snapshot" or "read" instead.`,
  },
  BROWSER_READ_ONLY: {
    kind: 'read-only-mode',
    text: 'This run is read-only, so page interactions are not allowed. Opening and reading pages still works.',
  },
};

/** 一条失败结果：`码: 说明[ 细节]`，需要时另起一行跟已批句子。 */
export function browserFailure(code: BrowserResultCode, detail?: string): ToolResult {
  const explanation = EXPLANATIONS[code];
  const lines = [
    [`${code}:`, explanation.text, detail ?? ''].filter((part) => part !== '').join(' '),
    ...(explanation.userNote === undefined ? [] : [explanation.userNote]),
  ];
  return toolFailure(explanation.kind, lines.join('\n'));
}

/** 用户当场取消了接管：失败且自报取消，结局记取消、不计失败预算。 */
export function handoffCancelled(): ToolResult {
  return { ...browserFailure('BROWSER_HANDOFF_CANCELLED'), cancelled: true };
}

/**
 * 内核的错误码原样成为结果里的码。内核错误的 `detail` 是给日志看的，不进结果。
 * 不是内核错误的异常原样抛出，由分发层折成失败。
 */
export function kernelFailure(error: unknown): ToolResult {
  if (error instanceof BrowserKernelError) {
    return browserFailure(error.code);
  }
  throw error;
}

export function unavailableFailure(
  reason: Extract<BrowserStatus, { available: false }>['reason'],
): ToolResult {
  return browserFailure('BROWSER_UNAVAILABLE', `(${reason})`);
}

function headOf(tab: TabView): string {
  return `tab: ${tab.id}\nurl: ${tab.url}`;
}

/**
 * 页面去了本次调用没有获准的站点：动作已经发生，但内容没有返回。算成功结果——
 * 这不是模型用错了工具，下一步是对新站点再发起一次调用。
 */
function withheld(tab: TabView, done: string | undefined): ToolResult {
  const next =
    tab.origin === null
      ? 'The tab is not showing an http or https page.'
      : `To continue on ${tab.origin}, call this tool again on this tab (for example action "snapshot"); access to that site is requested then.`;
  const lines = [
    ...(done === undefined ? [] : [done]),
    headOf(tab),
    `BROWSER_ORIGIN_UNAPPROVED: ${EXPLANATIONS.BROWSER_ORIGIN_UNAPPROVED.text} ${next}`,
    ...(tab.origin === null ? [] : [leftSiteNote(tab.origin)]),
  ];
  return { ok: true, output: lines.join('\n') };
}

/** 带页面内容的成功结果：标题与正文都在不可信内容提示之后。 */
function pageResult(
  tab: TabView,
  done: string | undefined,
  body: readonly string[],
  trailer: readonly string[],
): ToolResult {
  const parts = [
    [...(done === undefined ? [] : [done]), headOf(tab)].join('\n'),
    untrustedContentNote(),
    [`title: ${tab.title ?? ''}`, ...body].join('\n'),
    ...trailer,
  ];
  return { ok: true, output: parts.join('\n\n') };
}

/** `open`、`navigate`、`wait` 的结果：只有标签页与标题，页面结构要另取快照。 */
export function tabResult(result: TabResult, done?: string): ToolResult {
  return result.blocked
    ? withheld(result.tab, done)
    : pageResult(result.tab, done, [], ['Use action "snapshot" to see the page.']);
}

/** `snapshot` 与 `act` 的结果。`done` 是动作类调用的一句回执。 */
export function snapshotResult(result: SnapshotResult, done?: string): ToolResult {
  if (result.blocked || result.snapshot === undefined) {
    return tabResult(result, done);
  }
  const { text, truncated, totalChars } = result.snapshot;
  const trailer = truncated
    ? [
        `[snapshot truncated: ${String(text.length)} of ${String(totalChars)} characters shown. ` +
          `Ask again with a larger maxChars (up to ${String(LIMITS.contentChars)}), or use action "read" for the text.]`,
      ]
    : [];
  return pageResult(result.tab, done, [text], trailer);
}

export function readResult(result: ReadResult): ToolResult {
  if (result.blocked || result.content === undefined) {
    return withheld(result.tab, undefined);
  }
  const { text, offset, nextOffset, totalChars } = result.content;
  const trailer =
    nextOffset === undefined
      ? []
      : [
          `[characters ${String(offset)}-${String(nextOffset)} of ${String(totalChars)}. ` +
            `Continue with action "read" and offset ${String(nextOffset)}.]`,
        ];
  return pageResult(result.tab, undefined, [text], trailer);
}

/**
 * 截图的结果：字节写进对象库，挂一份模型可见的图像附件，由平台随下一次模型请求发出。
 * 正文不说「图在后面」：发不发由循环按预算现定（与 `Read` 读图同一规矩）。
 */
export async function screenshotResult(
  result: ScreenshotResult,
  blobs: BlobStore,
): Promise<ToolResult> {
  if (result.blocked || result.image === undefined) {
    return withheld(result.tab, undefined);
  }
  const { image } = result;
  if (image.byteLength > MAX_READ_IMAGE_BYTES) {
    return browserFailure('BROWSER_SCREENSHOT_TOO_LARGE');
  }
  const ref = await blobs.put(image);
  const done = `Screenshot taken: image/jpeg, ${String(image.byteLength)} bytes.`;
  return {
    ...pageResult(result.tab, done, [], []),
    attachments: [
      {
        locator: ref.locator,
        mediaType: 'image/jpeg',
        bytes: image.byteLength,
        modelVisible: true,
      },
    ],
  };
}

/** 标签页列表只给标识与地址：标题属于页面内容，要看就对那个标签页取快照。 */
export function tabsResult(tabs: readonly TabView[]): ToolResult {
  if (tabs.length === 0) {
    return { ok: true, output: 'No open tabs in this session. Use action "open" to open a page.' };
  }
  return { ok: true, output: tabs.map((tab) => headOf(tab)).join('\n\n') };
}
