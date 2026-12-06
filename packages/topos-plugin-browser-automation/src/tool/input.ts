/**
 * `browser` 工具的入参：给模型看的参数模式，以及严格校验。
 *
 * 模型给的东西一律当不可信的 `unknown`。未知的 action、缺字段、多余字段、类型不对、越界值
 * 都在这里拒绝，不带进内核。校验结果里的说明是写给模型的英文，不是界面文字。
 */
import type { ToolInputSchema } from '@topos/core';
import type { BrowserAction, WaitCondition } from '../kernel/types.js';

export const BROWSER_ACTIONS = [
  'open',
  'navigate',
  'tabs',
  'close',
  'snapshot',
  'act',
  'read',
  'screenshot',
  'wait',
  'upload',
  'handoff',
] as const;
export type BrowserActionName = (typeof BROWSER_ACTIONS)[number];

export const ACT_KINDS = ['click', 'type', 'press', 'select', 'hover', 'scroll'] as const;
export type ActKind = (typeof ACT_KINDS)[number];

export const LIMITS = {
  url: 4096,
  tabId: 128,
  ref: 64,
  text: 10_000,
  key: 64,
  values: 20,
  value: 500,
  scroll: 20_000,
  contentChars: 20_000,
  offset: 10_000_000,
  waitText: 500,
  waitMs: 30_000,
  path: 4096,
  reason: 200,
} as const;

export type BrowserInput =
  | { readonly action: 'open'; readonly url: string }
  | { readonly action: 'navigate'; readonly tabId: string; readonly url: string }
  | { readonly action: 'tabs' }
  | { readonly action: 'close'; readonly tabId: string }
  | { readonly action: 'snapshot'; readonly tabId: string; readonly maxChars?: number }
  | { readonly action: 'act'; readonly tabId: string; readonly step: BrowserAction }
  | {
      readonly action: 'read';
      readonly tabId: string;
      readonly maxChars?: number;
      readonly offset?: number;
    }
  | { readonly action: 'screenshot'; readonly tabId: string }
  | {
      readonly action: 'wait';
      readonly tabId: string;
      readonly condition: WaitCondition;
      readonly timeoutMs?: number;
    }
  /** `path` 是模型给的原样路径（相对工作区或绝对）；执行时才落到工作区内的真实路径。 */
  | {
      readonly action: 'upload';
      readonly tabId: string;
      readonly ref: string;
      readonly path: string;
    }
  /** 请用户本人在浏览器里完成一步；`reason` 是模型的原话，原样上接管卡。 */
  | { readonly action: 'handoff'; readonly tabId: string; readonly reason: string };

export type ParsedInput =
  | { readonly ok: true; readonly input: BrowserInput }
  | { readonly ok: false; readonly problem: string };

/** 返回哪里不对；合法时返回 `undefined`。 */
type Check = (value: unknown) => string | undefined;

const text =
  (max: number, min = 1): Check =>
  (value) =>
    typeof value === 'string' && value.length >= min && value.length <= max
      ? undefined
      : `must be a string of ${String(min)} to ${String(max)} characters`;

const integer =
  (min: number, max: number): Check =>
  (value) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
      ? undefined
      : `must be an integer from ${String(min)} to ${String(max)}`;

const oneOf =
  (allowed: readonly string[]): Check =>
  (value) =>
    typeof value === 'string' && allowed.includes(value)
      ? undefined
      : `must be one of: ${allowed.join(', ')}`;

const textList =
  (maxItems: number, maxLength: number): Check =>
  (value) =>
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= maxItems &&
    value.every((one) => text(maxLength)(one) === undefined)
      ? undefined
      : `must be an array of 1 to ${String(maxItems)} non-empty strings`;

interface Shape {
  readonly required: Readonly<Record<string, Check>>;
  readonly optional?: Readonly<Record<string, Check>>;
}

const TAB = { tabId: text(LIMITS.tabId) };
const REF = { ref: text(LIMITS.ref) };
const STATE = oneOf(['visible', 'hidden']);

