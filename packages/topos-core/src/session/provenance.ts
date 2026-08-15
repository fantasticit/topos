/**
 * 出身戳：模型消息与模型请求的防伪机制。
 *
 * design §7 的不变量是"**模型可见即已记录**"。要让它难以被绕过，光有一个可选的
 * 校验函数不够——必须让"手搓一条模型消息"这件事本身在类型上就做不到、在运行时
 * 也伪造不出来。三层防线，逐层收口：
 *
 * 1. **类型层**：`ModelMessage` 带一个以本模块私有 `unique symbol` 为键的必填字段。
 *    该符号不从 `src/session/index.ts` 转出，包的 `exports` 也只开放 `.` 与 `./protocol`，
 *    因此包外代码写不出满足该类型的对象字面量——只能靠 `as` 强转，而强转会在下一层现形。
 * 2. **身份层**：只有 `mintMessage()` 会把对象放进 `mintedMessages`。`WeakSet` 认的是
 *    **对象身份**，`{ ...message }` 这类浅拷贝虽然连符号字段一起复制了，身份却是新的，
 *    照样落空。"把一条合法消息复制一份再改内容"这条最自然的绕过路径由此堵死。
 * 3. **内容层**：盖戳时深冻结，事后改不动；校验时按 (role, content) 重算摘要，
 *    与日志投影出的摘要集合比对——即便将来某次重构把冻结去掉，改过的内容也匹配不上。
 *
 * 摘要走规范化 JSON（键序稳定、丢弃 `undefined`），保证同一份内容在任何进程里
 * 算出同一个值；符号键不被 `Object.keys` 看见，戳本身因此不参与摘要，不会自我循环。
 */
import { createHash } from 'node:crypto';

/**
 * 模型消息的出身戳键。
 *
 * **刻意不从 `index.ts` 转出**：能拿到这个符号就能造出通过类型检查的假消息。
 * 它出现在 `.d.ts` 里只是为了让声明文件自洽，不构成公开 API。
 */
export const PROVENANCE: unique symbol = Symbol('topos.session.provenance');

/** 模型请求的封印键。语义同上：请求也不能手搓。 */
export const REQUEST_SEAL: unique symbol = Symbol('topos.session.request-seal');

const mintedMessages = new WeakSet<object>();
const sealedRequests = new WeakSet<object>();

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

/** 递归冻结。数组与普通对象都要冻，否则"对象冻了、里面的数组还能改"等于没冻。 */
function deepFreeze<T>(value: T): T {
  if (!isObject(value) || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const nested of Object.values(value)) {
    deepFreeze(nested);
  }
  return value;
}

/** 规范化：键按字典序排列、丢掉 `undefined`，让摘要与字段书写顺序无关。 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (!isObject(value)) {
    return value;
  }
  const source = value as Record<string, unknown>;
  const normalized: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    if (source[key] !== undefined) {
      normalized[key] = canonical(source[key]);
    }
  }
  return normalized;
}

/** 内容摘要。`undefined` 无法 JSON 序列化，退化成固定串而非抛错——摘要不该是失败点。 */
export function digestOf(value: unknown): string {
  const json = JSON.stringify(canonical(value));
  return createHash('sha256')
    .update(json === undefined ? 'undefined' : json)
    .digest('hex');
}

/** 盖戳：深冻结 + 登记身份。只有投影函数调用它。 */
export function mintMessage<T extends object>(message: T): T {
  const frozen = deepFreeze(message);
  mintedMessages.add(frozen);
  return frozen;
}

/** 这条消息是不是本进程的投影函数亲手造出来的。拷贝、强转、手搓一律为假。 */
export function isMintedMessage(value: unknown): boolean {
  return isObject(value) && mintedMessages.has(value);
}

/** 封印：装配器造出的请求才有印。 */
export function sealRequest<T extends object>(request: T): T {
  const frozen = deepFreeze(request);
  sealedRequests.add(frozen);
  return frozen;
}

export function isSealedRequest(value: unknown): boolean {
  return isObject(value) && sealedRequests.has(value);
}
