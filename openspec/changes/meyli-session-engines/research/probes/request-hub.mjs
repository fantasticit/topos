import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { run, repo } from './common.mjs';

// 诊断现有源码中的请求槽，不把内部类当成插件公开端口。
await run('offline-request-hub', async (c) => {
  const hubUrl = pathToFileURL(join(repo, 'packages/topos-host/src/request-hub.ts')).href;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === '@topos/core' && context.parentURL === hubUrl) {
        return {
          url: pathToFileURL(join(repo, 'packages/topos-core/src/protocol/requests.ts')).href,
          shortCircuit: true,
        };
      }
      return next(specifier, context);
    },
  });
  c.onCleanup(() => hook.deregister());
  const { createRequestHub } = await import(hubUrl);
  const hub = createRequestHub();
  const request = {
    type: 'permission',
    violation: { kind: 'path.outside', path: c.outside, workspaceRoot: c.cwd, access: 'write' },
  };
  const answer = hub.parkPermission('session-a', 'request-a', request);
  const allowed = { type: 'permission', decision: 'allowed-once' };
  assert.equal(hub.answer('session-b', 'request-a', allowed), false);
  assert.equal(hub.answer('session-a', 'request-a', { type: 'input', outcome: 'answered' }), false);
  assert.equal(hub.answer('session-a', 'request-a', allowed), true);
  assert.equal(hub.answer('session-a', 'request-a', allowed), false);
  assert.equal((await answer).decision, 'allowed-once');
  const cancelled = hub.parkPermission('session-a', 'request-b', request);
  hub.dropSession('session-a');
  assert.equal((await cancelled).decision, 'cancelled');
  assert.equal(hub.answer('session-a', 'request-b', allowed), false);
  c.log('request-hub-contract', { count: 7, duplicate: false, late: false });
});
