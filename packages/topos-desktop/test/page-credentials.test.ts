/**
 * **页面上不许再有长期凭证，也不许没有 CSP。**
 *
 * 这两条都是"改回去很容易、改回去之后没有任何东西会报错"的那一类，所以用一条
 * 扫源码的用例钉住。它扫的是**注入点本身**（壳的 `lib.rs`、开发服的 vite 插件、
 * 界面读端点的那个模块），不是全仓——判据要落在"谁有能力把凭证放到页面上"。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appRoot = path.resolve(root, '../topos-app');

/**
 * **只扫产线那一半。** Rust 的 `#[cfg(test)]` 模块里正有几条用例在断言
 * "注入语句里没有 `__TOPOS_TOKEN`"、"`?token=` 这种 URL 不该被转发"——把它们
 * 一起扫进来，这条守卫就会被自己的同伴绊倒。
 */
const lib = readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8').split(
  '#[cfg(test)]',
)[0] as string;
const vitePlugin = readFileSync(path.join(appRoot, 'vite-plugin-host.ts'), 'utf8');
const hostEndpoint = readFileSync(path.join(appRoot, 'src/platform/host/host-endpoint.ts'), 'utf8');
const cargoManifest = readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8');

const tauriConfig = JSON.parse(
  readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'),
) as {
  app: {
    macOSPrivateApi?: boolean;
    security: { csp: Record<string, string[]> | null };
  };
};
const csp = tauriConfig.app.security.csp;

/** 只看**可执行的那部分**：注释里讲"从前注的是什么"是必要的，不该被扫成违规。 */
function code(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('//') && !line.trimStart().startsWith('*'))
    .join('\n');
}

describe('页面上读不到长期凭证', () => {
  it('壳只往 window 上注端口，不注令牌', () => {
    expect(code(lib)).toContain('window.__TOPOS_PORT=');
    expect(code(lib)).not.toContain('__TOPOS_TOKEN');
  });

  it('开发服往 HTML 里塞的也只有端口', () => {
    expect(code(vitePlugin)).toContain('window.__TOPOS_PORT=');
    expect(code(vitePlugin)).not.toContain('__TOPOS_TOKEN');
  });

  it('界面这一侧根本没有装长期令牌的地方', () => {
    expect(code(hostEndpoint)).not.toContain('__TOPOS_TOKEN');
  });

  it('壳发给 sidecar 的令牌走请求头，不走 URL', () => {
    expect(code(lib)).toContain('x-topos-token');
    expect(code(lib)).not.toMatch(/\?token=/);
  });

  it('壳换的是票，且这条 invoke 在白名单里对得上', () => {
    expect(code(lib)).toContain('async fn mint_ticket');
    expect(code(lib)).toContain('"/ticket"');
  });

  it('页面重载后可从壳重新读取当前端口', () => {
    expect(code(lib)).toContain('fn host_port');
    expect(code(lib)).toContain('session_of(&app)');
  });
});

describe('内容安全策略', () => {
  it('不是 null——`csp: null` 是"什么都不管"', () => {
    expect(csp).not.toBeNull();
  });

  it('可执行脚本只许来自应用自己与插件资源那条协议，且不许 eval', () => {
    expect(csp?.['script-src']).toEqual([
      "'self'",
      'topos-plugin:',
      'http://topos-plugin.localhost',
    ]);
    expect(csp?.['script-src']).not.toContain("'unsafe-eval'");
    expect(csp?.['script-src']).not.toContain("'unsafe-inline'");
  });

  it('**`img-src` 必须放行 `data:`**——主题的 hero 是几 MB 的 data URL，写窄了它会无声消失', () => {
    /*
     * 这一条是本仓踩过的坑的正面守卫。壁纸经
     * `root.style.setProperty('background-image', url("data:image/..."))` 生效，
     * CSSOM 赋值本身不受 CSP 管，但**那个 data URL 作为图片资源受 `img-src` 管**。
     * 写成 `img-src 'self'` 的后果是：`data-bg-image=on` 在、色板也写上了、
     * 就是没有背景图，控制台里只有一条容易被忽略的 CSP 报告。
     */
    expect(csp?.['img-src']).toContain('data:');
    expect(csp?.['img-src']).toContain('blob:');
  });

  it('控制面那两条 WebSocket 连得上——`default-src` 一收窄它们就全断', () => {
    expect(csp?.['connect-src']).toContain('ws://127.0.0.1:*');
    // Tauri 的 invoke 在两个平台上各走一种形态，都得放行，否则换票这条路就断了。
    expect(csp?.['connect-src']).toContain('ipc:');
    expect(csp?.['connect-src']).toContain('http://ipc.localhost');
  });

  it('PPTX 预览可通过 blob URL 读取待解析的演示文稿', () => {
    expect(csp?.['connect-src']).toContain('blob:');
  });

  it('音视频播放器可读取本地 Blob 和工作区的短期流式地址', () => {
    expect(csp?.['media-src']).toEqual(expect.arrayContaining(['blob:', 'http://127.0.0.1:*']));
  });

  it('把该关的关上', () => {
    expect(csp?.['object-src']).toEqual(["'none'"]);
    expect(csp?.['frame-ancestors']).toEqual(["'none'"]);
    expect(csp?.['base-uri']).toEqual(["'self'"]);
  });
});

it('资料图片可从网页来源加载，脚本权限仍限于应用与插件', () => {
  expect(csp?.['img-src']).toEqual(expect.arrayContaining(['https:', 'http:']));
  expect(csp?.['script-src']).not.toEqual(expect.arrayContaining(['https:', 'http:', '*']));
});

it('macOS WebView 开启 HTML5 全屏所需的私有 API 开关', () => {
  expect(cargoManifest).toContain('"macos-private-api"');
  expect(tauriConfig.app.macOSPrivateApi).toBe(true);
});
