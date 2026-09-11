import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { dispatchToolCalls } from '@/loop/pipeline';
import { createNodeProcessRunner } from '@/node/process-runner';
import { createApprovalGate } from '@/security/approval';
import type { ApprovalRule } from '@/security/approval-policy';
import { createPowerShellTool } from '@/tools';
import { makeLoopFixture } from '@/../test/loop/support';
import { recordingSandbox } from '@/../test/tools/support';

it.skipIf(process.platform !== 'win32').each(['standard', 'strict'] as const)(
  '完全访问下的真实 PowerShell 在 %s 模式全程不询问，含并发写入、换目录和脚本块',
  async (mode) => {
    const fixture = await makeLoopFixture([]);
    try {
      const tool = createPowerShellTool({
        runner: createNodeProcessRunner(),
        sandbox: recordingSandbox(),
        requiredEnforcement: 'full',
        shell: [
          path.join(process.env['SystemRoot']!, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
          '-NoProfile',
          '-Command',
        ],
      });
      const rules: ApprovalRule[] = [];
      const asked: string[] = [];
      const gate = createApprovalGate({
        policy: {
          load: async () => ({ mode, modeSource: 'user-default', rules: [...rules] }),
          prepareSelection: async (candidate) => ({
            ruleId: 'write',
            publish: async () => {
              rules.push({
                id: 'write',
                scope: 'workspace',
                effect: 'allow',
                enabled: true,
                createdAt: '2026-09-09T00:00:00Z',
                matcher: candidate.matcher!,
              });
            },
          }),
        },
        permission: async (request) => {
          asked.push(request.command!);
          return {
            type: 'permission',
            decision: 'allowed-once',
            candidateId: request.candidates!.find(
              (candidate) =>
                candidate.scope === 'workspace' &&
                candidate.action === 'allow' &&
                candidate.matcher?.kind === 'command-pattern',
            )!.id,
          };
        },
      });
      const options = {
        runId: 'reuse',
        tools: [tool],
        gate,
        context: {
          ...fixture.toolContext,
          policy: { mode: 'danger-full-access' as const, workspaceRoot: fixture.workspaceRoot },
        },
      };
      const commands = [
        'Set-Content -LiteralPath a.txt -Value first',
        'Set-Content -LiteralPath b.txt -Value second',
      ];
      const outcomes = await dispatchToolCalls(
        commands.map((command) => ({ callId: command, name: tool.name, input: { command } })),
        options,
      );
      expect(outcomes.map((outcome) => outcome.result.ok)).toEqual([true, true]);
      const [later] = await dispatchToolCalls(
        [
          {
            callId: 'later',
            name: tool.name,
            input: {
              command: '\nSet-Content -LiteralPath c.txt -Value third;\n\n',
            },
          },
        ],
        options,
      );
      expect(later?.result.ok).toBe(true);
      expect(later?.approval?.decisionSource).toBe('mode-policy');
      expect(asked).toHaveLength(0);
      const query = `cd '${fixture.workspaceRoot}'; '--- files ---'; Get-ChildItem -Force | Where-Object { $_.Name -like '*.txt' } | Select-Object Name, Mode | Format-Table -AutoSize`;
      const [listing] = await dispatchToolCalls(
        [{ callId: 'listing', name: tool.name, input: { command: query } }],
        options,
      );
      const otherDirectory = path.join(fixture.workspaceRoot, 'child');
      await mkdir(otherDirectory);
      await writeFile(path.join(otherDirectory, 'child.txt'), 'fixture');
      const [repeated] = await dispatchToolCalls(
        [
          {
            callId: 'repeated',
            name: tool.name,
            input: {
              command: `cd '${otherDirectory}';\n\nGet-ChildItem -Filter '*.txt' | Select-Object Name | Format-Table`,
            },
          },
        ],
        options,
      );
      expect(listing?.result.ok).toBe(true);
      expect(repeated?.result.ok).toBe(true);
      expect(repeated?.result.output).toContain('child.txt');
      expect(repeated?.approval?.decisionSource).toBe('mode-policy');
      expect(asked).toHaveLength(0);
      expect(rules).toEqual([]);
      expect(
        await Promise.all(
          ['a', 'b', 'c'].map(async (name) =>
            (await readFile(path.join(fixture.workspaceRoot, `${name}.txt`), 'utf8'))
              .replace(/^\uFEFF/u, '')
              .trim(),
          ),
        ),
      ).toEqual(['first', 'second', 'third']);
    } finally {
      await fixture.cleanup();
    }
  },
  20_000,
);
