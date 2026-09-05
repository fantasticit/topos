import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import type { ToposHost } from './host.js';
import { HostError } from './errors.js';
import { revealCommandOf, revealPath } from './reveal.js';

async function exportDirectory(host: ToposHost): Promise<string> {
  const dir = path.join(host.process.layout.user(host.userId).security, 'exports');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if ((await lstat(dir)).isSymbolicLink()) {
    throw new HostError(
      'SECURITY_EXPORT_UNSAFE_PATH',
      '审计导出目录不能是链接。本次导出未执行，请检查用户数据目录后重试。',
    );
  }
  return dir;
}

/** 由宿主落盘并返回可核验的路径；不依赖 WebView 的 Blob 下载支持。 */
export async function saveSecurityExport(
  host: ToposHost,
  format: 'csv' | 'jsonl',
  content: string,
): Promise<{ path: string }> {
  const dir = await exportDirectory(host);
  const target = path.join(dir, `audit-${randomUUID()}.${format}`);
  const handle = await open(target, 'wx', 0o600);
  try {
    await handle.writeFile(content, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  return { path: target };
}

/** 只打开宿主固定的导出目录，不接受客户端提供的任意路径。 */
export async function revealSecurityExports(host: ToposHost): Promise<{ path: string }> {
  const dir = await exportDirectory(host);
  const command = revealCommandOf(process.platform, dir, false);
  if (command === undefined) {
    throw new HostError(
      'REVEAL_UNSUPPORTED',
      `无法打开审计导出目录，当前平台没有文件管理器入口。请手动前往 ${dir}。`,
    );
  }
  await revealPath(command);
  return { path: dir };
}
