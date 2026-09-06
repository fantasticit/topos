import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';

export async function until(predicate, label, timeout = 60000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await predicate();
    if (result) {
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`等待失败：${label}`);
}

async function answer(page, fixture, id, request, resultOf, options) {
  assert.ok(request, `${id} 必须先询问`);
  await page.locator('[data-permission-panel]').waitFor();
  await options.before?.(request.request);
  const candidate = request.request.candidates.find(
    options.choose ?? ((item) => item.action === 'allow' && item.scope === 'call'),
  );
  assert.ok(candidate, `不存在要求的候选：${JSON.stringify(request.request.candidates)}`);
  await page.locator('[data-permission-panel] select').selectOption(candidate.id);
  await page.locator('[data-composer-answer]').focus();
  await page.keyboard.press('Enter');
  assert.equal(resultOf(), undefined, '选择候选不得直接提交');
  await page.screenshot({ path: path.join(fixture.root, `${id}.png`) });
  if (id === 'accept-shell-exact') {
    await page.setViewportSize({ width: 390, height: 600 });
    const confirm = page.locator('[data-answer-confirm]');
    await confirm.focus();
    const box = await confirm.boundingBox();
    assert.ok(
      box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 600,
    );
    await page.screenshot({ path: path.join(fixture.root, `${id}-narrow.png`) });
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  await page.locator('[data-answer-confirm]').focus();
  assert.equal(
    await page
      .locator('[data-answer-confirm]')
      .evaluate((element) => element === element.ownerDocument.activeElement),
    true,
  );
  await page.locator('[data-answer-confirm]').click();
}

async function sessionRecords(fixture, sessionId) {
  const file = path.join(
    fixture.home,
    'users/local/workspaces/acceptance/sessions',
    sessionId,
    'events-00000.jsonl',
  );
  return (await readFile(file, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).value);
}

export function driver(ui, fixture, rpc, report) {
  const { page, packets } = ui;
  return async (id, call, options = {}) => {
    process.stdout.write(`开始真实流程：${id}\n`);
    fixture.cases.set(id, call);
    const offset = packets.length;
    const frames = () =>
      packets
        .slice(offset)
        .flatMap((packet) =>
          packet.type === 'frame'
            ? [typeof packet.frame === 'string' ? JSON.parse(packet.frame) : packet.frame]
            : [],
        );
    const resultOf = () =>
      frames().find(
        (frame) => frame.event?.type === 'tool.finished' && frame.event.callId === `call-${id}`,
      )?.event;
    const requestOf = () =>
      frames().find((frame) => frame.kind === 'request' && frame.request.type === 'permission');
    await page.locator('[data-composer-input]').fill(id);
    await page.locator('[data-composer-send="send"]').click();
    await until(() => requestOf() ?? resultOf(), `${id} 审批或结果`);
    const request = requestOf();
    if (options.automatic) {
      assert.equal(request, undefined, `${id} 不应再次询问`);
    } else {
      await answer(page, fixture, id, request, resultOf, options);
    }
    const finished = await until(resultOf, `${id} 工具结果`);
    assert.equal(finished.status, options.denied ? 'rejected' : 'ok', JSON.stringify(finished));
    await until(
      () =>
        packets.slice(offset).some((packet) => packet.type === 'status' && packet.phase === 'idle'),
      `${id} 运行收尾`,
    );
    await page.locator('[data-composer-send="send"]').waitFor();
    const sessionId = packets.slice(offset).find((packet) => packet.type === 'frame')?.sessionId;
    const records = await sessionRecords(fixture, sessionId);
    const result = records.find(
      (event) => event.type === 'tool.result' && event.callId === `call-${id}`,
    );
    assert.ok(result?.approvalId, '持久结果必须带审批引用');
    const requested = records.findLast(
      (event) => event.type === 'approval.requested' && event.callId === `call-${id}`,
    );
    assert.ok(requested?.auditId, '会话摘要必须引用中央审计');
    assert.equal('rawInput' in requested, false, '会话摘要不重复保存完整入参');
    assert.equal(result.isError === true, options.denied === true, JSON.stringify(result));
    const audit = (
      await rpc('security.audit.query', { workspaceId: 'acceptance', pageSize: 200 })
    ).items.filter((event) => event.callId === `call-${id}`);
    const decision = audit.find((event) => event.type === 'approval.resolved');
    assert.ok(decision, '缺少中央审批收尾');
    assert.equal(decision.decision, options.denied ? 'denied' : 'approved');
    if (options.source) {
      assert.equal(decision.decisionSource, options.source);
    }
    if (!options.denied) {
      assert.equal(
        audit.find((event) => event.type === 'execution.resolved')?.execution?.status,
        'succeeded',
      );
    } else {
      assert.equal(
        audit.some((event) => event.type === 'execution.resolved'),
        false,
        '拒绝不得产生执行收尾',
      );
    }
    await options.after?.(result, audit);
    report.cases.push({
      id,
      tool: call.tool,
      requestKind: request?.request.violation.kind,
      candidateKinds: request?.request.candidates.map((item) => ({
        action: item.action,
        scope: item.scope,
        kind: item.matcher?.kind,
      })),
      approvalId: result.approvalId,
      auditIds: audit.map((item) => item.id),
      decision: decision.decision,
      source: decision.decisionSource,
      execution: options.denied ? '未执行' : 'succeeded',
      completed: true,
    });
    process.stdout.write(`真实流程通过：${id} / ${decision.decisionSource}\n`);
    return { result, audit, request: request?.request };
  };
}
