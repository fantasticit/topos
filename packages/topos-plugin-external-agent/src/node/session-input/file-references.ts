import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';

import { resolveWithinWorkspace, type SessionContext } from '@topos/core';

import { DEFAULT_UPLOADS_DIRNAME } from '@topos/core/protocol';

import { externalInputsRootOf } from '../data-dirs.js';
import {
  ExternalFileLibraryUnavailableError,
  type ExternalFileLibrary,
} from '../../file-library.js';

const MAX_REFERENCE_BYTES = 64 * 1024 * 1024;
const MAX_REFERENCES = 16;

/** 落盘副本的文件名只取原名的扩展名；不安全字符与上传落盘同一份替换规则。 */
const UNSAFE_NAME_CHARS = '<>:"|?*{}';

function safeExtensionOf(label: string): string {
  const base = path.posix.basename(label.replaceAll('\\', '/')).trim();
  if (base === '' || base === '.' || base === '..') {
    return '';
  }
  const safe = [...base]
    .map((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code < 0x20 || code === 0x7f || UNSAFE_NAME_CHARS.includes(ch) ? '_' : ch;
    })
    .join('');
  return path.extname(safe);
}

/** 工作区引用先形成独立交付副本，外部 CLI 不依赖当前 cwd 解读相对路径。 */
export async function externalFileReferences(
  owner: SessionContext,
  text: string,
  userId: string,
  files: ExternalFileLibrary | undefined,
): Promise<string> {
  const matches = [...text.matchAll(/@file\{([^{}|]+)(?:\|([^{}]*))?\}/gu)];
  if (matches.length === 0) {
    return text;
  }
  if (matches.length > MAX_REFERENCES) {
    throw new Error('一次最多引用 16 份文件，请分批发送。');
  }
  const scope = createHash('sha256')
    .update(JSON.stringify([userId, owner.workspace.workspaceId, owner.sessionId]))
    .digest('hex');
  const directory = path.join(
    externalInputsRootOf(owner.workspace.process.layout, userId),
    scope,
    randomUUID(),
  );
  const references: {
    start: number;
    end: number;
    replacement: string;
    bytes: Uint8Array;
    name: string;
  }[] = [];
  let totalBytes = 0;
  for (const matched of matches) {
    const id = matched[1]!;
    const bytes = await referenceBytes(owner, id, files);
    totalBytes += bytes.length;
    if (totalBytes > MAX_REFERENCE_BYTES) {
      throw new Error('本次引用文件合计超过 64 MiB，请分批发送。');
    }
    const label = matched[2] || id;
    const name = `${createHash('sha256').update(bytes).digest('hex')}${safeExtensionOf(label)}`;
    references.push({
      start: matched.index,
      end: matched.index + matched[0].length,
      bytes,
      name,
      replacement: `文件引用 ${JSON.stringify({ name: label, path: path.join(directory, name).replaceAll('\\', '/') })}`,
    });
  }
  await mkdir(directory, { recursive: true });
  for (const entry of references) {
    await writeFile(path.join(directory, entry.name), entry.bytes);
  }
  let result = text;
  for (const entry of references.reverse()) {
    result = result.slice(0, entry.start) + entry.replacement + result.slice(entry.end);
  }
  return result;
}

const UNAVAILABLE_REFERENCE = '引用的文件已不可用，请在资料库中确认或重新上传。';

async function referenceBytes(
  owner: SessionContext,
  id: string,
  files: ExternalFileLibrary | undefined,
): Promise<Uint8Array> {
  if (id.startsWith(`${DEFAULT_UPLOADS_DIRNAME}/`)) {
    const file = resolveWithinWorkspace(
      owner.workspace.scope.root,
      id,
      owner.workspace.process.pathResolver,
    );
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const raw of createReadStream(file)) {
      const chunk = Buffer.from(raw as Uint8Array);
      size += chunk.length;
      if (size > MAX_REFERENCE_BYTES) {
        throw new Error('引用文件超过 64 MiB，请缩小文件或在任务中提供明确的文件路径。');
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  /*
   * 不是上传目录里的路径，就是资料库里的一份文件：经插件间调用到资料库插件取字节，
   * 大小上限交给对方判断。对方缺席即明确不可用。
   */
  if (files === undefined) {
    throw new Error(UNAVAILABLE_REFERENCE);
  }
  try {
    const fetched = await files.fetchReference({
      workspaceId: owner.workspace.workspaceId,
      id,
      maxBytes: MAX_REFERENCE_BYTES,
    });
    return fetched.content;
  } catch (error) {
    if (error instanceof ExternalFileLibraryUnavailableError) {
      throw new Error(UNAVAILABLE_REFERENCE, { cause: error });
    }
    throw error;
  }
}
