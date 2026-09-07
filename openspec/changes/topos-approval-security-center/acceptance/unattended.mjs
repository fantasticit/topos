import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { repo } from './services.mjs';

async function command(fixture, id) {
  const child = spawn(
    process.execPath,
    [
      path.join(repo, 'packages/topos-cli/bin/topos.mjs'),
      'run',
      id,
      '--json',
      '--session',
      id,
      '--max-turns',
      '3',
    ],
    {
      cwd: fixture.workspace,
      env: fixture.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  child.stdin.end();
  const chunks = [];
  const errors = [];
  child.stdout.on('data', (chunk) => chunks.push(chunk));
  child.stderr.on('data', (chunk) => errors.push(chunk));
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('无人值守验收超时'));
    }, 60000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (exitCode) => {
      clearTimeout(timer);
      resolve(exitCode);
    });
  });
  const output = Buffer.concat(chunks).toString();
  const stderr = Buffer.concat(errors).toString();
  const frames = output
    .trim()
    .split('\n')
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  return { code, frames, stderr, output };
}

async function verifyRecords(fixture, id, audit, allowed) {
  const records = (
    await readFile(
      path.join(
        fixture.home,
        'users/local/workspaces/acceptance/sessions',
        id,
        'events-00000.jsonl',
      ),
      'utf8',
    )
  )
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).value);
  const toolResult = records.find(
    (event) => event.type === 'tool.result' && event.callId === `call-${id}`,
  );
  const requested = records.find(
    (event) => event.type === 'approval.requested' && event.callId === `call-${id}`,
  );
  assert.ok(toolResult?.approvalId, 'CLI 持久结果必须带审批编号');
  assert.equal(requested?.approvalId, toolResult.approvalId);
  assert.equal(requested?.auditId, audit.find((event) => event.type === 'approval.requested')?.id);
  assert.equal(toolResult.isError === true, !allowed);
  return toolResult;
}

export async function unattended(fixture, rpc, report) {
  const file = path.join(fixture.workspace, 'unattended.txt');
  const call = {
    tool: 'PowerShell',
    input: { command: `Add-Content -LiteralPath '${file}' -Value 'unattended-executed'` },
  };
  for (const [id, mode, source, allowed] of [
    ['accept-unattended-standard', 'standard', 'no-channel', false],
    ['accept-unattended-auto', 'autonomous', 'mode-policy', true],
    ['accept-unattended-deny', 'autonomous', 'deny-rule', false],
  ]) {
    await rpc('security.settings.update', { scope: 'user', mode });
    fixture.cases.set(id, call);
    process.stdout.write(`开始真实 CLI 流程：${id}\n`);
    const result = await command(fixture, id);
    const audit = (
      await rpc('security.audit.query', { workspaceId: 'acceptance', pageSize: 200 })
    ).items.filter((item) => item.callId === `call-${id}`);
    const decision = audit.find((item) => item.type === 'approval.resolved');
    assert.ok(decision, JSON.stringify(result));
    const toolResult = await verifyRecords(fixture, id, audit, allowed);
    assert.equal(decision.decisionSource, source);
    const rejectedDecision = id.endsWith('standard') ? 'unavailable' : 'denied';
    assert.equal(decision.decision, allowed ? 'approved' : rejectedDecision);
    assert.equal(
      result.frames.some((frame) => frame.kind === 'request'),
      false,
      '无人值守不能发人工询问',
    );
    if (id.endsWith('standard')) {
      assert.equal(
        await access(file).then(
          () => true,
          () => false,
        ),
        false,
      );
    } else {
      assert.equal((await readFile(file, 'utf8')).trim().split(/\r?\n/).length, 1);
    }
    if (allowed) {
      assert.equal(result.code, 0, result.stderr);
      assert.equal(
        audit.find((item) => item.type === 'execution.resolved')?.execution?.status,
        'succeeded',
      );
      await rpc('security.rule.save', {
        workspaceId: 'acceptance',
        rule: {
          id: 'acceptance-cli-deny',
          scope: 'workspace',
          effect: 'deny',
          enabled: true,
          createdAt: new Date().toISOString(),
          matcher: decision.targetMatcher,
        },
      });
    } else {
      assert.equal(
        audit.some((event) => event.type === 'execution.resolved'),
        false,
        '拒绝不得产生执行收尾',
      );
      assert.ok(
        result.frames.some(
          (frame) => frame.event?.type === 'tool.finished' && frame.event.status === 'rejected',
        ),
        JSON.stringify(result),
      );
    }
    report.cases.push({
      id,
      tool: call.tool,
      source,
      decision: decision.decision,
      exitCode: result.code,
      approvalId: toolResult.approvalId,
      auditIds: audit.map((item) => item.id),
      execution: allowed ? 'succeeded' : '未执行',
      completed: true,
    });
    process.stdout.write(`真实 CLI 流程通过：${id} / ${source}\n`);
  }
}
