import path from 'node:path';
import type { ToposHost } from '../host.js';

/** 只计当前用户 DocStore 中实际可 stat 的文件，不把未知占用当成零。 */
export async function storageUsage(host: ToposHost) {
  const docs = host.process.docs;
  const parts = { history: 0, backups: 0, other: 0 };
  const issues: string[] = [];
  const prefix = path.relative(host.process.home, host.process.layout.user(host.userId).dir);
  if (!docs.stat) {
    return {
      checkedAt: Date.now(),
      parts: null,
      complete: false,
      issues: ['当前存储不支持文件计量。'],
    };
  }
  for (const key of await docs.list(prefix)) {
    try {
      const info = await docs.stat(key);
      if (!info) {
        issues.push('部分文件已变化，请刷新占用。');
        continue;
      }
      const part = usagePart(key);
      parts[part] += info.bytes;
    } catch {
      issues.push('部分文件无法计量，请检查文件权限。');
    }
  }
  return { checkedAt: Date.now(), parts, complete: issues.length === 0, issues };
}
function usagePart(key: string): 'history' | 'backups' | 'other' {
  if (key.includes('/desktop-storage/backups/')) {
    return 'backups';
  }
  return key.includes('/sessions-v') ? 'history' : 'other';
}
