import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { realpath, stat } from 'node:fs/promises';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import {
  controlContribution,
  scopedDocuments,
  type PluginControlContext,
} from '@topos/plugin-node-api';
export const CODE_METHODS = [
  'code-intelligence.probe',
  'code-intelligence.configure',
  'code-intelligence.quick-info',
] as const;
async function serverPath(c: PluginControlContext, workspaceId: string) {
  const root = await c.workspace?.rootOf(workspaceId);
  if (root === undefined) {
    throw new ControlError('WORKSPACE_UNAVAILABLE', '工作区不可访问，请重新选择。');
  }
  const canonical = await realpath(root);
  const server = await realpath(path.join(root, 'node_modules/typescript/lib/tsserver.js')).catch(
    () => null,
  );
  if (
    server === null ||
    !server.startsWith(canonical + path.sep) ||
    !(await stat(server)).isFile()
  ) {
    return undefined;
  }
  return { root: canonical, server };
}
async function codeLocation(installed: { root: string }, p: Record<string, unknown>) {
  const file = await realpath(path.resolve(installed.root, requiredString(p, 'path')));
  if (!file.startsWith(installed.root + path.sep) || !/\.[cm]?[jt]sx?$/u.test(file)) {
    throw new ControlError('ACCESS_DENIED', '所选代码文件不在当前工作区内。');
  }
  const line = Number(p.line);
  const offset = Number(p.offset);
  if (![line, offset].every((n) => Number.isSafeInteger(n) && n > 0)) {
    throw new ControlError('INVALID_PARAMS', '代码位置无效，请重新选择。');
  }
  return { file, line, offset };
}
async function startQuery(
  child: { write(text: string): Promise<void> },
  file: string,
  line: number,
  offset: number,
) {
  await child.write(
    `${JSON.stringify({ seq: 1, type: 'request', command: 'open', arguments: { file } })}\n`,
  );
  await child.write(
    `${JSON.stringify({
      seq: 2,
      type: 'request',
      command: 'quickinfo',
      arguments: { file, line, offset },
    })}\n`,
  );
}
async function quickInfo(c: PluginControlContext, workspaceId: string, p: Record<string, unknown>) {
  const installed = await serverPath(c, workspaceId);
  if (installed === undefined || c.processTasks === undefined) {
    throw new ControlError(
      'TOOLCHAIN_UNAVAILABLE',
      '未发现可用的本机 TypeScript 语言服务，请安装工具链后重新检测。',
    );
  }
  const { file, line, offset } = await codeLocation(installed, p);
  const attachment = await c.processTasks.open({ workspaceId, operationId: crypto.randomUUID() });
  let buffer = '';
  let settled = false;
  let child: Awaited<ReturnType<typeof attachment.processes.launch>> | undefined;
  let resolve!: (v: unknown) => void;
  let reject!: (error: unknown) => void;
  const response = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  const decoder = new StringDecoder('utf8');
  const accept = (bytes: Uint8Array) => {
    buffer += decoder.write(Buffer.from(bytes));
    if (Buffer.byteLength(buffer) > 1024 * 1024) {
      reject(new Error('language output limit'));
      return;
    }
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const text of lines) {
      if (!text.trim().startsWith('{')) {
        continue;
      }
      try {
        const message = JSON.parse(text) as {
          type: string;
          request_seq?: number;
          success?: boolean;
          body?: unknown;
        };
        if (message.type === 'response' && message.request_seq === 2) {
          settled = true;
          if (message.success) {
            resolve(message.body);
          } else {
            reject(new Error('query failed'));
          }
        }
      } catch (error) {
        reject(error);
      }
    }
  };
  try {
    child = await attachment.processes.launch({
      requestId: 'language-service',
      executableId: 'node',
      args: [installed.server, '--disableAutomaticTypingAcquisition'],
      inheritEnvKeys: ['PATH', 'LANG'],
      cwdKind: 'workspace',
      cwdReference: attachment.processes.workspaceCwd,
      network: false,
      gui: false,
      signals: ['terminate'],
      readyDeadlineMs: 5000,
      health: 'process',
      restart: { maxAttempts: 0, windowMs: 60000 },
      stdout: accept,
      stderr: () => undefined,
    });
    const abort = () => {
      reject(new Error('query cancelled'));
      void child?.stop();
    };
    const timer = setTimeout(abort, 15000);
    c.signal?.addEventListener('abort', abort, { once: true });
    try {
      void child.exited.then(() => {
        if (!settled) {
          reject(new Error('language service exited'));
        }
      });
      c.signal?.throwIfAborted();
      await startQuery(child, file, line, offset);
      return await response;
    } finally {
      clearTimeout(timer);
      c.signal?.removeEventListener('abort', abort);
    }
  } finally {
    await child?.stop();
    await attachment.close();
  }
}
export const codeControl = controlContribution(
  CODE_METHODS,
  async (c, method, p) => {
    const workspaceId = requiredString(p, 'workspaceId');
    const store = scopedDocuments<{ enabled: boolean }>(c, 'code-intelligence');
    if (method === 'code-intelligence.probe') {
      return {
        available: (await serverPath(c, workspaceId)) !== undefined && c.processTasks !== undefined,
        automaticDownload: false,
        document: await store.read(workspaceId),
      };
    }
    if (method === 'code-intelligence.configure') {
      if (typeof p.enabled !== 'boolean') {
        throw new ControlError('INVALID_PARAMS', '请明确是否启用代码智能。');
      }
      return store.write(workspaceId, Number(p.expectedRevision), { enabled: p.enabled });
    }
    if ((await store.read(workspaceId))?.value.enabled !== true) {
      throw new ControlError('CAPABILITY_DISABLED', '代码智能未启用，请先启用后重试。');
    }
    return quickInfo(c, workspaceId, p);
  },
  { dataScope: 'user' },
);
