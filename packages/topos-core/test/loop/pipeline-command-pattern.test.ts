import { expect, it } from 'vitest';
import { dispatchToolCalls } from '@/loop/pipeline';
import { createApprovalGate } from '@/security/approval';
import { commandSecurity } from '@/tools/security';
import type { ApprovalMatcher } from '@/protocol/requests';
import type { Tool } from '@/tools/types';
import { makeLoopFixture } from '@/../test/loop/support';

it.each(['session', 'workspace'] as const)(
  '首次 %s 通配确认实际执行冻结命令，单次权限仍是精确目标',
  async (scope) => {
    const fixture = await makeLoopFixture([]);
    try {
      const mutable = { command: 'Get-Content a' };
      const seen: { input: unknown; matcher: ApprovalMatcher | undefined }[] = [];
      const tool: Tool = {
        name: 'PowerShell',
        description: '隔离执行体',
        inputSchema: { type: 'object', properties: {} },
        security: commandSecurity('powershell'),
        execute: async (input, context) => {
          seen.push({ input, matcher: context.callApproval });
          return { ok: true, output: 'ok' };
        },
      };
      const gate = createApprovalGate({
        policy: {
          load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }),
          prepareSelection: async () => ({ ruleId: 'pattern', publish: async () => {} }),
        },
        permission: async (request) => {
          mutable.command = 'Remove-Item b';
          return {
            type: 'permission',
            decision: 'allowed-once',
            candidateId:
              request.candidates?.find(
                (candidate) =>
                  candidate.action === 'allow' &&
                  candidate.scope === scope &&
                  candidate.matcher?.kind === 'command-pattern',
              )?.id ?? 'missing',
          };
        },
      });
      const context = {
        ...fixture.toolContext,
        policy: { ...fixture.toolContext.policy, mode: 'danger-full-access' as const },
      };
      const [outcome] = await dispatchToolCalls(
        [{ callId: 'first', name: tool.name, input: mutable }],
        { runId: 'run', tools: [tool], context, gate },
      );
      expect(outcome?.result.ok).toBe(true);
      expect(seen).toHaveLength(1);
      expect(seen[0]?.input).toEqual({ command: 'Get-Content a' });
      expect(seen[0]?.matcher?.kind).toBe('command');
      expect(outcome?.approval?.grantedMatcher?.kind).toBe('command-pattern');
      expect(context.callApproval).toBeUndefined();
    } finally {
      await fixture.cleanup();
    }
  },
);

it.each(['directory', 'realpath'] as const)(
  '通配确认后 %s 改变，实际执行前仍拒绝',
  async (change) => {
    const fixture = await makeLoopFixture([]);
    try {
      let changed = false;
      let executed = false;
      const security = commandSecurity('powershell');
      const tool: Tool = {
        name: 'PowerShell',
        description: '隔离执行体',
        inputSchema: { type: 'object', properties: {} },
        security: {
          ...security,
          target: (input, context) =>
            security.target!(input, {
              ...context,
              policy: {
                ...context.policy,
                workspaceRoot:
                  changed && change === 'directory'
                    ? `${fixture.workspaceRoot}/changed`
                    : fixture.workspaceRoot,
              },
              resolver: {
                ...context.resolver,
                realpath: (target) =>
                  changed && change === 'realpath' && target === fixture.workspaceRoot
                    ? `${target}/changed`
                    : context.resolver.realpath(target),
              },
            }),
        },
        execute: async () => {
          executed = true;
          return { ok: true, output: 'ok' };
        },
      };
      const gate = createApprovalGate({
        policy: {
          load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }),
          prepareSelection: async () => ({ ruleId: 'pattern', publish: async () => {} }),
        },
        permission: async (request) => {
          changed = true;
          return {
            type: 'permission',
            decision: 'allowed-once',
            candidateId:
              request.candidates?.find(
                (candidate) =>
                  candidate.scope === 'workspace' &&
                  candidate.action === 'allow' &&
                  candidate.matcher?.kind === 'command-pattern',
              )?.id ?? 'missing',
          };
        },
      });
      const [outcome] = await dispatchToolCalls(
        [{ callId: 'changed', name: tool.name, input: { command: 'Get-Content a' } }],
        { runId: 'run', tools: [tool], context: fixture.toolContext, gate },
      );
      expect(outcome?.result.code).toBe('approval-target-changed');
      expect(executed).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  },
);
