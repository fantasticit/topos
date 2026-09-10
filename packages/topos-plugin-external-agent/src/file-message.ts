/** 本地文件链接由文件卡片承接；不扩大 Markdown 对任意文件地址的访问权限。 */
export function externalFileMessage(text: string): string {
  return text.replace(
    /\[([^\]\n]+)\]\((?:file:\/\/\/|[a-zA-Z]:[\\/]|\/[a-zA-Z]:\/)[^\n)]*\)/gu,
    '$1',
  );
}

/** 候选路径只供宿主在任务目录内核验；链接本身不授予读取权限。 */
export function externalFilePaths(text: string): string[] {
  const paths: string[] = [];
  for (const match of text.matchAll(/\[[^\]\n]+\]\(([^\n)]+)\)/gu)) {
    let target = match[1]!.trim();
    if (target.startsWith('<') && target.endsWith('>')) {
      target = target.slice(1, -1);
    }
    if (/^https?:/iu.test(target)) {
      continue;
    }
    target = target
      .replace(/^file:\/\/\//iu, '')
      .replace(/^\/(?=[a-zA-Z]:[\\/])/u, '')
      .replace(/#L?\d+(?:C\d+)?$/u, '')
      .replace(/:\d+(?::\d+)?$/u, '');
    try {
      target = decodeURIComponent(target);
    } catch {
      continue;
    }
    if (!target.includes('\0') && /(?:^|[\\/])[^\\/]+\.[a-zA-Z0-9]{1,12}$/u.test(target)) {
      paths.push(target);
    }
  }
  return [...new Set(paths)];
}
