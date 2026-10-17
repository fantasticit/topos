import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { dispatchToolCalls } from '@/loop/pipeline';
import { createApprovalGate } from '@/security/approval';
import type { ApprovalCandidate } from '@/protocol/requests';
import type { ApprovalRule } from '@/protocol/security';
import { createReadTool, createWriteTool, createEditTool } from '@/tools';
import { makeLoopFixture, type LoopFixture } from '@/../test/loop/support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('loop/pipeline 文件审批目标', () => {
  it.each(['Write', 'Edit'] as const)(
    '标准无人值守下 %s 可写显式开放的工作区外运行时目录，但仍受拒绝和只读约束',
    async (name) => {
      fixture = await makeLoopFixture([]);
      const agentHome = path.join(path.dirname(fixture.workspaceRoot), 'runtime');
      const root = path.join(agentHome, 'desktop', 'scratch-a');
      fs.mkdirSync(root, { recursive: true });
      const target = path.join(root, 'item.css');
      fs.writeFileSync(target, 'old');
      fixture.toolContext.ledger.markRead(target);
      const runtimeWrite = { agentHome, roots: [root] };
      const tool =
        name === 'Write' ? createWriteTool({ runtimeWrite }) : createEditTool({ runtimeWrite });
      const input =
        name === 'Write'
          ? { scope: 'runtime', path: target, contents: 'new' }
          : { scope: 'runtime', path: target, oldText: 'old', newText: 'new' };
      const gateFor = (deny = false) =>
        createApprovalGate({
          policy: {
            load: async () => ({
              mode: 'standard',
              modeSource: 'user-default',
              unattended: true,
              rules: deny
                ? [
                    {
                      id: 'denied',
                      enabled: true,
                      scope: 'user',
                      effect: 'deny',
                      createdAt: '2026-09-05T00:00:00Z',
                      matcher: { kind: 'path', root: target, access: 'write' },
                    },
                  ]
                : [],
            }),
          },
        });
      const run = (gate = gateFor(), mode: 'workspace-write' | 'read-only' = 'workspace-write') =>
        dispatchToolCalls([{ callId: name, name, input }], {
          runId: 'r',
          tools: [tool],
          gate,
          context: {
            ...fixture!.toolContext,
            policy: { ...fixture!.toolContext.policy, mode, extraWritableRoots: [] },
          },
        });
      expect((await run(gateFor(true)))[0]?.status).toBe('rejected');
      expect((await run(gateFor(), 'read-only'))[0]?.status).toBe('rejected');
      expect(fs.readFileSync(target, 'utf8')).toBe('old');
      expect((await run())[0]?.status).toBe('ok');
      expect(fs.readFileSync(target, 'utf8')).toBe('new');
    },
  );
  it.each(['rule', 'autonomous'] as const)(
    '%s 自动裁决仅为当前调用覆写只读文件权限，不改变会话或下一次调用',
    async (source) => {
      fixture = await makeLoopFixture([]);
      const root = fixture.toolContext.policy.workspaceRoot;
      const target = path.join(root, 'one-call.txt');
      const context = {
        ...fixture.toolContext,
        policy: { ...fixture.toolContext.policy, mode: 'read-only' as const },
      };
      const rule: ApprovalRule = {
        id: 'one-path',
        effect: 'allow',
        scope: 'workspace',
        enabled: true,
        matcher: { kind: 'path', root: target, access: 'write' },
        createdAt: '2026-09-05T00:00:00Z',
      };
      const gate = createApprovalGate({
        policy: {
          load: async () => ({
            mode: source === 'rule' ? 'standard' : 'autonomous',
            modeSource: 'user-default',
            rules: source === 'rule' ? [rule] : [],
          }),
        },
      });
      const [allowed] = await dispatchToolCalls(
        [{ callId: 'allowed', name: 'Write', input: { path: target, contents: '仅本次' } }],
        { runId: 'r', tools: [createWriteTool()], context, gate },
      );
      expect(allowed?.status).toBe('ok');
      expect(context.policy.mode).toBe('read-only');
      const nextTarget = path.join(root, 'not-approved.txt');
      const nextGate = createApprovalGate({
        policy: {
          load: async () => ({
            mode: 'standard',
            modeSource: 'user-default',
            rules: [],
          }),
        },
      });
      const [denied] = await dispatchToolCalls(
        [{ callId: 'denied', name: 'Write', input: { path: nextTarget, contents: '不得写入' } }],
        { runId: 'r', tools: [createWriteTool()], context, gate: nextGate },
      );
      expect(denied?.status).not.toBe('ok');
      expect(fs.existsSync(nextTarget)).toBe(false);
      expect(fs.readFileSync(target, 'utf8')).toBe('仅本次');
    },
  );
  it('批准目录后文件改指向同目录被拒绝目标，也不得执行', async () => {
    fixture = await makeLoopFixture([]);
    const root = fixture.toolContext.policy.workspaceRoot;
    const alias = path.join(root, 'alias.txt');
    const blocked = path.join(root, 'blocked.txt');
    let resolved = path.join(root, 'safe.txt');
    fs.writeFileSync(blocked, '保留内容');
    fixture.toolContext.ledger.markRead(blocked);
    const resolver = fixture.toolContext.resolver;
    const context = {
      ...fixture.toolContext,
      resolver: {
        ...resolver,
        realpath: (value: string) => (value === alias ? resolved : resolver.realpath(value)),
      },
    };
    const gate = createApprovalGate({
      policy: {
        load: async () => ({
          mode: 'strict',
          modeSource: 'user-default',
          rules: [
            {
              id: 'deny-file',
              effect: 'deny',
              scope: 'user',
              enabled: true,
              createdAt: '2026-09-05T00:00:00.000Z',
              matcher: { kind: 'path', root: blocked, access: 'write' },
            },
          ],
        }),
      },
      permission: async (request) => {
        resolved = blocked;
        return {
          type: 'permission',
          decision: 'allowed-once',
          candidateId:
            request.candidates?.find(
              (candidate) => candidate.action === 'allow' && candidate.scope === 'workspace',
            )?.id ?? 'missing',
        };
      },
    });
    const outcomes = await dispatchToolCalls(
      [{ callId: 'changed', name: 'Write', input: { path: alias, contents: '不得覆盖' } }],
      { runId: 'r', tools: [createWriteTool()], context, gate },
    );
    expect(fs.readFileSync(blocked, 'utf8')).toBe('保留内容');
    expect(outcomes[0]?.result.code).toBe('approval-target-changed');
  });

  it('允许一次绑定文件，任务与工作区候选才建议父目录', async () => {
    fixture = await makeLoopFixture([]);
    const root = fixture.toolContext.policy.workspaceRoot;
    const target = path.join(root, 'approved.txt');
    let candidates: readonly ApprovalCandidate[] = [];
    const gate = createApprovalGate({
      policy: { load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }) },
      permission: async (request) => {
        candidates = request.candidates ?? [];
        return { type: 'permission', decision: 'allowed-once' };
      },
    });
    const outcomes = await dispatchToolCalls(
      [{ callId: 'approved', name: 'Write', input: { path: target, contents: '已批准' } }],
      { runId: 'r', tools: [createWriteTool()], context: fixture.toolContext, gate },
    );
    expect(outcomes[0]?.status).toBe('ok');
    expect(fs.readFileSync(target, 'utf8')).toBe('已批准');
    expect(
      candidates
        .filter((candidate) => candidate.matcher?.kind === 'path')
        .map((candidate) => [candidate.scope, candidate.matcher]),
    ).toEqual([
      ['call', { kind: 'path', root: target, access: 'write' }],
      ['session', { kind: 'path', root, access: 'write' }],
      ['workspace', { kind: 'path', root, access: 'write' }],
      ['workspace', { kind: 'path', root, access: 'write' }],
    ]);
  });

  it.each(['standard', 'autonomous'] as const)(
    '%s 更宽目录允许不能覆盖单文件拒绝',
    async (mode) => {
      fixture = await makeLoopFixture([]);
      const root = fixture.toolContext.policy.workspaceRoot;
      const target = path.join(root, 'blocked.txt');
      const base = { enabled: true, createdAt: '2026-09-05T00:00:00.000Z' };
      const rules: ApprovalRule[] = [
        {
          ...base,
          id: 'allow-dir',
          effect: 'allow',
          scope: 'workspace',
          matcher: { kind: 'path', root, access: 'write' },
        },
        {
          ...base,
          id: 'deny-file',
          effect: 'deny',
          scope: 'user',
          matcher: { kind: 'path', root: target, access: 'write' },
        },
      ];
      const gate = createApprovalGate({
        policy: { load: async () => ({ mode, modeSource: 'user-default', rules }) },
      });
      const outcomes = await dispatchToolCalls(
        [{ callId: 'blocked', name: 'Write', input: { path: target, contents: '不得写入' } }],
        { runId: 'r', tools: [createWriteTool()], context: fixture.toolContext, gate },
      );
      expect(fs.existsSync(target)).toBe(false);
      expect(outcomes[0]?.approval?.decisionSource).toBe('deny-rule');
      expect(outcomes[0]?.status).toBe('rejected');
    },
  );
});

