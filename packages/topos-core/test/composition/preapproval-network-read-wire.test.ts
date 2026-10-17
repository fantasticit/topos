/**
 * **Wire：预批准的「只读网络取用」那一格从组合根到达了审批策略**
 * （openspec「按任务放开只读网络取用」design §1.5、tasks 1.5）。
 *
 * 宿主唯一做的事是把解析好的预批准放进 `AgentConfig.preapproval`；这一格要生效，全靠
 * `composition/agent.ts` 用它构造闸门、闸门再把它交给 `prepareApprovalPolicy`。策略那一层的
 * 单测（`test/security/network-read-policy.test.ts`）直接给参数，照不到这条接线——闸门那一行
 * 恒交 `false` 时那份单测全绿，只有这里会红。
 *
 * 工具是自造的中性工具：自报 `effect: 'external'`、`networkAccess: 'read'`、目标是 `network`。
 * 无人值守的形态是「不给应答通道」，与宿主跑无人值守的运行时一样。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { ApprovalMode } from '@/protocol/security';
import { parseUnattendedPreapproval } from '@/security/index';
import type { ApprovalPolicyRuntime } from '@/security/types';
import type { Tool, ToolResult } from '@/tools/types';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';
import { textStep, toolStep } from '../loop/support';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const NETWORK = { kind: 'network', protocol: 'https', host: 'docs.test', port: 443 } as const;

function probe(networkAccess: 'read' | undefined): { tool: Tool; executed: () => number } {
  let count = 0;
  return {
    executed: () => count,
    tool: {
      name: 'probe_fetch',
      description: '中性的网络取用探针',
      inputSchema: { type: 'object', properties: {} },
      security: {
        effect: 'external',
        ...(networkAccess === undefined ? {} : { networkAccess }),
        target: () => NETWORK,
      },
      execute: async (): Promise<ToolResult> => {
        count += 1;
        return { ok: true, output: 'fetched' };
      },
    },
  };
}

function policyOf(mode: ApprovalMode): ApprovalPolicyRuntime {
  return { load: async () => ({ mode, modeSource: 'user-default', rules: [] }) };
}

async function runOnce(options: {
  readonly mode: ApprovalMode;
  readonly networkAccess: 'none' | 'read' | undefined;
  readonly declared?: 'read' | undefined;
}) {
  fixture = await makeAgentFixture({
    attempts: [toolStep([{ callId: 'c1', name: 'probe_fetch', input: {} }]), textStep('完成')],
  });
  const { tool, executed } = probe('declared' in options ? options.declared : 'read');
  const agent = fixture.agent({
    bashTool: false,
    extraTools: [tool],
    approvalPolicy: policyOf(options.mode),
    ...(options.networkAccess === undefined
      ? {}
      : {
          preapproval: parseUnattendedPreapproval({
            approvedMode: 'read-only',
            allowedViolations: [],
            networkAccess: options.networkAccess,
          }),
        }),
  });
  await agent.start({ input: [{ type: 'user.message', text: '查一下资料' }] });
  const decision = agent.gate.decisions.find((outcome) => outcome.callId === 'c1');
  return { executed: executed(), decision };
}

describe('Wire：预批准的只读网络取用经闸门到达策略', () => {
  it('标准模式、无人值守、预批准 read：工具被执行，来源 task-preapproval、成因 preapproved', async () => {
    const result = await runOnce({ mode: 'standard', networkAccess: 'read' });

    expect(result.executed).toBe(1);
    expect(result.decision).toMatchObject({
      decision: 'allowed-once',
      cause: 'preapproved',
      decisionSource: 'task-preapproval',
    });
  });

  it('预批准 none：不执行', async () => {
    const result = await runOnce({ mode: 'standard', networkAccess: 'none' });

    expect(result.executed).toBe(0);
    expect(result.decision?.decision).not.toBe('allowed-once');
  });

  it('没有预批准：不执行', async () => {
    const result = await runOnce({ mode: 'standard', networkAccess: undefined });

    expect(result.executed).toBe(0);
  });

  it('严格模式下预批准 read 也不执行', async () => {
    const result = await runOnce({ mode: 'strict', networkAccess: 'read' });

    expect(result.executed).toBe(0);
  });

  it('工具没声明只读：预批准 read 也不执行', async () => {
    const result = await runOnce({ mode: 'standard', networkAccess: 'read', declared: undefined });

    expect(result.executed).toBe(0);
  });
});
