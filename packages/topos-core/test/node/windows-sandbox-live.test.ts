/**
 * Windows 发布门禁：不是检查“文件在不在”，而是真的经受限令牌启动 PowerShell。
 *
 * 这条只在 Windows runner 上执行。macOS/Linux 无法加载目标平台的 koffi 二进制，伪造
 * runner 只能证明 argv 拼对了，证明不了沙箱可用。发布流水线本来就有 Windows job，
 * 因此让目标平台亲自验证依赖发现、原生模块加载、受限令牌与 PowerShell 四段链路。
 */
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createProcessContext,
  createToolSuite,
  openSessionContext,
  openWorkspaceContext,
  type ProcessContext,
  type RunContext,
  type SessionContext,
  type WorkspaceContext,
} from '@/composition';
import { buildAgentProcessEnv, resolveAgentShell } from '@/node';

let home = '';
let processContext: ProcessContext | undefined;
let workspace: WorkspaceContext | undefined;
let session: SessionContext | undefined;
let run: RunContext | undefined;

afterEach(async () => {
  run?.dispose();
  session?.dispose();
  workspace?.dispose();
  processContext?.dispose();
  if (home !== '') {
    await rm(home, { recursive: true, force: true });
  }
  home = '';
  processContext = undefined;
  workspace = undefined;
  session = undefined;
  run = undefined;
});

describe.skipIf(process.platform !== 'win32')('Windows ACL 沙箱真机冒烟', () => {
  it('受限模式下实际启动 PowerShell 并取回输出', async () => {
    home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-win-sandbox-')));
    processContext = createProcessContext({ home });
    workspace = await openWorkspaceContext(processContext, { userId: 'u1', workspaceId: 'w1' });
    fs.mkdirSync(workspace.scope.root, { recursive: true });
    session = openSessionContext(workspace, { sessionId: 's1' });
    run = beginRun(session, { runId: 'r1' });

    const shell = resolveAgentShell({ platform: 'win32', env: process.env });
    expect(shell.found).toBe(true);
    const suite = createToolSuite(run, {
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'partial',
      platform: 'win32',
      shell: shell.argv,
      shellDialect: shell.dialect,
      env: buildAgentProcessEnv({ platform: 'win32', env: process.env }),
    });
    const powerShell = suite.tools.find((tool) => tool.name === 'PowerShell');
    if (powerShell === undefined) {
      throw new Error('受限运行没有装载 PowerShell；Windows ACL 沙箱仍不可用。');
    }

    const result = await powerShell.execute(
      { command: "Write-Output 'TOPOS_WINDOWS_SANDBOX_OK'" },
      suite.context,
    );

    expect(result.ok).toBe(true);
    expect(result.output).toContain('TOPOS_WINDOWS_SANDBOX_OK');
  });

  it('只读派生运行经 PowerShell 写入交付目录，不再报 sandbox-unavailable', async () => {
    home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-win-derived-')));
    processContext = createProcessContext({ home });
    workspace = await openWorkspaceContext(processContext, { userId: 'u1', workspaceId: 'w1' });
    fs.mkdirSync(workspace.scope.root, { recursive: true });
    const delivery = path.join(workspace.scope.root, 'out');
    fs.mkdirSync(delivery, { recursive: true });
    session = openSessionContext(workspace, { sessionId: 's1' });
    run = beginRun(session, { runId: 'r1' });

    const shell = resolveAgentShell({ platform: 'win32', env: process.env });
    const suite = createToolSuite(run, {
      deploymentMode: 'read-only',
      extraWritableRoots: [delivery],
      requiredEnforcement: 'partial',
      platform: 'win32',
      shell: shell.argv,
      shellDialect: shell.dialect,
      env: buildAgentProcessEnv({ platform: 'win32', env: process.env }),
    });
    const powerShell = suite.tools.find((tool) => tool.name === 'PowerShell');
    if (powerShell === undefined) {
      throw new Error('只读派生运行没有装载 PowerShell。');
    }
    const target = path.join(delivery, 'sandbox-ok.txt');
    const result = await powerShell.execute(
      { command: `Set-Content -LiteralPath ${JSON.stringify(target)} -Value 'ok'` },
      suite.context,
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toContain('ok');
  });

  it('前一次派生运行的交付目录不会泄漏给下一次运行', async () => {
    home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-win-revoke-')));
    processContext = createProcessContext({ home });
    workspace = await openWorkspaceContext(processContext, { userId: 'u1', workspaceId: 'w1' });
    fs.mkdirSync(workspace.scope.root, { recursive: true });
    const first = path.join(workspace.scope.root, 'first-delivery');
    const second = path.join(workspace.scope.root, 'second-delivery');
    fs.mkdirSync(first, { recursive: true });
    fs.mkdirSync(second, { recursive: true });
    session = openSessionContext(workspace, { sessionId: 's1' });
    const shell = resolveAgentShell({ platform: 'win32', env: process.env });
    const suiteFor = (runContext: RunContext, delivery: string) =>
      createToolSuite(runContext, {
        deploymentMode: 'read-only',
        extraWritableRoots: [delivery],
        requiredEnforcement: 'partial',
        platform: 'win32',
        shell: shell.argv,
        shellDialect: shell.dialect,
        env: buildAgentProcessEnv({ platform: 'win32', env: process.env }),
      });

    run = beginRun(session, { runId: 'r1' });
    const firstSuite = suiteFor(run, first);
    const firstPowerShell = firstSuite.tools.find((tool) => tool.name === 'PowerShell');
    expect(firstPowerShell).toBeDefined();
    await firstPowerShell?.execute(
      {
        command: `Set-Content -LiteralPath ${JSON.stringify(path.join(first, 'first.txt'))} -Value 'ok'`,
      },
      firstSuite.context,
    );
    run.dispose();

    run = beginRun(session, { runId: 'r2' });
    const secondSuite = suiteFor(run, second);
    const secondPowerShell = secondSuite.tools.find((tool) => tool.name === 'PowerShell');
    expect(secondPowerShell).toBeDefined();
    const leaked = path.join(first, 'must-not-exist.txt');
    const denied = await secondPowerShell?.execute(
      { command: `Set-Content -LiteralPath ${JSON.stringify(leaked)} -Value 'leaked'` },
      secondSuite.context,
    );

    expect(denied?.ok).toBe(false);
    expect(fs.existsSync(leaked)).toBe(false);
  });
});
