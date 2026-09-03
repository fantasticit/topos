import { describe, expect, it } from 'vitest';

import { EMPTY_MODEL_DOC, SYSTEM_CONFIG_KEY, type DocStore } from '@topos/core';
import { MCP_CONFIG_KEY, updateMcpConfig } from '@topos/plugin-mcp';

import { mutateModelDoc } from '@/model-doc.js';

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let release = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, resolve: release };
}

describe('模型文档并发写', () => {
  it('同一宿主内的读改写串行，后一次不会用旧文档覆盖前一次', async () => {
    let contents = JSON.stringify({ version: 2, models: EMPTY_MODEL_DOC, workspaces: [] });
    let writes = 0;
    const firstWrite = deferred();
    const releaseFirstWrite = deferred();
    const docs: DocStore = {
      read: async (key) => (key === SYSTEM_CONFIG_KEY ? contents : null),
      write: async (key, next) => {
        if (key !== SYSTEM_CONFIG_KEY) {
          return;
        }
        writes += 1;
        if (writes === 1) {
          firstWrite.resolve();
          await releaseFirstWrite.promise;
        }
        contents = next;
      },
      exists: async () => true,
      delete: async () => false,
      list: async () => [],
    };

    const first = mutateModelDoc(docs, (doc) => ({
      doc: { ...doc, currentId: 'first' },
      result: 'first',
    }));
    await firstWrite.promise;
    let secondMutationStarted = false;
    const second = mutateModelDoc(docs, (doc) => {
      secondMutationStarted = true;
      return {
        doc: { ...doc, bindings: { ...doc.bindings, slot: 'second' } },
        result: 'second',
      };
    });

    await Promise.resolve();
    expect(secondMutationStarted).toBe(false);
    releaseFirstWrite.resolve();
    await expect(Promise.all([first, second])).resolves.toEqual(['first', 'second']);

    const stored = JSON.parse(contents) as {
      models: { currentId: string; bindings: Record<string, string> };
    };
    expect(stored.models).toMatchObject({ currentId: 'first', bindings: { slot: 'second' } });
  });

  it('模型与 MCP 更新共享系统配置临界区，不会互相覆盖', async () => {
    let contents = JSON.stringify({
      version: 2,
      models: EMPTY_MODEL_DOC,
      workspaces: [],
      extensions: {},
    });
    let writes = 0;
    const firstWrite = deferred();
    const releaseFirstWrite = deferred();
    const docs: DocStore = {
      read: async (key) => (key === SYSTEM_CONFIG_KEY ? contents : null),
      write: async (key, next) => {
        if (key !== SYSTEM_CONFIG_KEY) {
          return;
        }
        writes += 1;
        if (writes === 1) {
          firstWrite.resolve();
          await releaseFirstWrite.promise;
        }
        contents = next;
      },
      exists: async () => true,
      delete: async () => false,
      list: async () => [],
    };

    const modelUpdate = mutateModelDoc(docs, (doc) => ({
      doc: { ...doc, currentId: 'model-profile' },
      result: undefined,
    }));
    await firstWrite.promise;
    let mcpUpdateStarted = false;
    const mcpUpdate = updateMcpConfig(docs, () => {
      mcpUpdateStarted = true;
      return { version: 1, servers: [] };
    });

    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(mcpUpdateStarted).toBe(false);
    releaseFirstWrite.resolve();
    await Promise.all([modelUpdate, mcpUpdate]);

    const stored = JSON.parse(contents) as {
      models: { currentId: string };
      extensions: Record<string, unknown>;
    };
    expect(stored.models.currentId).toBe('model-profile');
    expect(stored.extensions).toHaveProperty(MCP_CONFIG_KEY);
  });
});