describe.each(['workspace', 'runtime'] as const)('%s 文件调用拒绝规则', (scope) => {
  it.each(['Read', 'Write', 'Edit'] as const)(
    '%s 使用实际文件匹配规则，拒绝后不执行',
    async (name) => {
      fixture = await makeLoopFixture([]);
      const workspace = fixture.toolContext.policy.workspaceRoot;
      const agentHome = path.join(workspace, '.runtime');
      const root = scope === 'runtime' ? path.join(agentHome, 'desktop', 'scratch-a') : workspace;
      fs.mkdirSync(root, { recursive: true });
      const target = path.join(root, 'protected.txt');
      fs.writeFileSync(target, '原始内容');
      fixture.toolContext.ledger.markRead(target);
      const options = scope === 'runtime' ? { runtimeWrite: { agentHome, roots: [root] } } : {};
      const tools = [
        createReadTool({ readableRoots: [root] }),
        createWriteTool(options),
        createEditTool(options),
      ];
      const access = name === 'Read' ? 'read' : 'write';
      const deny: ApprovalRule = {
        id: 'deny-file',
        effect: 'deny',
        scope: 'user',
        enabled: true,
        createdAt: '2026-09-05T00:00:00.000Z',
        matcher: { kind: 'path', root: target, access },
      };
      const rules: ApprovalRule[] = [deny];
      const gate = createApprovalGate({
        policy: { load: async () => ({ mode: 'autonomous', modeSource: 'user-default', rules }) },
      });
      const call = {
        callId: 'file',
        name,
        input: {
          scope,
          path: target,
          contents: '替换内容',
          oldText: '原始内容',
          newText: '替换内容',
        },
      };
      const optionsOfCall = { runId: 'r', tools, context: fixture.toolContext, gate };
      const [denied] = await dispatchToolCalls([call], optionsOfCall);
      expect(denied?.approval?.decisionSource).toBe('deny-rule');
      expect(denied?.status).toBe('rejected');
      expect(fs.readFileSync(target, 'utf8')).toBe('原始内容');
      rules.splice(0);
      const [allowed] = await dispatchToolCalls(
        [{ ...call, callId: 'after-revoke' }],
        optionsOfCall,
      );
      expect(allowed?.status).toBe('ok');
      expect(fs.readFileSync(target, 'utf8')).toBe(name === 'Read' ? '原始内容' : '替换内容');
    },
  );
});
