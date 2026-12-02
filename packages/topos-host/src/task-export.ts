import { openSessionLog } from '@topos/core';
import { PROTOCOL_MAJOR_VERSION, PROTOCOL_MINOR_VERSION } from '@topos/core/protocol';
import type { ToposHost } from './host.js';
import { HostError } from './errors.js';
import { requireTaskWorkspace, type TaskRef } from './task-metadata.js';
import { readTaskTitle } from './task-title.js';
import { readTaskEvidence } from './task-evidence.js';
import { exportTaskExtension } from './task-extension-export.js';
import {
  parseTaskFile,
  taskFileDigest,
  type TaskFile,
  type TaskFileBlob,
  type TaskFileEntry,
} from './task-file.js';

async function exportOne(
  host: ToposHost,
  ref: TaskRef,
  includeAttachments: boolean,
  blobs: Map<string, TaskFileBlob>,
): Promise<TaskFileEntry> {
  const workspace = await requireTaskWorkspace(host, ref);
  const live = host.sessions.get(ref.sessionId);
  if (
    live?.workspaceId === ref.workspaceId &&
    ['running', 'queued', 'needs-input'].includes(live.phase)
  ) {
    throw new HostError('TASK_BUSY', '任务仍在执行或等待确认。请结束当前运行后再导出。');
  }
  const task: TaskFileEntry = {
    key: `${ref.workspaceId}:${ref.sessionId}`,
    origin: ref,
    messages: [],
    evidence: await readTaskEvidence(host, ref),
  };
  const title = await readTaskTitle(host, ref);
  if (title !== undefined) {
    task.title = title;
  }
  for await (const stored of openSessionLog({
    store: workspace.events,
    sessionId: ref.sessionId,
  }).read()) {
    const event = stored.value;
    const key = String(stored.seq);
    const at = event.at === undefined ? {} : { at: event.at };
    if (event.type === 'user.message') {
      const attachments = [];
      for (const attachment of event.attachments ?? []) {
        const bytes = await host.process.blobs.get(attachment.locator);
        const blobKey = taskFileDigest(bytes);
        blobs.set(blobKey, {
          key: blobKey,
          sha256: blobKey,
          bytes: bytes.length,
          ...(attachment.mediaType === undefined ? {} : { mediaType: attachment.mediaType }),
          ...(includeAttachments ? { base64: Buffer.from(bytes).toString('base64') } : {}),
        });
        attachments.push({
          blobKey,
          ...(attachment.mediaType === undefined ? {} : { mediaType: attachment.mediaType }),
        });
      }
      task.messages.push({
        key,
        role: 'user',
        text: event.text,
        ...at,
        ...(attachments.length ? { attachments } : {}),
      });
    }
    if (event.type === 'assistant.message') {
      task.messages.push({ key, role: 'assistant', text: event.text ?? '', ...at });
      for (const call of event.toolCalls ?? []) {
        task.evidence.push({
          key: `${key}:${call.callId}`,
          text: JSON.stringify({ name: call.name, input: call.input }),
          ...at,
        });
      }
    }
    if (event.type === 'tool.result') {
      task.evidence.push({ key, text: event.output, ...at });
    }
    if (event.type === 'extension') {
      task.evidence.push(...exportTaskExtension(event, key));
    }
  }
  return task;
}
export async function exportTaskFile(
  host: ToposHost,
  refs: readonly TaskRef[],
  includeAttachments = false,
): Promise<string> {
  const blobs = new Map<string, TaskFileBlob>();
  const tasks: TaskFileEntry[] = [];
  for (const ref of refs) {
    tasks.push(await exportOne(host, ref, includeAttachments, blobs));
  }
  const file: TaskFile = {
    format: 'topos-task',
    version: { major: 1, minor: 0 },
    protocol: { major: PROTOCOL_MAJOR_VERSION, minor: PROTOCOL_MINOR_VERSION },
    exportedAt: Date.now(),
    tasks,
    blobs: [...blobs.values()],
  };
  const raw = JSON.stringify(file);
  parseTaskFile(raw);
  return raw;
}
