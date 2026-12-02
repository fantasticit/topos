import { assertSafePathSegment, userDataDocKey } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import type { PluginControlContext } from './index.js';

export interface ScopedDocument<T> {
  readonly revision: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly value: T;
}

function decodeDocument<T>(text: string, id: string): ScopedDocument<T> {
  let result: {
    version?: number;
    id?: string;
    revision?: number;
    createdAt?: number;
    updatedAt?: number;
    value?: T;
  };
  try {
    result = JSON.parse(text) as typeof result;
  } catch {
    throw new ControlError('STATE_CORRUPT', '记录无法读取，请保留文件并恢复有效备份。');
  }
  if (
    result === null ||
    typeof result !== 'object' ||
    result.version !== 1 ||
    result.id !== id ||
    !Number.isSafeInteger(result.createdAt) ||
    !Number.isSafeInteger(result.updatedAt) ||
    result.createdAt! < 0 ||
    result.updatedAt! < result.createdAt! ||
    !Number.isSafeInteger(result.revision) ||
    result.revision! < 1 ||
    result.value === undefined
  ) {
    throw new ControlError('STATE_CORRUPT', '记录无法读取，请保留文件并恢复有效备份。');
  }
  return {
    revision: result.revision!,
    value: result.value,
    createdAt: result.createdAt!,
    updatedAt: result.updatedAt!,
  };
}

/** 当前用户下的插件自有小文档；命名空间必须由调用插件在发行清单声明。 */
export function scopedDocuments<T>(context: PluginControlContext, namespace: string) {
  const runtime = context.runtime;
  const userId = context.userId;
  if (runtime === undefined || userId === undefined) {
    throw new ControlError('SCOPE_UNAVAILABLE', '当前数据访问不可用，请重新打开应用后重试。');
  }
  const active = () => {
    context.userScope?.assertActive();
    context.signal?.throwIfAborted();
  };
  const keyOf = (id: string) =>
    userDataDocKey(userId, namespace, `${assertSafePathSegment(id, 'id')}.json`);
  const read = async (id: string): Promise<ScopedDocument<T> | null> => {
    active();
    const text = await runtime.docs.read(keyOf(id));
    active();
    if (text === null) {
      return null;
    }
    return decodeDocument<T>(text, id);
  };
  return {
    read,
    async list(): Promise<readonly { id: string; document: ScopedDocument<T> }[]> {
      active();
      const keys = await runtime.docs.list(userDataDocKey(userId, namespace));
      const rows = [];
      for (const key of keys) {
        if (!key.endsWith('.json')) {
          continue;
        }
        const id = key.slice(key.lastIndexOf('/') + 1, -5);
        const document = await read(id);
        if (document !== null) {
          rows.push({ id, document });
        }
      }
      return rows;
    },
    async write(id: string, expectedRevision: number, value: T): Promise<ScopedDocument<T>> {
      active();
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        throw new ControlError('INVALID_PARAMS', '记录修订无效，请刷新后重试。');
      }
      const key = keyOf(id);
      const exclusive = runtime.docs.runExclusive;
      if (exclusive === undefined) {
        throw new ControlError('LOCK_UNAVAILABLE', '当前存储不支持安全写入，请检查存储配置。');
      }
      return exclusive(key, async () => {
        const before = await read(id);
        if ((before?.revision ?? 0) !== expectedRevision) {
          throw new ControlError('REVISION_CONFLICT', '记录已变化，请保留草稿并重新读取。');
        }
        const now = Math.max(Date.now(), before?.updatedAt ?? 0);
        const document = {
          revision: expectedRevision + 1,
          value,
          createdAt: before?.createdAt ?? now,
          updatedAt: now,
        };
        const encoded = JSON.stringify({ version: 1, id, ...document });
        if (Buffer.byteLength(encoded) > 8 * 1024 * 1024) {
          throw new ControlError('LIMIT_EXCEEDED', '记录超过保存上限，请减少内容后重试。');
        }
        active();
        await runtime.docs.write(key, encoded);
        return document;
      });
    },
  };
}
