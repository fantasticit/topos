import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fixtures, here } from './services.mjs';
import { connect, web, configure } from './clients.mjs';
import { driver } from './flows.mjs';
import { unattended } from './unattended.mjs';
import { version } from './version.mjs';
import {
  ToposHost,
  startListening,
  mintToken,
} from '../../../../packages/topos-host/dist/index.js';
import { confirmKernelPlugin } from '../../../../packages/topos-host/dist/kernel-trust.js';

const fixture = await fixtures();
fixture.here = here;
process.stdout.write(`隔离验收目录：${fixture.root}\n`);
const host = new ToposHost({
  home: fixture.home,
  homedir: fixture.homedir,
  env: fixture.env,
  pluginTrust: (request) => confirmKernelPlugin(host, request),
});
const listening = await startListening({ host, token: mintToken(), port: 0 });
const client = await connect(listening);
let ui;
const report = {
  startedAt: new Date().toISOString(),
  root: fixture.root,
  version: await version(),
  cases: [],
};
try {
  await configure(client.rpc, fixture);
  ui = await web(listening, fixture.root);
  const { page } = ui;
  await page.locator('[data-onboarding-skip]').click({ timeout: 30000 });
  await page.locator('[data-onboarding]').waitFor({ state: 'detached' });
  await page.screenshot({ path: path.join(fixture.root, 'initial.png') });
  const run = driver(ui, fixture, client.rpc, report);
  const exists = (file) =>
    access(file).then(
      () => true,
      () => false,
    );
  const absent = async (file) => assert.equal(await exists(file), false);
  const deny = (item) => item.action === 'deny' && item.scope === 'call';
  const workspace = (kind) => (item) =>
    item.action === 'allow' && item.scope === 'workspace' && item.matcher?.kind === kind;
  const file = path.join(fixture.outside, 'file.txt');
  const write = { tool: 'Write', input: { path: file, contents: '真实文件写入' } };
  await run('accept-file-deny', write, {
    denied: true,
    choose: deny,
    before: () => absent(file),
    after: () => absent(file),
  });
  await run('accept-file-allow', write, {
    before: () => absent(file),
    after: async () => assert.equal(await readFile(file, 'utf8'), write.input.contents),
  });
  const shellFile = path.join(fixture.workspace, 'shell.txt');
  const shell = {
    tool: 'PowerShell',
    input: { command: `Add-Content -LiteralPath '${shellFile}' -Value 'shell-executed'` },
  };
  await run('accept-shell-exact', shell, {
    choose: workspace('command'),
    before: () => absent(shellFile),
  });
  await run('accept-shell-repeat', shell, {
    automatic: true,
    source: 'allow-rule',
    after: async () =>
      assert.equal((await readFile(shellFile, 'utf8')).trim().split(/\r?\n/).length, 2),
  });
  const pattern = {
    tool: 'PowerShell',
    input: { command: `Get-Content -LiteralPath '${shellFile}' -TotalCount 1` },
  };
  await run('accept-shell-pattern', pattern, { choose: workspace('command-pattern') });
  await run(
    'accept-shell-pattern-repeat',
    { ...pattern, input: { command: `Get-Content -LiteralPath '${shellFile}' -TotalCount 2` } },
    { automatic: true, source: 'allow-rule' },
  );
  const mcp = { tool: 'mcp__acceptance__write_marker', input: { text: 'mcp-executed' } };
  await run('accept-mcp-allow', mcp, { choose: workspace('external-tool') });
  await run('accept-mcp-repeat', mcp, {
    automatic: true,
    source: 'allow-rule',
    after: async () =>
      assert.equal(
        (await readFile(path.join(fixture.workspace, 'mcp.txt'), 'utf8')).trim().split('\n').length,
        2,
      ),
  });
  const network = {
    tool: 'acceptance_fetch',
    input: { url: `http://127.0.0.1:${fixture.network.port}/side-effect` },
  };
  await run('accept-network-deny', network, {
    denied: true,
    choose: deny,
    after: () => assert.equal(fixture.networkCalls.length, 0),
  });
  await run('accept-network-allow', network, {
    choose: workspace('network'),
    after: () => assert.equal(fixture.networkCalls.length, 1),
  });
  await run('accept-network-repeat', network, {
    automatic: true,
    source: 'allow-rule',
    after: () => assert.equal(fixture.networkCalls.length, 2),
  });
  const bulk = path.join(fixture.workspace, 'bulk-fixture');
  assert.equal(path.dirname(bulk), fixture.workspace);
  await mkdir(bulk);
  await writeFile(path.join(bulk, 'a.txt'), 'A');
  await writeFile(path.join(bulk, 'b.txt'), 'B');
  const deletion = { tool: 'PowerShell', input: { command: `rm -r '${bulk}'` } };
  await run('accept-bulk-deny', deletion, {
    denied: true,
    choose: deny,
    before: (request) => assert.equal(request.violation.kind, 'delete.bulk'),
    after: async () => assert.equal(await readFile(path.join(bulk, 'a.txt'), 'utf8'), 'A'),
  });
  await run('accept-bulk-allow', deletion, { after: () => absent(bulk) });
  await unattended(fixture, client.rpc, report);
  assert.deepEqual(await version(), report.version, '验收期间不得替换已加载的生产代码');
  assert.equal(
    new Set(report.cases.filter((item) => item.approvalId).map((item) => item.approvalId)).size,
    report.cases.filter((item) => item.approvalId).length,
    '跨轮次审批编号不能重复',
  );
  report.finishedAt = new Date().toISOString();
  report.browserErrors = ui.errors;
} catch (error) {
  process.stderr.write(`${error.stack ?? error}\n`);
  if (ui) {
    await writeFile(path.join(fixture.root, 'wire.json'), JSON.stringify(ui.packets, null, 2));
    await ui.page.screenshot({ path: path.join(fixture.root, 'failure.png') }).catch(() => {});
    process.stderr.write(`${(await ui.page.locator('body').innerText()).slice(0, 3000)}\n`);
  }
  process.stderr.write(`模型请求摘要：${JSON.stringify(fixture.modelCalls)}\n`);
  report.error = String(error);
  process.exitCode = 1;
} finally {
  await writeFile(path.join(fixture.root, 'report.json'), JSON.stringify(report, null, 2));
  await ui?.close();
  client.close();
  await listening.close();
  await host.releaseSessionLocks();
  host.dispose();
  await fixture.close();
}
