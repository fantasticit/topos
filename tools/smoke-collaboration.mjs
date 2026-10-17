import assert from 'node:assert/strict';

import { createCollaborationStore } from '../packages/topos-collab-server/dist/index.js';
import { startCollaborationServer } from '../packages/topos-collab-server/dist/index.js';
import { createCollabClient } from '../packages/topos-plugin-artifact/dist/node/collab-client.js';

const store = createCollaborationStore(':memory:');
const owner = store.createAccount('owner@localhost', 'long-secret-owner');
store.createAccount('editor@localhost', 'long-secret-editor');
const server = await startCollaborationServer(store);
const client = createCollabClient();
const controller = new AbortController();

async function nextMatching(iterator, type) {
  for (;;) {
    let timeout;
    const next = await Promise.race([
      iterator.next(),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`未收到 ${type} 实时事件`)), 5000);
      }),
    ]).finally(() => clearTimeout(timeout));
    if (next.done) {
      throw new Error('实时连接提前关闭');
    }
    if (next.value.payload.type === type) {
      return next.value.payload;
    }
  }
}

try {
  await client.login('owner', server.url, 'owner@localhost', 'long-secret-owner');
  await client.login('editor', server.url, 'editor@localhost', 'long-secret-editor');
  const created = await client.request('owner', 'POST', '/v1/pages', {
    title: '联调页面',
    files: { 'index.html': '<main><h1>初稿</h1></main>' },
  });
  assert.match(created.files['index.html'], /data-topos-node-id/u);
  await assert.rejects(client.request('editor', 'GET', `/v1/pages/${created.id}`));
  const invite = await client.request('owner', 'POST', `/v1/pages/${created.id}/invitations`, {
    email: 'editor@localhost',
    role: 'editor',
  });
  await client.request('editor', 'POST', `/v1/invitations/${invite.id}/accept`);
  const reader = await client.request('editor', 'GET', `/v1/pages/${created.id}`);
  assert.equal(reader.version, 1);
  const events = client.subscribe('owner', controller.signal)[Symbol.asyncIterator]();
  client.watch('owner', created.id);
  await nextMatching(events, 'resync');
  const committed = await client.request('editor', 'POST', `/v1/pages/${created.id}/commits`, {
    baseVersion: 1,
    operationId: 'smoke-commit',
    changes: { 'index.html': '<main><h1>协作修改</h1></main>' },
  });
  assert.equal(committed.version, 2);
  assert.equal((await nextMatching(events, 'version')).version, 2);
  const published = await client.request('owner', 'POST', `/v1/pages/${created.id}/publish`, {
    baseVersion: 2,
  });
  assert.equal(published.version, 2);
  assert.equal(
    (await client.request('editor', 'GET', `/v1/pages/${created.id}/published`)).version,
    2,
  );
  await assert.rejects(
    client.request('owner', 'POST', `/v1/pages/${created.id}/commits`, {
      baseVersion: 1,
      operationId: 'stale-commit',
      changes: { 'index.html': '覆盖' },
    }),
  );
  const table = await client.request('owner', 'POST', `/v1/pages/${created.id}/tables`, {
    name: '任务',
    schema: { title: 'text' },
  });
  const record = await client.request(
    'editor',
    'POST',
    `/v1/pages/${created.id}/tables/${table.id}/records`,
    {
      properties: { title: { text: '待处理' } },
    },
  );
  assert.equal(record.properties.title.text, '待处理');
  assert.deepEqual((await nextMatching(events, 'tables-updated')).tableIds, [table.id]);
  const ownerPage = await client.request('owner', 'GET', `/v1/pages/${created.id}`);
  assert.equal(ownerPage.version, 2);
  assert.equal(ownerPage.sourceArtifactId, undefined);
  assert.equal(owner.id.length > 0, true);
  process.stdout.write('协作服务与桌面客户端端到端联调通过。\n');
} finally {
  controller.abort();
  await client.disconnect('owner');
  await client.disconnect('editor');
  await server.close();
  store.close();
}
