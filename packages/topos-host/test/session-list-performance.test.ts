import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

import { ToposHost } from '@/host.js';

it('大量会话清单以有限并发读取展示信息，并保留全部会话及排序', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-list-performance-'));
  const host = new ToposHost({ home, homedir: home, env: {} });
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await host.createWorkspace('w', '性能样本');
    for (let index = 0; index < 24; index += 1) {
      host.sessions.create(`session-${String(index)}`, 'w');
    }
    const expected = (await host.listSessions('w')).map((session) => session.sessionId);
    const read = host.process.docs.read.bind(host.process.docs);
    let started = 0;
    let active = 0;
    let maximum = 0;
    const spy = vi.spyOn(host.process.docs, 'read').mockImplementation(async (key) => {
      if (!key.endsWith('summon.json')) {
        return read(key);
      }
      started += 1;
      active += 1;
      maximum = Math.max(maximum, active);
      await gate;
      try {
        return await read(key);
      } finally {
        active -= 1;
      }
    });
    const listing = host.listSessions('w');
    try {
      await vi.waitFor(() => expect(started).toBe(8));
    } finally {
      release();
      await listing;
      spy.mockRestore();
    }
    expect(maximum).toBe(8);
    expect((await listing).map((session) => session.sessionId)).toEqual(expected);
  } finally {
    release();
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('跨目录全局清单的展示读取总并发也有上限', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-global-list-performance-'));
  const host = new ToposHost({ home, homedir: home, env: {} });
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    for (let directory = 0; directory < 8; directory += 1) {
      const workspaceId = `w${String(directory)}`;
      await host.createWorkspace(workspaceId, workspaceId);
      for (let index = 0; index < 16; index += 1) {
        host.sessions.create(`${workspaceId}-s${String(index)}`, workspaceId);
      }
    }
    const expected = (await host.listAllSessions()).map((session) => session.sessionId);
    const read = host.process.docs.read.bind(host.process.docs);
    let active = 0;
    let maximum = 0;
    const spy = vi.spyOn(host.process.docs, 'read').mockImplementation(async (key) => {
      if (!key.endsWith('summon.json')) {
        return read(key);
      }
      active += 1;
      maximum = Math.max(maximum, active);
      await gate;
      try {
        return await read(key);
      } finally {
        active -= 1;
      }
    });
    const listing = host.listAllSessions();
    try {
      await vi.waitFor(() => expect(active).toBeGreaterThanOrEqual(32));
    } finally {
      release();
      await listing;
      spy.mockRestore();
    }
    expect(maximum).toBeLessThanOrEqual(32);
    expect((await listing).map((session) => session.sessionId)).toEqual(expected);
  } finally {
    release();
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
