/**
 * 帧的编解码。
 *
 * 编码是 JSON 一行（`JSON.stringify` 永不产出裸换行，可直接用于 JSON-lines）。
 * 解码永不抛异常——来路不明的字节是常态，异常会让传输层被迫到处 try/catch。
 *
 * 校验顺序是有意的：**先版本，后结构**。未知主版本的载荷形状按定义未知，
 * 对它做字段校验是在猜。
 *
 * 前向兼容的三条底线，都在这里落地：
 *   1. 主版本不同才拒绝，次版本不同照收。
 *   2. 不认识的事件 / 请求类型走逃生舱，载荷原样保留，**绝不因此丢掉整帧**。
 *   3. 已知类型上的多余字段一律忽略——只校验必需字段，不做白名单。
 */
import { isClientFrameKind, isServerFrameKind } from './frames.js';
import type { ClientFrame, Frame, FrameDirection, ServerFrame } from './frames.js';
import { isAgentEventType, unknownAgentEvent, UNKNOWN_EVENT_TYPE } from './events.js';
import { isAgentRequestType, unknownAgentRequest, UNKNOWN_REQUEST_TYPE } from './requests.js';
import { checkVersion } from './version.js';
import type { VersionMismatch } from './version.js';

export const DECODE_ERROR_CODES = [
  'malformed-json',
  'not-an-object',
  'unsupported-version',
  'missing-field',
  'invalid-field',
  'unknown-kind',
  'wrong-direction',
] as const;
export type DecodeErrorCode = (typeof DECODE_ERROR_CODES)[number];

export interface DecodeError {
  readonly code: DecodeErrorCode;
  readonly message: string;
  readonly field?: string;
  /** 仅 `code === 'unsupported-version'` 时存在。 */
  readonly mismatch?: VersionMismatch;
}

export type DecodeResult<T> =
  { readonly ok: true; readonly frame: T } | { readonly ok: false; readonly error: DecodeError };

type Raw = Record<string, unknown>;

function fail<T>(error: DecodeError): DecodeResult<T> {
  return { ok: false, error };
}

function invalid(field: string, expected: string): DecodeError {
  return { code: 'invalid-field', message: `字段 ${field} 非法：期望${expected}。`, field };
}

function missing(field: string): DecodeError {
  return { code: 'missing-field', message: `缺少必需字段 ${field}。`, field };
}

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(raw: Raw, field: string): DecodeError | null {
  const value = raw[field];
  if (value === undefined) {
    return missing(field);
  }
  return typeof value === 'string' && value !== '' ? null : invalid(field, '非空字符串');
}

function requireInteger(raw: Raw, field: string): DecodeError | null {
  const value = raw[field];
  if (value === undefined) {
    return missing(field);
  }
  return Number.isInteger(value) ? null : invalid(field, '整数');
}

function requireRecord(raw: Raw, field: string): DecodeError | null {
  const value = raw[field];
  if (value === undefined) {
    return missing(field);
  }
  return isRecord(value) ? null : invalid(field, '对象');
}

function validateBase(raw: Raw): DecodeError | null {
  return (
    requireString(raw, 'runId') ?? requireInteger(raw, 'seq') ?? requireInteger(raw, 'ts') ?? null
  );
}

/**
 * 只要求 `type` 是个非空字符串，**不要求它是本端认识的类型**。
 *
 * 这条界线是有意的：类型名认不认识属于版本差异（走逃生舱），而 `type` 压根不是字符串
 * 属于帧本身残缺（走 invalid-field）。把后者也放行，等于让逃生舱替传输错误背锅。
 */
function requireTypeTag(container: Raw, field: string): DecodeError | null {
  const value = container.type;
  if (value === undefined) {
    return missing(field);
  }
  return typeof value === 'string' && value !== '' ? null : invalid(field, '非空字符串');
}

function validateEvent(raw: Raw): DecodeError | null {
  return requireRecord(raw, 'event') ?? requireTypeTag(raw.event as Raw, 'event.type');
}

function validateRequest(raw: Raw): DecodeError | null {
  return (
    requireString(raw, 'id') ??
    requireRecord(raw, 'request') ??
    requireTypeTag(raw.request as Raw, 'request.type')
  );
}

function validateReply(raw: Raw): DecodeError | null {
  const structural = requireString(raw, 'id') ?? requireRecord(raw, 'payload');
  if (structural !== null) {
    return structural;
  }
  const payload = raw.payload as Raw;
  return isAgentRequestType(payload.type) ? null : invalid('payload.type', 'permission 或 input');
}