const SHAPES: Readonly<Record<Exclude<BrowserActionName, 'act'>, Shape>> = {
  open: { required: { url: text(LIMITS.url) } },
  navigate: { required: { ...TAB, url: text(LIMITS.url) } },
  tabs: { required: {} },
  close: { required: TAB },
  snapshot: { required: TAB, optional: { maxChars: integer(1, LIMITS.contentChars) } },
  read: {
    required: TAB,
    optional: {
      maxChars: integer(1, LIMITS.contentChars),
      offset: integer(0, LIMITS.offset),
    },
  },
  screenshot: { required: TAB },
  wait: {
    required: TAB,
    optional: {
      text: text(LIMITS.waitText),
      ...REF,
      state: STATE,
      timeoutMs: integer(1, LIMITS.waitMs),
    },
  },
  upload: { required: { ...TAB, ...REF, path: text(LIMITS.path) } },
  handoff: { required: { ...TAB, reason: text(LIMITS.reason) } },
};

const KIND = { kind: oneOf(ACT_KINDS) };

const ACT_SHAPES: Readonly<Record<ActKind, Shape>> = {
  click: { required: { ...TAB, ...KIND, ...REF } },
  // 空串合法：输入是整体替换，空串即清空。
  type: { required: { ...TAB, ...KIND, ...REF, text: text(LIMITS.text, 0) } },
  press: { required: { ...TAB, ...KIND, ...REF, key: text(LIMITS.key) } },
  select: {
    required: { ...TAB, ...KIND, ...REF, values: textList(LIMITS.values, LIMITS.value) },
  },
  hover: { required: { ...TAB, ...KIND, ...REF } },
  scroll: {
    required: { ...TAB, ...KIND },
    optional: { ...REF, deltaY: integer(-LIMITS.scroll, LIMITS.scroll) },
  },
};

type Fields = Readonly<Record<string, unknown>>;

function shapeOf(fields: Fields): Shape | string {
  const action = fields.action;
  const wrongAction = oneOf(BROWSER_ACTIONS)(action);
  if (wrongAction !== undefined) {
    return `action ${wrongAction}`;
  }
  if (action !== 'act') {
    return SHAPES[action as Exclude<BrowserActionName, 'act'>];
  }
  const wrongKind = KIND.kind(fields.kind);
  return wrongKind === undefined ? ACT_SHAPES[fields.kind as ActKind] : `kind ${wrongKind}`;
}

function problemOf(fields: Fields, shape: Shape): string | undefined {
  const optional = shape.optional ?? {};
  for (const [name, check] of Object.entries(shape.required)) {
    const problem = fields[name] === undefined ? 'is required' : check(fields[name]);
    if (problem !== undefined) {
      return `${name} ${problem}`;
    }
  }
  for (const [name, value] of Object.entries(fields)) {
    if (name === 'action' || Object.hasOwn(shape.required, name)) {
      continue;
    }
    const check = Object.hasOwn(optional, name) ? optional[name] : undefined;
    const problem = check === undefined ? 'is not accepted by this action' : check(value);
    if (problem !== undefined) {
      return `${name} ${problem}`;
    }
  }
  return undefined;
}

/** 校验过的入参里，除 `action` 与 `tabId` 之外的字段就是这一步动作。 */
function stepOf(fields: Fields): BrowserAction {
  const step = Object.fromEntries(
    Object.entries(fields).filter(([name]) => name !== 'action' && name !== 'tabId'),
  );
  return step as unknown as BrowserAction;
}

/** `wait` 的条件：文字与编号恰好给一个。 */
function conditionOf(fields: Fields): WaitCondition | string {
  const state = fields.state === undefined ? {} : { state: fields.state as 'visible' | 'hidden' };
  if ((fields.text === undefined) === (fields.ref === undefined)) {
    return 'wait needs exactly one of text or ref';
  }
  return fields.text === undefined
    ? { ref: fields.ref as string, ...state }
    : { text: fields.text as string, ...state };
}

function build(fields: Fields): BrowserInput | string {
  if (fields.action === 'act') {
    return { action: 'act', tabId: fields.tabId as string, step: stepOf(fields) };
  }
  if (fields.action !== 'wait') {
    return fields as unknown as BrowserInput;
  }
  const condition = conditionOf(fields);
  if (typeof condition === 'string') {
    return condition;
  }
  return {
    action: 'wait',
    tabId: fields.tabId as string,
    condition,
    ...(fields.timeoutMs === undefined ? {} : { timeoutMs: fields.timeoutMs as number }),
  };
}

