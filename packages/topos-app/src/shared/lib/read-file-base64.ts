/**
 * 文件内容 → base64。
 *
 * 控制面是 JSON-RPC，塞不下裸字节；base64 是两端都不必再商量的那一种表示。
 * `readAsDataURL` 会带一段 `data:<mime>;base64,` 前缀，这里剥掉——宿主要的是内容，
 * 不是一个自称类型的信封（类型由文件名与它自己的探测说了算）。
 */
export function readFileBase64(file: Blob): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = typeof reader.result === 'string' ? reader.result : '';
      const comma = value.indexOf(',');
      resolve(comma === -1 ? undefined : value.slice(comma + 1));
    };
    reader.onerror = () => resolve(undefined);
    reader.readAsDataURL(file);
  });
}
