const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function encodeBase64Url(bytes: Uint8Array): string {
  let encoded = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    const word = (first << 16) | ((second ?? 0) << 8) | (third ?? 0);
    encoded += BASE64URL[(word >>> 18) & 63];
    encoded += BASE64URL[(word >>> 12) & 63];
    if (second !== undefined) {
      encoded += BASE64URL[(word >>> 6) & 63];
    }
    if (third !== undefined) {
      encoded += BASE64URL[word & 63];
    }
  }
  return encoded;
}

function decodeBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/u.test(value)) {
    throw new TypeError('插件键不是合法的 base64url。');
  }
  const output: number[] = [];
  for (let index = 0; index < value.length; index += 4) {
    const one = BASE64URL.indexOf(value[index] ?? '');
    const two = BASE64URL.indexOf(value[index + 1] ?? '');
    const three = index + 2 < value.length ? BASE64URL.indexOf(value[index + 2] ?? '') : -1;
    const four = index + 3 < value.length ? BASE64URL.indexOf(value[index + 3] ?? '') : -1;
    if (one < 0 || two < 0) {
      throw new TypeError('插件键不是合法的 base64url。');
    }
    const word = (one << 18) | (two << 12) | ((three < 0 ? 0 : three) << 6) | Math.max(four, 0);
    output.push((word >>> 16) & 255);
    if (three >= 0) {
      output.push((word >>> 8) & 255);
    }
    if (four >= 0) {
      output.push(word & 255);
    }
  }
  return Uint8Array.from(output);
}

/** npm 包名在路径、事件和持久化键中的无碰撞表示。 */
export function pluginKeyOf(pluginId: string): string {
  if (pluginId.trim() === '') {
    throw new TypeError('插件 id 不能为空。');
  }
  return `p_${encodeBase64Url(new TextEncoder().encode(pluginId))}`;
}

/** `pluginKeyOf` 的逆变换。 */
export function pluginIdOf(pluginKey: string): string {
  if (!pluginKey.startsWith('p_')) {
    throw new TypeError('插件键必须以 p_ 开头。');
  }
  const decoded = new TextDecoder('utf-8', { fatal: true }).decode(
    decodeBase64Url(pluginKey.slice(2)),
  );
  if (pluginKeyOf(decoded) !== pluginKey) {
    throw new TypeError('插件键不是规范编码。');
  }
  return decoded;
}