export function parseBrowserInput(raw: unknown): ParsedInput {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, problem: 'input must be an object' };
  }
  const fields = raw as Fields;
  const shape = shapeOf(fields);
  const problem = typeof shape === 'string' ? shape : problemOf(fields, shape);
  if (problem !== undefined) {
    return { ok: false, problem };
  }
  const input = build(fields);
  return typeof input === 'string' ? { ok: false, problem: input } : { ok: true, input };
}

const DESCRIPTIONS = {
  action:
    'open: open url in a new tab. navigate: load url in an existing tab. tabs: list this ' +
    'session’s tabs. close: close a tab. snapshot: get the page structure with element refs. ' +
    'act: perform one interaction on an element ref. read: get the visible page text. ' +
    'screenshot: see the visible part of the page as an image (only when you accept images). ' +
    'wait: wait for text or an element to appear or disappear. ' +
    'upload: put one workspace file into a file input element. ' +
    'handoff: ask the user to do a step themselves in the browser window (sign in, ' +
    'verification code, two-step verification) and wait until they confirm or cancel.',
  url: 'Full http(s) address. Used by open and navigate.',
  tabId: 'Tab id returned by open or tabs. Required by every action except open and tabs.',
  kind: 'act only. Which interaction to perform.',
  ref:
    'Element ref copied verbatim from the latest snapshot of this tab, e.g. "12.e53". ' +
    'Required by act (optional for scroll) and upload; optional for wait.',
  text: 'act kind=type: the text that replaces the field content. wait: the text to wait for.',
  key: 'act kind=press: key name such as Enter, Tab, Escape, ArrowDown, a, Shift+A.',
  values: 'act kind=select: option values or labels to select.',
  deltaY:
    'act kind=scroll without ref: vertical pixels to scroll the page, negative scrolls up. ' +
    'Default 600.',
  maxChars: 'snapshot (default 4000) and read (default 8000): maximum characters to return.',
  offset: 'read only: character offset to continue from, taken from the previous read.',
  state: 'wait only: wait until the target is visible (default) or hidden.',
  timeoutMs: 'wait only: how long to wait in milliseconds. Default 10000.',
  path: 'upload only: the file to upload, relative to the workspace or absolute. Must be inside the workspace.',
  reason:
    'handoff only: one short sentence telling the user what to do in the browser and why, ' +
    'in the language of the conversation. Shown to the user as written.',
} as const;

export const BROWSER_INPUT_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: BROWSER_ACTIONS, description: DESCRIPTIONS.action },
    url: { type: 'string', maxLength: LIMITS.url, description: DESCRIPTIONS.url },
    tabId: { type: 'string', description: DESCRIPTIONS.tabId },
    kind: { type: 'string', enum: ACT_KINDS, description: DESCRIPTIONS.kind },
    ref: { type: 'string', description: DESCRIPTIONS.ref },
    text: { type: 'string', maxLength: LIMITS.text, description: DESCRIPTIONS.text },
    key: { type: 'string', description: DESCRIPTIONS.key },
    values: {
      type: 'array',
      items: { type: 'string' },
      maxItems: LIMITS.values,
      description: DESCRIPTIONS.values,
    },
    deltaY: {
      type: 'integer',
      minimum: -LIMITS.scroll,
      maximum: LIMITS.scroll,
      description: DESCRIPTIONS.deltaY,
    },
    maxChars: {
      type: 'integer',
      minimum: 1,
      maximum: LIMITS.contentChars,
      description: DESCRIPTIONS.maxChars,
    },
    offset: { type: 'integer', minimum: 0, description: DESCRIPTIONS.offset },
    state: { type: 'string', enum: ['visible', 'hidden'], description: DESCRIPTIONS.state },
    timeoutMs: {
      type: 'integer',
      minimum: 1,
      maximum: LIMITS.waitMs,
      description: DESCRIPTIONS.timeoutMs,
    },
    path: { type: 'string', maxLength: LIMITS.path, description: DESCRIPTIONS.path },
    reason: { type: 'string', maxLength: LIMITS.reason, description: DESCRIPTIONS.reason },
  },
  required: ['action'],
};
