/**
 * **额外可写根按档位选，选档在模式解析之后**（`topos-readonly-write-boundary` §3.2）。
 *
 * 模式有四个来源（批准 > 预批准 > 会话 > 部署），只有 `resolveSandboxPolicy` 看得全；
 * 组合根只交一份按档位分好的清单。只读档取 `readOnly`，可写档取 `workspaceWrite`。
 *
 * 用真实文件系统：受约束的落点要过 realpath 与工作区身份校验，替身会把被测的那一步抹掉。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resolveSandboxPolicy, type ResolveSandboxPolicyInput } from '@/exec/policy';
import { isSandboxError, type SandboxMode } from '@/exec/sandbox';
import { createNodePathResolver } from '@/node';
import { parseUnattendedPreapproval } from '@/security/index';

const resolver = createNodePathResolver();

let base = '';
let homedir = '';
let workspace = '';
let landing = '';

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-by-mode-')));
  homedir = path.join(base, 'home');
  workspace = path.join(homedir, 'ws');
  landing = path.join(workspace, 'out');
  fs.mkdirSync(landing, { recursive: true });
});

afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

function byMode(): NonNullable<ResolveSandboxPolicyInput['extraWritableRootsByMode']> {
  return {
    readOnly: [landing],
    workspaceWrite: [landing, homedir],
    workspaceRootIdentity: workspace,
  };
}

/** 四个来源各给一次同一个模式，其余来源给相反的那一档——选档必须跟着解析结果走。 */
function inputsFor(mode: SandboxMode): Record<string, Partial<ResolveSandboxPolicyInput>> {
  const other: SandboxMode = mode === 'read-only' ? 'workspace-write' : 'read-only';
  return {
    approval: { approvedMode: mode, sessionMode: other, deploymentMode: other },
    preapproval: {
      preapproval: parseUnattendedPreapproval({ approvedMode: mode, allowedViolations: [] }),
      sessionMode: other,
      deploymentMode: other,
    },
    session: { sessionMode: mode, deploymentMode: other },
    deployment: { deploymentMode: mode },
  };
}

function resolved(extra: Partial<ResolveSandboxPolicyInput>) {
  return resolveSandboxPolicy({
    workspaceRoot: workspace,
    resolver,
    deploymentMode: 'read-only',
    extraWritableRootsByMode: byMode(),
    ...extra,
  });
}

describe('exec/policy · 额外可写根按解析出的模式选档', () => {
  it.each(Object.keys(inputsFor('read-only')))('只读来自 %s：只有落点，主目录不在', (source) => {
    const { policy, modeSource } = resolved(inputsFor('read-only')[source] ?? {});

    expect([modeSource, policy.mode]).toEqual([source, 'read-only']);
    expect(policy.extraWritableRoots).toEqual([landing]);
    expect(policy.workspaceConstrainedWritableRoots).toEqual([landing]);
    expect(policy.workspaceConstrainedRootIdentity).toBe(workspace);
  });

  it.each(Object.keys(inputsFor('workspace-write')))('可写来自 %s：落点加平台缺省', (source) => {
    const { policy, modeSource } = resolved(inputsFor('workspace-write')[source] ?? {});

    expect([modeSource, policy.mode]).toEqual([source, 'workspace-write']);
    const expected =
      source === 'preapproval'
        ? // 无人值守收窄照旧在选档之后跑：工作区外的主目录被摘掉，工作区内的落点保留。
          [landing]
        : [landing, homedir];
    expect(policy.extraWritableRoots).toEqual(expected);
  });

  it('只读档的落点不带工作区身份时整个被丢掉——fail-closed，不退回词法形式', () => {
    const { policy } = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      deploymentMode: 'read-only',
      extraWritableRootsByMode: { readOnly: [landing], workspaceWrite: [landing, homedir] },
    });

    expect(policy.extraWritableRoots).toBeUndefined();
  });

  it('只读档为空表时一个额外可写根都没有', () => {
    const { policy } = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      deploymentMode: 'read-only',
      extraWritableRootsByMode: { readOnly: [], workspaceWrite: [homedir] },
    });

    expect(policy.extraWritableRoots).toBeUndefined();
  });
});

describe('exec/policy · 两种来源同时给是配置错误', () => {
  function caught(extra: Partial<ResolveSandboxPolicyInput>): unknown {
    try {
      resolved(extra);
      return null;
    } catch (error) {
      return error;
    }
  }

  it.each([
    ['extraWritableRoots', { extraWritableRoots: [homedir] }],
    ['workspaceConstrainedWritableRoots', { workspaceConstrainedWritableRoots: [landing] }],
    ['workspaceConstrainedRootIdentity', { workspaceConstrainedRootIdentity: workspace }],
  ] as const)('与 %s 同时给：构造期抛', (_name, extra) => {
    expect(isSandboxError(caught(extra), 'INVALID_WRITABLE_ROOT')).toBe(true);
  });
});