function validateInterrupt(raw: Raw): DecodeError | null {
  const reason = raw.reason;
  return reason === undefined || typeof reason === 'string' ? null : invalid('reason', '字符串');
}

function validatePayload(raw: Raw): DecodeError | null {
  switch (raw.kind) {
    case 'event':
      return validateEvent(raw);
    case 'request':
      return validateRequest(raw);
    case 'reply':
      return validateReply(raw);
    case 'interrupt':
      return validateInterrupt(raw);
    default:
      return requireInteger(raw, 'fromSeq');
  }
}

function checkDirection(kind: unknown, direction: FrameDirection | 'any'): DecodeError | null {
  const known = isServerFrameKind(kind) || isClientFrameKind(kind);
  if (!known) {
    return { code: 'unknown-kind', message: `未知的帧类型：${String(kind)}。`, field: 'kind' };
  }
  const matches =
    direction === 'any' ||
    (direction === 'server' ? isServerFrameKind(kind) : isClientFrameKind(kind));
  if (matches) {
    return null;
  }
  return {
    code: 'wrong-direction',
    message: `帧类型 ${String(kind)} 不属于 ${direction} 方向。`,
    field: 'kind',
  };
}

/**
 * 把本端不认识的事件 / 请求收进逃生舱，其余原样放行。
 *
 * 未知载荷整体挂在 `payload` 上（连同它自己的 `type`），上层既能降级呈现，
 * 也能原样转发；已知类型则连对象引用都不动，多余字段自然被保留而非剔除。
 */
function normalizeFrame(raw: Raw): Frame {
  const frame = raw as unknown as Frame;
  if (frame.kind === 'event') {
    const event = raw.event as Raw;
    return isAgentEventType(event.type)
      ? frame
      : { ...frame, event: unknownAgentEvent(String(event.type), event) };
  }
  if (frame.kind === 'request') {
    const request = raw.request as Raw;
    return isAgentRequestType(request.type)
      ? frame
      : { ...frame, request: unknownAgentRequest(String(request.type), request) };
  }
  return frame;
}

function parseWithDirection(
  value: unknown,
  direction: FrameDirection | 'any',
): DecodeResult<Frame> {
  if (!isRecord(value)) {
    return fail({ code: 'not-an-object', message: '帧必须是一个 JSON 对象。' });
  }
  // 先版本：主版本不受支持时一律不解析载荷。次版本不同不拦。
  const version = checkVersion(value.v, value.vMinor);
  if (!version.ok) {
    return fail({
      code: 'unsupported-version',
      message: version.mismatch.message,
      field: 'v',
      mismatch: version.mismatch,
    });
  }
  const baseError = validateBase(value) ?? checkDirection(value.kind, direction);
  if (baseError !== null) {
    return fail(baseError);
  }
  const payloadError = validatePayload(value);
  if (payloadError !== null) {
    return fail(payloadError);
  }
  // 校验已覆盖判别所需的全部字段，此处的收窄是安全的。
  return { ok: true, frame: normalizeFrame(value) };
}

