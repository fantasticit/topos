import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { build, createLogger, type Plugin, type Rollup } from 'vite';

import * as workflow from '@/index.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const entry = path.join(packageRoot, 'src/index.ts');
const subagentAssigneeEntry = path.join(packageRoot, '../topos-plugin-subagent/src/assignee.ts');
const entrySource = readFileSync(entry, 'utf8');
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  readonly exports?: Readonly<Record<string, unknown>>;
  readonly toposPlugin?: { readonly runtime?: { readonly entry?: string } };
};
const virtualId = '\0workflow-browser-entry';

function virtualEntry(): Plugin {
  return {
    name: 'workflow-browser-entry-fixture',
    resolveId(id) {
      return id === 'virtual:workflow-browser-entry' ? virtualId : null;
    },
    load(id) {
      if (id !== virtualId) {
        return null;
      }
      return [
        "import * as workflow from '@topos/plugin-workflow';",
        'globalThis.__workflowBrowserEntry = workflow;',
      ].join('\n');
    },
  };
}

function outputsOf(result: Awaited<ReturnType<typeof build>>): readonly Rollup.OutputChunk[] {
  if (!Array.isArray(result) && !('output' in result)) {
    throw new Error('浏览器边界门禁不得启用 watch 模式');
  }
  const outputs = Array.isArray(result) ? result : [result];
  return outputs.flatMap((output) => output.output).filter((item) => item.type === 'chunk');
}

function captureBuildDiagnostics(): {
  readonly diagnostics: string[];
  readonly logger: ReturnType<typeof createLogger>;
} {
  const diagnostics: string[] = [];
  const logger = createLogger('silent');
  logger.warn = (message) => diagnostics.push(message);
  logger.warnOnce = (message) => diagnostics.push(message);
  logger.error = (message) => diagnostics.push(message);
  return { diagnostics, logger };
}

describe('Workflow 裸入口可由浏览器打包', () => {
  it('真实 Vite 构建的模块图没有 Node 内置或 browser-external 退化', async () => {
    const { diagnostics, logger } = captureBuildDiagnostics();
    const result = await build({
      configFile: false,
      customLogger: logger,
      plugins: [virtualEntry()],
      resolve: {
        alias: [
          { find: '@topos/plugin-subagent/assignee', replacement: subagentAssigneeEntry },
          { find: '@topos/plugin-workflow', replacement: entry },
        ],
      },
      build: {
        rollupOptions: { input: 'virtual:workflow-browser-entry' },
        target: 'es2022',
        write: false,
      },
    });
    const chunks = outputsOf(result);
    const offenders = chunks.flatMap((chunk) => [
      ...Object.keys(chunk.modules).filter(
        (id) => id.startsWith('node:') || id.includes('__vite-browser-external'),
      ),
      ...[...chunk.imports, ...chunk.dynamicImports].filter(
        (id) => id.startsWith('node:') || id.includes('__vite-browser-external'),
      ),
      ...(chunk.code.includes('__vite-browser-external') || chunk.code.includes('node:')
        ? [`${chunk.fileName}:browser-incompatible-code`]
        : []),
    ]);
    const incompatibleDiagnostics = diagnostics.filter(
      (message) =>
        message.includes('externalized for browser compatibility') ||
        message.includes('__vite-browser-external') ||
        message.includes('node:'),
    );

    expect(chunks.length).toBeGreaterThan(0);
    expect(incompatibleDiagnostics).toEqual([]);
    expect(offenders).toEqual([]);
  });

  it('裸入口不再转出 Node 工具与插件运行时', () => {
    expect(entrySource.includes("from './tools.js'")).toBe(false);
    expect(entrySource.includes("from './plugin.js'")).toBe(false);
    expect('createWorkflowTools' in workflow).toBe(false);
    expect('WORKFLOW_TOOL_NAMES' in workflow).toBe(false);
    expect('workflowRunContribution' in workflow).toBe(false);
    expect('workflowToolExtension' in workflow).toBe(false);
  });

  it('manifest 不开放运行时子入口，catalog 仍加载既有插件入口', () => {
    expect(manifest.exports?.['./plugin']).toBeUndefined();
    expect(manifest.toposPlugin?.runtime?.entry).toBe('dist/plugin.js');
  });
});
