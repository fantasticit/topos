import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFixtureLifecycle } from './fixture-lifecycle.mjs';

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('关闭服务等待在途请求与终端状态保存，关闭期间拒绝新请求', async () => {
  const opened = deferred();
  const saving = deferred();
  const save = deferred();
  let exists = true;
  let disposed = false;
  const fixture = createFixtureLifecycle({
    async handle(userId, method) {
      assert.equal(userId, 'run-1');
      if (method === 'terminal.open') {
        await opened.promise;
      }
      if (method === 'terminal.list') {
        return [{ id: 'terminal-1' }];
      }
      if (method === 'terminal.close') {
        saving.resolve();
        await save.promise;
        assert.equal(exists, true);
      }
    },
    async dispose() {
      disposed = true;
    },
    async remove() {
      assert.equal(disposed, true);
      exists = false;
    },
  });
  const request = fixture.handle('run-1', 'terminal.open');
  const close = fixture.close();
  assert.equal(fixture.close(), close);
  await assert.rejects(fixture.handle('run-2', 'terminal.open'));
  assert.equal(exists, true);
  opened.resolve();
  await request;
  await saving.promise;
  assert.equal(disposed, false);
  assert.equal(exists, true);
  save.resolve();
  await close;
  assert.equal(exists, false);
});

test('终端关闭或状态保存失败时保留临时目录，不提前删除锁', async () => {
  let removed = false;
  const fixture = createFixtureLifecycle({
    async handle(_userId, method) {
      if (method === 'terminal.list') {
        return [{ id: 'terminal-1' }];
      }
      if (method === 'terminal.close') {
        throw new Error('保存失败');
      }
    },
    async dispose() {},
    async remove() {
      removed = true;
    },
  });
  await fixture.handle('run-1', 'terminal.read');
  await assert.rejects(fixture.close());
  assert.equal(removed, false);
});

test('页面关闭终端后服务目录仍存在，只有服务关闭才删除', async () => {
  let removed = false;
  const fixture = createFixtureLifecycle({
    async handle(_userId, method) {
      if (method === 'terminal.list') {
        return [];
      }
    },
    async dispose() {},
    async remove() {
      removed = true;
    },
  });
  await fixture.handle('run-1', 'terminal.close', { id: 'terminal-1' });
  assert.equal(removed, false);
  await fixture.close();
  assert.equal(removed, true);
});
