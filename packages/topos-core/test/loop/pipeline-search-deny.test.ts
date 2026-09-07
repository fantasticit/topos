import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { dispatchToolCalls } from '@/loop/pipeline';
import { createApprovalGate } from '@/security/approval';
import { createNodeWorkspaceFs } from '@/node/workspace-fs';
import { createNodeProcessRunner } from '@/node/process-runner';
import {
  createGlobTool,
  createGrepTool,
  createReadTool,
  createWorkspaceSearchEngine,
} from '@/tools';
import { makeLoopFixture } from '@/../test/loop/support';

it.each(['standard', 'strict', 'autonomous'] as const)(
  '%s：递归搜索不能绕过文件拒绝，兄弟路径仍可读取',
  async (mode) => {
    const fixture = await makeLoopFixture([]);
    try {
      const root = fixture.workspaceRoot;
      const protectedPath = path.join(root, 'protected', 'private.txt');
      await mkdir(path.dirname(protectedPath), { recursive: true });
      await mkdir(path.join(root, 'protected-sibling'));
      await writeFile(protectedPath, 'PRIVATE_MARKER');
      await writeFile(path.join(root, 'protected-sibling', 'public.txt'), 'PUBLIC_MARKER');
      const engine = createWorkspaceSearchEngine(createNodeWorkspaceFs());
      const runner = createNodeProcessRunner();
      const tools = [
        createReadTool(),
        createGrepTool({ engine, runner }),
        createGlobTool({ engine, runner }),
      ];
      const gate = createApprovalGate({
        policy: {
          load: async () => ({
            mode,
            modeSource: 'user-default',
            taskPreapproved: true,
            rules: [
              {
                id: 'deny-private',
                effect: 'deny',
                scope: 'user',
                enabled: true,
                createdAt: new Date().toISOString(),
                matcher: { kind: 'path', root: protectedPath, access: 'read' },
              },
              {
                id: 'allow-root',
                effect: 'allow',
                scope: 'workspace',
                enabled: true,
                createdAt: new Date().toISOString(),
                matcher: { kind: 'path', root, access: 'read' },
              },
            ],
          }),
        },
      });
      const calls = [
        { callId: 'read-private', name: 'Read', input: { path: protectedPath } },
        { callId: 'grep-root', name: 'Grep', input: { pattern: 'PRIVATE_MARKER', path: root } },
        { callId: 'glob-root', name: 'Glob', input: { pattern: '**/*.txt', path: root } },
        {
          callId: 'read-sibling',
          name: 'Read',
          input: { path: path.join(root, 'protected-sibling', 'public.txt') },
        },
        {
          callId: 'grep-sibling',
          name: 'Grep',
          input: { pattern: 'PUBLIC_MARKER', path: path.join(root, 'protected-sibling') },
        },
      ];
      const results = await dispatchToolCalls(calls, {
        runId: 'search-deny',
        context: fixture.toolContext,
        gate,
        events: fixture.sink,
        tools,
      });
      expect(results.map((item) => item.status)).toEqual([
        'rejected',
        'rejected',
        'rejected',
        'ok',
        'ok',
      ]);
      expect(
        results
          .slice(0, 3)
          .map((item) => item.result.output)
          .join('\n'),
      ).not.toContain('PRIVATE_MARKER');
      expect(results[4]?.result.output).toContain('PUBLIC_MARKER');
      expect(gate.decisions.slice(0, 3).map((item) => item.matchedRuleId)).toEqual([
        'deny-private',
        'deny-private',
        'deny-private',
      ]);
    } finally {
      await fixture.cleanup();
    }
  },
);
