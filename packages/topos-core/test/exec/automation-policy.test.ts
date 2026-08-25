/**
 * **无人值守运行的可写集合**（`topos-automation` design §3.1 / §3.2）。
 *
 * design §3.1 记着一条完整的攻击链，第四环就在本文件守的这条边界上：
 *
 * > 定时任务读到一段提示注入 → `rm -rf ~/Documents` → `delete.bulk` → 无人可问
 * > → 预批准放行 → **`~/Documents` 在可写集合里** → 执行。
 *
 * 之所以第四环成立，是因为 `node/writable-roots.ts` 的 `defaultWritableRootsFor`
 * 在非 Windows 上返回 `[homedir]`，而 `host/run-driver.ts` 把它当 `extraWritableRoots`
 * 原样传进策略。**那是桌面交互档的决定，自动化运行不沿用它。**
 *
 * 用真实文件系统、真 realpath，理由与 `test/exec/policy.test.ts` 一字不差：本节要验的
 * 正是「文件系统语义」这一侧，mock 掉它等于把被测边界抹掉。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SANDBOX_MODE_SOURCES, resolveSandboxPolicy } from '@/exec/policy';
import { assertConfinedPolicy, isWithinRoot, writableRootsFor } from '@/exec/sandbox';
import { createNodePathResolver } from '@/node';
import type { PathResolver } from '@/scope/paths';
import { parseAutomationPreapproval } from '@/security/approval';

const resolver: PathResolver = createNodePathResolver();

/** 一份最普通的预批准：只放行"读写落在工作区之外"这一类。 */
const PREAPPROVAL = parseAutomationPreapproval({
  approvedMode: 'workspace-write',
  allowedViolations: ['path.outside'],
});

let base = '';
let home = '';
let workspace = '';
let temp = '';

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-automation-')));
  home = path.join(base, 'home');
  workspace = path.join(base, 'home', 'projects', 'demo');
  temp = path.join(base, 'tmp');
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(path.join(home, 'Documents'), { recursive: true });
  fs.mkdirSync(temp, { recursive: true });
});

afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

function rootsOf(extraWritableRoots: readonly string[], automation: boolean): readonly string[] {
  const resolved = resolveSandboxPolicy({
    workspaceRoot: workspace,
    resolver,
    deploymentMode: 'workspace-write',
    extraWritableRoots,
    ...(automation ? { preapproval: PREAPPROVAL } : {}),
  });
  return writableRootsFor(assertConfinedPolicy(resolved.policy), { tempDirs: [temp] });
}

describe('自动化运行的可写集合只有工作区 + 临时区', () => {
  it('宿主那份「整个 $HOME」进不来——它是桌面交互档的决定，不是自动化运行的', () => {
    const roots = rootsOf([home], true);

    expect(roots).toEqual([workspace, temp]);
    expect(roots).not.toContain(home);
  });

  it('攻击链的第四环断在这里：`~/Documents` 落不进任何一个可写根', () => {
    const documents = path.join(home, 'Documents');

    const roots = rootsOf([home], true);

    expect(roots.some((root) => isWithinRoot(documents, root))).toBe(false);
  });

  it('收窄之后策略上根本没有 extraWritableRoots 这个字段，而不是留一个空数组', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      deploymentMode: 'workspace-write',
      extraWritableRoots: [home],
      preapproval: PREAPPROVAL,
    });

    expect('extraWritableRoots' in resolved.policy).toBe(false);
  });

  it('交互运行（没有预批准）照旧放行宿主给的额外根——收窄只对自动化运行生效', () => {
    const roots = rootsOf([home], false);

    expect(roots).toEqual([workspace, temp, home]);
  });

  it('禁区与会话归因不因收窄而丢失：收掉的只有额外可写根这一项', () => {
    const denied = path.join(workspace, '.topos');
    fs.mkdirSync(denied, { recursive: true });

    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      deploymentMode: 'workspace-write',
      extraWritableRoots: [home],
      deniedWritableRoots: [denied],
      sessionId: 's-automation',
      preapproval: PREAPPROVAL,
    });

    expect(resolved.policy.deniedWritableRoots).toEqual([denied]);
    expect(resolved.policy.sessionId).toBe('s-automation');
  });
});

describe('预批准是第四种模式来源，不冒充「用户本次显式批准」', () => {
  it('闭集里多出 preapproval 一项，且既有三项一个不少', () => {
    expect([...SANDBOX_MODE_SOURCES]).toEqual(['approval', 'preapproval', 'session', 'deployment']);
  });

  it('预批准生效时 modeSource 是 preapproval——运维据它答得出「这次为什么是可写的」', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      deploymentMode: 'read-only',
      preapproval: PREAPPROVAL,
    });

    expect(resolved.policy.mode).toBe('workspace-write');
    expect(resolved.modeSource).toBe('preapproval');
    // 这一条就是「别让 modeSource: 'approval' 撒谎」的验收点。
    expect(resolved.modeSource).not.toBe('approval');
  });

  it('预批准压过会话记录与部署默认', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      sessionMode: 'read-only',
      deploymentMode: 'read-only',
      preapproval: PREAPPROVAL,
    });

    expect(resolved.policy.mode).toBe('workspace-write');
    expect(resolved.modeSource).toBe('preapproval');
  });

  it('用户本次显式批准仍然压过预批准——当场点头比常驻策略更具体', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      approvedMode: 'read-only',
      deploymentMode: 'workspace-write',
      preapproval: PREAPPROVAL,
    });

    expect(resolved.policy.mode).toBe('read-only');
    expect(resolved.modeSource).toBe('approval');
  });

  it('当场点头压过预批准，但可写集合仍然是收窄的那一份——那两件事互不相干', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      approvedMode: 'workspace-write',
      deploymentMode: 'read-only',
      extraWritableRoots: [home],
      preapproval: PREAPPROVAL,
    });

    expect(writableRootsFor(assertConfinedPolicy(resolved.policy), { tempDirs: [temp] })).toEqual([
      workspace,
      temp,
    ]);
  });
});
