/** Node 22 的标准 Web Crypto；媒体对象和品牌目录使用同一 SHA-256 口径。 */
export async function mediaDigest(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
