/**
 * 内容摘要。
 *
 * 走 Web Crypto（`globalThis.crypto.subtle`）而不是 `node:crypto`，理由有二：
 *  1. 摘要是**内容的性质**，不是宿主能力。它在浏览器与 Node 上是同一个函数，
 *     没有理由把本模块钉死在 Node 上；
 *  2. 本包除 `store/local/` 与 `node/` 两个豁免目录外不引入宿主实现，
 *     为一个标准全局能做到的事再开一个端口，只会多一层没人换过的间接。
 *
 * **不复用 `BlobStore` 的定位符当摘要**：内容寻址是本地实现的性质，接口没有承诺它。
 * 换一个不以摘要为键的后端，摘要就会跟着失真，而去重与完整性校验都指着它。
 */

const HEX = '0123456789abcdef';

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += (HEX[byte >> 4] ?? '') + (HEX[byte & 0x0f] ?? '');
  }
  return out;
}

/** 摘要算法名。随摘要一起固定下来：换算法是一次显式的格式变更，不该悄悄发生。 */
export const ARTIFACT_DIGEST_ALGORITHM = 'SHA-256';

/** 计算内容摘要，返回小写十六进制串。 */
export async function digestOf(content: Uint8Array): Promise<string> {
  // Uint8Array 可能是某个更大 buffer 的视图，必须按视图范围切片再交给 subtle，
  // 否则整块 buffer 都会被算进去——而那正是「同样内容不同摘要」这类灵异事故的来源。
  const view = content.buffer.slice(
    content.byteOffset,
    content.byteOffset + content.byteLength,
  ) as ArrayBuffer;
  const hashed = await globalThis.crypto.subtle.digest(ARTIFACT_DIGEST_ALGORITHM, view);
  return toHex(new Uint8Array(hashed));
}
