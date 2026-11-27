import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ToposHost } from './host.js';
import { exportTaskFile } from './task-export.js';
import { publishLocalExport } from './local-export.js';
import { readStoragePreferences } from './storage/preferences.js';
import { validateStorageDirectory } from './storage/directories.js';
import { requiredString } from './json-rpc.js';
import { onlyKeys } from './local-document.js';
import { HostError } from './errors.js';
/** 消费已保存并重新验证的位置；没有默认值时交还文件选择器，不推断授权。 */
export async function saveTaskExport(
  host: ToposHost,
  params: Record<string, unknown>,
  signal?: AbortSignal,
) {
  onlyKeys(params, ['workspaceId', 'sessionId', 'includeAttachments']);
  signal?.throwIfAborted();
  if (params.includeAttachments !== undefined && typeof params.includeAttachments !== 'boolean') {
    throw new HostError('INVALID_PARAMS', '附件选择无效，请重新选择导出范围。');
  }
  const workspaceId = requiredString(params, 'workspaceId'),
    sessionId = requiredString(params, 'sessionId');
  await host.workspaceOf(workspaceId);
  const directory = (await readStoragePreferences(host.process.docs, host.userId)).directories
    .exports;
  if (directory === undefined) {
    return { state: 'destination-required' as const };
  }
  const resolved = await validateStorageDirectory(host.process, directory);
  const content = await exportTaskFile(
    host,
    [{ workspaceId, sessionId }],
    params.includeAttachments === true,
  );
  const file = path.join(resolved, `task-${randomUUID()}.json`);
  return { state: 'exported' as const, ...(await publishLocalExport(file, content, signal)) };
}
