import path from 'node:path';
import type { ToposHost } from './host.js';
import { requireTaskWorkspace, type TaskRef } from './task-metadata.js';
import type { TaskFileEvidence } from './task-file.js';
import { HostError } from './errors.js';

/** 导入证据仅作为静态历史展示，绝不送进工具或权限执行路径。 */
export async function readTaskEvidence(host: ToposHost, ref: TaskRef): Promise<TaskFileEvidence[]> {
  const workspace = await requireTaskWorkspace(host, ref);
  const dir = workspace.process.layout.session(host.userId, ref.workspaceId, ref.sessionId).dir;
  const raw = await workspace.process.docs.read(path.join(dir, 'task-import.json'));
  if (raw === null) {
    return [];
  }
  try {
    const value = JSON.parse(raw) as { schemaVersion: number; evidence: TaskFileEvidence[] };
    if (
      value.schemaVersion !== 1 ||
      !Array.isArray(value.evidence) ||
      value.evidence.some(
        (item) =>
          typeof item.key !== 'string' ||
          typeof item.text !== 'string' ||
          (item.at !== undefined && !Number.isFinite(item.at)),
      )
    ) {
      throw new Error('invalid');
    }
    return value.evidence;
  } catch {
    throw new HostError(
      'INVALID_TASK_EVIDENCE',
      '历史记录无法读取。请保留原数据并重新导入源文件。',
    );
  }
}
