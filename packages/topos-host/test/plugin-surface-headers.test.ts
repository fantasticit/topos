/**
 * 插件界面资源的响应头经**真实监听端口**交付（design §12.6 裁定 2026-10-09）。
 *
 * 界面跑在 `sandbox="allow-scripts"` 里，文档源是不透明的 `null`：构建产物的
 * `<script type="module" crossorigin>` 与 `<link crossorigin>` 按 CORS 取，缺
 * `Access-Control-Allow-Origin` 即整页一行脚本都不执行；组件库运行时注入的 `<style>`
 * 撞上 `style-src 'self'` 即全部作废。这里钉住修法的四条边界：每次文档响应一枚新 nonce
 * 且只经文档自己交给界面、绝不回退到 `'unsafe-inline'`、CORS 只答 `null` 源、只答界面
 * 子资源。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { pluginPackageDigest, type PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
import { afterEach, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { startListening } from '@/listen.js';
import { mintToken } from '@/token.js';

import { withHost } from './support.js';

const roots: string[] = [];
const DOCUMENT =
  '<!doctype html><html><head><meta charset="UTF-8" /><title>夹具</title>' +
  '<script type="module" crossorigin src="./entry.js"></script></head>' +
  '<body><div id="root"></div></body></html>';

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function catalog(): Promise<readonly PluginRuntimeCatalogEntry[]> {
  const packageRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-surface-headers-'));
  roots.push(packageRoot);
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(path.join(packageRoot, 'dist', 'index.html'), DOCUMENT);
  await writeFile(path.join(packageRoot, 'dist', 'entry.js'), 'export {};\n');
  await writeFile(path.join(packageRoot, 'dist', 'entry.css'), 'body{margin:0}\n');
  return [
    {
      manifest: {
        id: '@fixture/surface-headers',
        version: '1.0.0',
        protocol: { major: 1, minor: 0 },
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'surface-headers',
          title: '界面夹具',
          description: '验证界面资源响应头。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [
            {
              id: 'fixture-route',
              title: '夹具页面',
              icon: 'puzzle',
              slot: 'route',
              layout: 'workspace',
              entry: 'dist/index.html',
              lifecycle: 'runtime',
            },
          ],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
      source: 'bundled',
      nativeCapabilities: [],
      packageRoot,
      digest: await pluginPackageDigest(packageRoot),
      state: 'active',
    },
  ];
}

async function surfacePath(host: ToposHost): Promise<string> {
  const reply = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'plugin.surface.open',
    params: { pluginId: '@fixture/surface-headers', surfaceId: 'fixture-route' },
  });
  if (!('result' in reply)) {
    throw new Error(`界面会话未签发：${JSON.stringify(reply)}`);
  }
  return (reply.result as { path: string }).path;
}

/** 文档里交给界面的那枚 nonce（`<meta property="csp-nonce" nonce="…">`）。 */
function metaNonceOf(body: string): string | undefined {
  return /<meta property="csp-nonce" nonce="([^"]+)">/u.exec(body)?.[1];
}

function sourcesOf(csp: string | null, directiveName: string): readonly string[] {
  const directive = (csp ?? '')
    .split(';')
    .map((one) => one.trim().split(/\s+/u))
    .find(([name]) => name === directiveName);
  return directive?.slice(1) ?? [];
}

function styleSourcesOf(csp: string | null): readonly string[] {
  const directive = (csp ?? '')
    .split(';')
    .map((one) => one.trim().split(/\s+/u))
    .find(([name]) => name === 'style-src');
  return directive?.slice(1) ?? [];
}

async function withListening(
  run: (base: string, documentPath: string) => Promise<void>,
): Promise<void> {
  const entries = await catalog();
  await withHost(
    async (host) => {
      const listening = await startListening({ host, token: mintToken() });
      try {
        await run(`http://127.0.0.1:${String(listening.port)}`, await surfacePath(host));
      } finally {
        await listening.close();
      }
    },
    { pluginCatalog: entries },
  );
}

