import type { ToposHost } from './host.js';
import { HostError } from './errors.js';
import path from 'node:path';

export interface LocalExportDestinationAccess {
  /** 原生选择器签发的令牌；实现负责连接归属、取消和目标路径授权。 */
  resolve(token: string, kind: 'usage' | 'diagnostics', owner: object): Promise<string>;
}
const accesses = new WeakMap<ToposHost, LocalExportDestinationAccess>();
export function installLocalExportDestinationAccess(
  host: ToposHost,
  access: LocalExportDestinationAccess,
) {
  accesses.set(host, access);
}
export async function resolveExportDestination(
  host: ToposHost,
  token: string,
  kind: 'usage' | 'diagnostics',
  owner: object,
) {
  const access = accesses.get(host);
  if (access === undefined) {
    throw new HostError(
      'EXPORT_DESTINATION_UNAVAILABLE',
      '文件保存功能暂不可用。请保留预览内容，恢复桌面连接后重试。',
    );
  }
  const target = await access.resolve(token, kind, owner);
  if (!path.isAbsolute(target)) {
    throw new HostError('EXPORT_DESTINATION_INVALID', '文件保存位置无效。请重新选择目标文件。');
  }
  return target;
}
