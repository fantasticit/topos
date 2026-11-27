/** 保存顺序就是输入顺序；失败必须可见，但不能阻断后续草稿。 */
export function draftQueue(write: (body: string) => Promise<void>) {
  let pending = Promise.resolve();
  return {
    put(body: string) {
      const result = pending.catch(() => undefined).then(() => write(body));
      pending = result;
      return result;
    },
    flush: () => pending,
  };
}
export function relativeFile(current: string, href: string, files: readonly string[]) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/iu.test(href)) {
    return undefined;
  }
  const parts = current.split('/').slice(0, -1);
  let path: string;
  try {
    path = decodeURIComponent(href.split('#')[0]!.split('?')[0]!);
  } catch {
    return undefined;
  }
  for (const part of path.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) {
        return undefined;
      }
    } else if (part !== '' && part !== '.') {
      parts.push(part);
    }
  }
  const target = parts.join('/');
  return files.includes(target) ? target : undefined;
}