describe('隔离界面的本地预览资源', () => {
  it('允许文档自建的 Blob 原件、图片及字体，仍拒绝外部连接', async () => {
    await withListening(async (base, documentPath) => {
      const response = await fetch(`${base}${documentPath}`);
      const policy = response.headers.get('content-security-policy');
      expect(sourcesOf(policy, 'connect-src')).toEqual(["'self'", 'blob:']);
      expect(sourcesOf(policy, 'img-src')).toContain('blob:');
      expect(sourcesOf(policy, 'font-src')).toContain('blob:');
      expect(sourcesOf(policy, 'font-src')).toContain('data:');
      expect(sourcesOf(policy, 'frame-src')).toEqual(["'none'"]);
      expect(sourcesOf(policy, 'form-action')).toEqual(["'none'"]);
    });
  });
});

describe('插件界面资源的响应头', () => {
  it('每次文档响应签发一枚新 nonce，CSP 与文档里交给界面的是同一枚，且不放开内联样式', async () => {
    await withListening(async (base, documentPath) => {
      const first = await fetch(`${base}${documentPath}`);
      const second = await fetch(`${base}${documentPath}`);
      const [firstBody, secondBody] = await Promise.all([first.text(), second.text()]);
      const nonces = [metaNonceOf(firstBody), metaNonceOf(secondBody)];
      const policies = [first, second].map((one) =>
        styleSourcesOf(one.headers.get('content-security-policy')),
      );

      expect(nonces.every((nonce) => nonce !== undefined && nonce.length >= 22)).toBe(true);
      expect(nonces[0]).not.toBe(nonces[1]);
      expect(policies).toEqual([
        ["'self'", `'nonce-${nonces[0] ?? ''}'`],
        ["'self'", `'nonce-${nonces[1] ?? ''}'`],
      ]);
      expect(policies.flat()).not.toContain("'unsafe-inline'");
      // 文档其余字节原样交付：nonce 只插在 <head> 起始处，不改插件写的任何一行。
      expect(firstBody.replace(/<meta property="csp-nonce" nonce="[^"]+">/u, '')).toBe(DOCUMENT);
    });
  });

  it('界面子资源只对沙箱的 null 源给出 CORS 许可，文档本身与其它源一律不给', async () => {
    await withListening(async (base, documentPath) => {
      const scriptUrl = `${base}${documentPath.replace(/index\.html\?.*$/u, 'entry.js')}`;
      const styleUrl = `${base}${documentPath.replace(/index\.html\?.*$/u, 'entry.css')}`;
      const [script, style, foreign, absent, document] = await Promise.all([
        fetch(scriptUrl, { headers: { Origin: 'null' } }),
        fetch(styleUrl, { headers: { Origin: 'null' } }),
        fetch(scriptUrl, { headers: { Origin: 'http://127.0.0.1:1' } }),
        fetch(scriptUrl),
        fetch(`${base}${documentPath}`, { headers: { Origin: 'null' } }),
      ]);
      expect(
        [script, style, foreign, absent, document].map((one) => [
          one.status,
          one.headers.get('access-control-allow-origin'),
        ]),
      ).toEqual([
        [200, 'null'],
        [200, 'null'],
        [200, null],
        [200, null],
        [200, null],
      ]);
      expect(script.headers.get('vary')).toBe('Origin');
      // 子资源不是文档：CSP 不带 nonce，nonce 只属于签发它的那一次文档响应。
      expect(styleSourcesOf(script.headers.get('content-security-policy'))).toEqual(["'self'"]);
    });
  });

  it('界面路径之外的响应不带 CORS 许可，界面路径上的拒绝也不带', async () => {
    await withListening(async (base, documentPath) => {
      const token = documentPath.split('/')[2] ?? '';
      const responses = await Promise.all(
        [
          '/control',
          '/html-preview/unknown',
          '/agent',
          `/plugin-surface/${token}/dist/missing.js`,
          '/plugin-surface/unknown/dist/entry.js',
        ].map((pathname) => fetch(`${base}${pathname}`, { headers: { Origin: 'null' } })),
      );
      expect(
        responses.map((one) => [one.status >= 400, one.headers.get('access-control-allow-origin')]),
      ).toEqual([
        [true, null],
        [true, null],
        [true, null],
        [true, null],
        [true, null],
      ]);
    });
  });
});
