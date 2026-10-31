/** 去掉组织前缀与 `:free` 一类标签，并转小写。网关常把同一模型写成 `org/model:tag`。 */
export function shortIdOf(remoteId: string): string {
  const last = remoteId.toLowerCase().split('/').at(-1) ?? '';
  return last.split(':')[0]?.split('@')[0] ?? '';
}

/** `model-20261017`、`model-2026-10-17` 都回到 `model`。 */
export function withoutDateSuffix(shortId: string): string {
  return shortId.replace(/-(\d{4}-\d{2}-\d{2}|\d{8})$/, '');
}

/** 解析不了就是 `undefined`：自建网关的地址可能根本不是标准 URL。 */
export function hostOf(url: string | undefined): string | undefined {
  if (url === undefined) {
    return undefined;
  }
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}
