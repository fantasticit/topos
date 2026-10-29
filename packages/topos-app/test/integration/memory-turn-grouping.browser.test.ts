import react from '@vitejs/plugin-react';
import { replayEvents } from '@topos/core';
import { createServerJournal } from '@topos/core/protocol';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const card = (runId: string, at: number) => ({
  type: 'extension',
  extType: 'plugin.p_Zml4dHVyZQ.context',
  payload: { runId },
  at,
  modelProjection: {
    version: 1,
    kind: 'operation',
    operation: { kind: 'slot', slot: 'fixture', role: 'user', audience: { runId }, content: [] },
  },
  uiPresentation: {
    version: 1,
    kind: 'descriptor',
    descriptor: {
      title: `过程 ${runId}`,
      key: runId,
      icon: 'database',
      blocks: [{ kind: 'text', text: `来自 ${runId} 的参考内容` }],
    },
  },
});

const values = [
  { type: 'session.started', sessionId: 'fixture-session' },
  { type: 'run.model', runId: 'run-1', at: 110 },
  card('run-1', 120),
  { type: 'user.message', text: '第一轮提问', at: 100 },
  { type: 'assistant.message', text: '第一轮回答', at: 130 },
  { type: 'run.model', runId: 'run-2', at: 210 },
  card('run-2', 220),
  { type: 'user.message', text: '第二轮提问', at: 200 },
  { type: 'assistant.message', text: '第二轮回答', at: 230 },
];
const journal = createServerJournal({ runId: 'replay-fixture' });
const frames = replayEvents(values.map((value, index) => ({ seq: index + 1, value })) as never).map(
  (event) => journal.event(event),
);
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it.each(['light', 'dark'])('重开两轮历史后参考内容只在所属轮次的过程区（%s）', async (scheme) => {
  const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
  try {
    await page.addInitScript((historyFrames) => {
      (window as Window & { __TOPOS_HISTORY_FRAMES__?: unknown[] }).__TOPOS_HISTORY_FRAMES__ =
        historyFrames;
    }, frames);
    page.on('pageerror', (error) => console.error(error));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        console.error(message.text());
      }
    });
    await page.goto(`${baseUrl}test/memory-turn-grouping.html?scheme=${scheme}`);
    const turns = page.locator('article[data-role="assistant"]');
    await expect.poll(() => turns.count()).toBe(2);
    expect(await page.locator('[data-row="view"]').count()).toBe(0);
    for (const [index, runId] of ['run-1', 'run-2'].entries()) {
      const turn = turns.nth(index);
      const summary = turn.locator('[data-turn-process-summary]');
      expect(await summary.getAttribute('aria-expanded')).toBe('false');
      await summary.click();
      expect(await turn.locator('[data-row="view"]').count()).toBe(1);
      expect(await turn.locator('[data-row="view"]').innerText()).toContain(`过程 ${runId}`);
      expect(await turn.locator('[data-row="view"]').innerText()).not.toContain(
        `过程 ${runId === 'run-1' ? 'run-2' : 'run-1'}`,
      );
    }
  } finally {
    await page.close();
  }
});