/** 这个值能不能当成一个事件 / 请求：**非 null 的非数组对象**。 */
function isBodyLike(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 逃生舱那一层的载荷；**不该剥的一律返回 `undefined`**（原样放行）。
 *
 * 两条拒绝，各挡一种静默失败：
 *
 *  1. **载荷不是一个对象就不剥。** 剥出去的东西会成为帧的 `event` / `request`，而
 *     解码那一侧要求它是带非空 `type` 的对象——剥一个 `undefined` 出去，对端判
 *     `missing-field` 把**整帧**丢掉，两端都不报一个字。`presentation.ts` 的文件头
 *     亲口描述过这种失败（「漏写这一个字段，插件发出的每一帧都会在对端消失」）。
 *     今天的类型（`UnknownAgentEvent.payload` 必填）挡得住内部调用者，而
 *     {@link wireFrameOf} 收 `unknown`、主动放弃了那道保护——这一条把它补回来。
 *  2. **载荷本身也是逃生舱形状就不剥。** 那说明上游把一个已经包过的事件又包了一次，
 *     剥掉一层只是把证据抹平、让人以为一切正常。留着它，屏幕上那行本体会把两层壳
 *     都摆出来——那正是查这类问题唯一的线索。**顺带，这一条让 {@link wireFrameOf}
 *     真的幂等**：剥过一次的正常载荷不再是逃生舱，双重包裹的则一层都不剥。
 */
function escapedPayloadOf(
  value: unknown,
  marker: string,
): { readonly payload: unknown } | undefined {
  if (!isBodyLike(value) || value.type !== marker) {
    return undefined;
  }
  const payload = value.payload;
  if (!isBodyLike(payload) || payload.type === marker) {
    return undefined;
  }
  return { payload };
}

/**
 * 一帧的**线上形状**：逃生舱分支写回它原本的载荷，其余原样。
 *
 * 中转方（宿主转发插件发来的事件）解码后再编码，必须和收到时一模一样，否则"载荷原样
 * 保留"就只是句空话——转发一次就把未知信息磨掉了。
 *
 * ## 为什么它是转出去的，而不是 `encodeFrame` 的私事
 *
 * **不是每条出口都编码成一行 JSON。** 桌面宿主把整个**信封**交给 `JSON.stringify`，
 * 帧只是信封里的一个字段（`topos-host` 的 `envelope.ts`）——那条路上此前一次都没走到
 * 这里。后果是插件用 `extensionDisplayEvent` 造的每一条事件都带着 `type: '$unknown'`
 * 上线，对端不认识它于是**又包一层**，真正的类型与那份呈现描述被埋进内层 payload。
 * 用户看到的是「⚠ $unknown $unknown」，而 `PresentationCard` 在桌面端从来没生效过。
 *
 * ## 收 `unknown` 是刻意的，它的代价由 {@link escapedPayloadOf} 付
 *
 * 调用点手里往往是一个还没断言过类型的值（信封里那个字段）。逼它先 cast 一次，只会
 * 让每个调用点各写一次不安全的断言。不是帧的东西原样返回。
 *
 * 放弃类型保护是有代价的：一个 `payload` 缺失的逃生舱事件剥出去，会让**整帧**在对端
 * 消失。那一条（连同「双重包裹不剥」）由 {@link escapedPayloadOf} 挡住。
 *
 * ## 幂等
 *
 * 过一次和过两次结果相同：剥过的正常载荷不再是逃生舱，双重包裹的一层都不剥。这一条
 * 让"在出口处统一过一遍"成为安全的做法——哪怕某条路上它已经被编码过了。
 */
export function wireFrameOf(frame: unknown): unknown {
  if (typeof frame !== 'object' || frame === null) {
    return frame;
  }
  const value = frame as { kind?: unknown; event?: unknown; request?: unknown };
  if (value.kind === 'event') {
    const escaped = escapedPayloadOf(value.event, UNKNOWN_EVENT_TYPE);
    return escaped === undefined ? frame : { ...value, event: escaped.payload };
  }
  if (value.kind === 'request') {
    const escaped = escapedPayloadOf(value.request, UNKNOWN_REQUEST_TYPE);
    return escaped === undefined ? frame : { ...value, request: escaped.payload };
  }
  return frame;
}

function toWireFrame(frame: Frame): unknown {
  return wireFrameOf(frame);
}

/** 编码成单行 JSON。传输层负责加分隔符（stdio 加 `\n`、SSE 加 `data: ` 前缀）。 */
export function encodeFrame(frame: Frame): string {
  return JSON.stringify(toWireFrame(frame));
}

/** 解码已经由传输层解析成值的帧（SSE / WebSocket / 进程间消息）。 */
export function parseFrame(value: unknown): DecodeResult<Frame> {
  return parseWithDirection(value, 'any');
}

export function parseServerFrame(value: unknown): DecodeResult<ServerFrame> {
  return parseWithDirection(value, 'server') as DecodeResult<ServerFrame>;
}

export function parseClientFrame(value: unknown): DecodeResult<ClientFrame> {
  return parseWithDirection(value, 'client') as DecodeResult<ClientFrame>;
}

function parseJson(line: string): DecodeResult<unknown> {
  try {
    return { ok: true, frame: JSON.parse(line) as unknown };
  } catch {
    return fail({ code: 'malformed-json', message: '帧不是合法的 JSON 文本。' });
  }
}

function decodeWithDirection(line: string, direction: FrameDirection | 'any'): DecodeResult<Frame> {
  const parsed = parseJson(line.trim());
  return parsed.ok ? parseWithDirection(parsed.frame, direction) : parsed;
}

/** 解码一行文本帧（stdio / JSON-lines）。行尾空白会被忽略。 */
export function decodeFrame(line: string): DecodeResult<Frame> {
  return decodeWithDirection(line, 'any');
}

export function decodeServerFrame(line: string): DecodeResult<ServerFrame> {
  return decodeWithDirection(line, 'server') as DecodeResult<ServerFrame>;
}

export function decodeClientFrame(line: string): DecodeResult<ClientFrame> {
  return decodeWithDirection(line, 'client') as DecodeResult<ClientFrame>;
}
