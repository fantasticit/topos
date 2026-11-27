import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { SessionEvent } from '@topos/core';
import type { ToposHost } from './host.js';
import { HostError } from './errors.js';
import { decodeTaskBlob, parseTaskFile, taskFileDigest, type TaskFile } from './task-file.js';
import { publishTaskSeed } from './task-seed.js';

export interface ImportPreview {
  previewId: string;
  digest: string;
  targetWorkspaceId: string;
  expiresAt: number;
  tasks: {
    key: string;
    title?: string;
    messageCount: number;
    evidenceCount: number;
    missingAttachmentCount: number;
  }[];
}
interface StoredPreview extends ImportPreview {
  input: string;
  userId: string;
}
export interface ImportJobItem {
  key: string;
  title?: string;
  targetSessionId: string;
  state: 'pending' | 'writing' | 'committed' | 'failed' | 'cancelled';
  error?: string;
}
export interface ImportJob {
  jobId: string;
  previewId: string;
  digest: string;
  targetWorkspaceId: string;
  status: 'running' | 'completed' | 'partial' | 'failed' | 'cancelled';
  items: ImportJobItem[];
}
function root(host: ToposHost) {
  return host.process.layout.user(host.userId).dataDir('task-import');
}
function previewKey(host: ToposHost, id: string) {
  host.process.layout.session(host.userId, 'validation', id);
  return path.join(root(host), 'previews', `${id}.json`);
}
function jobKey(host: ToposHost, id: string) {
  host.process.layout.session(host.userId, 'validation', id);
  return path.join(root(host), 'jobs', `${id}.json`);
}
function jobIdOf(requestId: string) {
  if (requestId.length < 1 || requestId.length > 256) {
    throw new HostError('INVALID_PARAMS', '导入请求无效。请重新预览任务文件。');
  }
  return taskFileDigest(requestId);
}
async function targetOf(host: ToposHost, workspaceId: string) {
  const paths = host.process.layout.workspace(host.userId, workspaceId);
  if (!(await host.process.docs.exists(paths.manifest))) {
    throw new HostError('WORKSPACE_NOT_FOUND', '目标工作区不存在。请重新选择工作区并预览文件。');
  }
  return host.workspaceOf(workspaceId);
}
export async function previewTaskImport(
  host: ToposHost,
  raw: string,
  targetWorkspaceId: string,
): Promise<ImportPreview> {
  await targetOf(host, targetWorkspaceId);
  const file = parseTaskFile(raw);
  const input = await host.process.blobs.put(Buffer.from(raw));
  const preview: StoredPreview = {
    previewId: randomUUID(),
    userId: host.userId,
    input: input.locator,
    digest: taskFileDigest(raw),
    targetWorkspaceId,
    expiresAt: Date.now() + 15 * 60_000,
    tasks: file.tasks.map((task) => ({
      key: task.key,
      ...(task.title === undefined ? {} : { title: task.title }),
      messageCount: task.messages.length,
      evidenceCount: task.evidence.length,
      missingAttachmentCount: task.messages
        .flatMap((item) => item.attachments ?? [])
        .filter(
          (attachment) =>
            file.blobs.find((blob) => blob.key === attachment.blobKey)?.base64 === undefined,
        ).length,
    })),
  };
  await host.process.docs.write(previewKey(host, preview.previewId), JSON.stringify(preview));
  return {
    previewId: preview.previewId,
    digest: preview.digest,
    targetWorkspaceId,
    expiresAt: preview.expiresAt,
    tasks: preview.tasks,
  };
}
async function readPreview(host: ToposHost, id: string): Promise<StoredPreview> {
  const raw = await host.process.docs.read(previewKey(host, id));
  if (raw === null) {
    throw new HostError('PREVIEW_EXPIRED', '导入预览已失效。请重新选择任务文件。');
  }
  const preview = JSON.parse(raw) as StoredPreview;
  if (preview.userId !== host.userId) {
    throw new HostError('IMPORT_SCOPE', '当前用户无法访问此导入。请重新选择任务文件。');
  }
  return preview;
}
async function restoredFile(host: ToposHost, preview: StoredPreview): Promise<TaskFile> {
  const input = await host.process.blobs.get(preview.input);
  if (taskFileDigest(input) !== preview.digest) {
    throw new HostError('INPUT_CHANGED', '导入文件校验失败。请重新预览原文件。');
  }
  return parseTaskFile(Buffer.from(input).toString('utf8'));
}
async function messageEvents(
  host: ToposHost,
  file: TaskFile,
  taskKey: string,
): Promise<SessionEvent[]> {
  const task = file.tasks.find((item) => item.key === taskKey)!;
  const events: SessionEvent[] = [];
  for (const message of task.messages) {
    const at = message.at === undefined ? {} : { at: message.at };
    if (message.role === 'assistant') {
      events.push({ type: 'assistant.message', text: message.text, ...at });
      continue;
    }
    const attachments = [];
    for (const attachment of message.attachments ?? []) {
      const blob = file.blobs.find((item) => item.key === attachment.blobKey)!;
      const bytes = decodeTaskBlob(blob);
      if (bytes === undefined) {
        throw new HostError(
          'ATTACHMENT_MISSING',
          '任务缺少附件内容，尚未导入。请包含附件重新导出后重试。',
        );
      }
      const ref = await host.process.blobs.put(bytes);
      attachments.push({
        locator: ref.locator,
        ...(attachment.mediaType === undefined ? {} : { mediaType: attachment.mediaType }),
      });
    }
    events.push({
      type: 'user.message',
      text: message.text,
      inputId: randomUUID(),
      ...at,
      ...(attachments.length ? { attachments } : {}),
    });
  }
  return events;
}
async function runItem(
  host: ToposHost,
  job: ImportJob,
  item: ImportJobItem,
  file: TaskFile,
): Promise<void> {
  const cancelKey = `${jobKey(host, job.jobId)}.cancel`;
  const published = path.join(
    host.process.layout.session(host.userId, job.targetWorkspaceId, item.targetSessionId).dir,
    'task-import.json',
  );
  const marker = await host.process.docs.read(published);
  if (
    marker !== null &&
    (JSON.parse(marker) as { importId: string }).importId === `${job.jobId}:${item.key}`
  ) {
    item.state = 'committed';
    return;
  }
  if (await host.process.docs.exists(cancelKey)) {
    item.state = 'cancelled';
    return;
  }
  item.state = 'writing';
  await host.process.docs.write(jobKey(host, job.jobId), JSON.stringify(job));
  try {
    const task = file.tasks.find((entry) => entry.key === item.key)!;
    const events = await messageEvents(host, file, item.key);
    if (await host.process.docs.exists(cancelKey)) {
      item.state = 'cancelled';
      return;
    }
    await publishTaskSeed(
      host,
      {
        workspaceId: job.targetWorkspaceId,
        sessionId: item.targetSessionId,
        importId: `${job.jobId}:${item.key}`,
        events,
        evidence: task.evidence,
        ...(task.title === undefined ? {} : { title: task.title }),
      },
      undefined,
      () => host.process.docs.exists(cancelKey),
    );
    item.state = 'committed';
  } catch (error) {
    item.state =
      error instanceof HostError && error.code === 'IMPORT_CANCELLED' ? 'cancelled' : 'failed';
    item.error = error instanceof HostError ? error.code : 'IMPORT_WRITE_FAILED';
  }
}
function finish(job: ImportJob) {
  const committed = job.items.filter((item) => item.state === 'committed').length;
  if (committed === job.items.length) {
    job.status = 'completed';
    return;
  }
  if (committed > 0) {
    job.status = 'partial';
    return;
  }
  job.status = job.items.some((item) => item.state === 'cancelled') ? 'cancelled' : 'failed';
}
async function continueJob(host: ToposHost, job: ImportJob, file: TaskFile): Promise<ImportJob> {
  await targetOf(host, job.targetWorkspaceId);
  for (const item of job.items) {
    if (item.state !== 'committed') {
      await runItem(host, job, item, file);
    }
    await host.process.docs.write(jobKey(host, job.jobId), JSON.stringify(job));
  }
  finish(job);
  await host.process.docs.write(jobKey(host, job.jobId), JSON.stringify(job));
  host.emitCatalog('sessions');
  return job;
}
export async function commitTaskImport(
  host: ToposHost,
  previewId: string,
  targetWorkspaceId: string,
  keys: readonly string[],
  requestId: string,
): Promise<ImportJob> {
  const id = jobIdOf(requestId);
  const docs = host.process.docs;
  if (docs.runExclusive === undefined || host.process.storage.id !== 'local') {
    throw new HostError('IMPORT_UNAVAILABLE', '当前存储不支持本机任务导入。请使用本机存储后重试。');
  }
  return docs.runExclusive(`${jobKey(host, id)}.lease`, async () => {
    const previous = await docs.read(jobKey(host, id));
    const preview = await readPreview(host, previewId);
    if (preview.targetWorkspaceId !== targetWorkspaceId) {
      throw new HostError('IMPORT_SCOPE', '目标工作区已改变。请重新预览任务文件。');
    }
    const file = await restoredFile(host, preview);
    const job: ImportJob =
      previous === null
        ? {
            jobId: id,
            previewId,
            digest: preview.digest,
            targetWorkspaceId,
            status: 'running',
            items: [...new Set(keys)].map((key) => ({
              key,
              ...(file.tasks.find((task) => task.key === key)?.title === undefined
                ? {}
                : { title: file.tasks.find((task) => task.key === key)!.title! }),
              targetSessionId: randomUUID(),
              state: 'pending',
            })),
          }
        : (JSON.parse(previous) as ImportJob);
    if (
      job.previewId !== previewId ||
      job.targetWorkspaceId !== targetWorkspaceId ||
      JSON.stringify(job.items.map((item) => item.key)) !== JSON.stringify([...new Set(keys)])
    ) {
      throw new HostError('IMPORT_CONFLICT', '该请求已用于另一组任务。请重新发起导入。');
    }
    if (
      job.items.length === 0 ||
      job.items.some((item) => !file.tasks.some((task) => task.key === item.key))
    ) {
      throw new HostError('INVALID_PARAMS', '没有可导入的任务。请在预览中选择有效任务。');
    }
    if (previous !== null && job.status !== 'running') {
      return job;
    }
    if (previous === null && preview.expiresAt < Date.now()) {
      throw new HostError('PREVIEW_EXPIRED', '导入预览已过期。请重新选择任务文件。');
    }
    return continueJob(host, job, file);
  });
}
export async function readTaskImport(
  host: ToposHost,
  requestId: string,
): Promise<ImportJob | null> {
  const raw = await host.process.docs.read(jobKey(host, jobIdOf(requestId)));
  return raw === null ? null : (JSON.parse(raw) as ImportJob);
}
export async function cancelTaskImport(host: ToposHost, requestId: string): Promise<void> {
  await host.process.docs.write(`${jobKey(host, jobIdOf(requestId))}.cancel`, 'true');
}
export async function discardTaskPreview(host: ToposHost, previewId: string): Promise<void> {
  const active = await host.process.docs.list(path.join(root(host), 'jobs'));
  for (const key of active.filter((one) => one.endsWith('.json'))) {
    const raw = await host.process.docs.read(key);
    const job = raw === null ? undefined : (JSON.parse(raw) as ImportJob);
    if (job?.previewId === previewId) {
      return;
    }
  }
  await host.process.docs.delete(previewKey(host, previewId));
}

/** 启动时按持久发布标记恢复；不重新分配目标身份，也不重放旧授权。 */
export async function recoverTaskImports(host: ToposHost): Promise<ImportJob[]> {
  const docs = host.process.docs;
  if (host.process.storage.id !== 'local' || docs.runExclusive === undefined) {
    return [];
  }
  const results: ImportJob[] = [];
  for (const key of (await docs.list(path.join(root(host), 'jobs'))).filter((one) =>
    one.endsWith('.json'),
  )) {
    await docs.runExclusive(`${key}.lease`, async () => {
      const raw = await docs.read(key);
      if (raw === null) {
        return;
      }
      const job = JSON.parse(raw) as ImportJob;
      if (job.status === 'running') {
        const preview = await readPreview(host, job.previewId);
        await continueJob(host, job, await restoredFile(host, preview));
      }
      results.push(job);
    });
  }
  return results;
}
