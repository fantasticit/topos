/**
 * 界面侧的随机标识：RFC 4122 v4 格式（122 位随机），只用 `crypto.getRandomValues`。
 *
 * 不用 `crypto.randomUUID`：它只在安全上下文里存在，而界面文档跑在 `sandbox="allow-scripts"`
 * 的不透明源里，是不是安全上下文取决于承载它的父页面——桌面壳的父源是否算安全上下文
 * 没有被核实过，不能拿整条连接去赌。`getRandomValues` 在非安全上下文里同样可用。
 */
export function randomSurfaceId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
