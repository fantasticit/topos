import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { DESKTOP_RUNTIME_PACKAGES } from '../scripts/build-sidecar.mjs';
import { portListening, prepareDevRuntime } from '../scripts/ensure-app-dev.mjs';

describe('前端 dev 端口', () => {
  it('本机端口有人听才算可复用', async () => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as net.AddressInfo;
    expect(await portListening(port)).toBe(true);
    server.close();
    await once(server, 'close');

    const refused = new net.Socket();
    queueMicrotask(() => refused.emit('error', new Error('refused')));
    expect(await portListening(port, () => refused)).toBe(false);
  });
});

/**
 * **`tauri dev` 必须先把 sidecar 那两个包重建一遍。**
 *
 * `beforeDevCommand` 原本只起界面的 vite dev server。界面因此是热的，而**宿主跑的是
 * 盘上那份旧 `dist`**——改了 `@topos/core` 或 `@topos/host` 之后 `tauri dev` 一切正常，
 * 只是新东西不在那儿。实测就是这么现形的：`+` 号里新加的一档画出来了，点开却是空的，
 * 因为宿主还是旧的那份列表接口。
 *
 * 这条**不报错**，与本仓其它几处"安静的降级"是同一类：界面在、按钮在、结果不对。
 * 打包那一侧本来就是响的（`stageSidecar` 找不到 `dist` 直接抛），只有 dev 这条是哑的。
 *
 * 判据落在**真的跑了构建**上，不是"命令串里含 build 这个词"：后者在参数写错时照样绿。
 */
describe('起 dev 之前先重建 sidecar', () => {
  it('构建的是 core 与 host 两个包，且排在最前', async () => {
    const ran: string[] = [];
    await prepareDevRuntime({
      run: async (command: string, args: readonly string[]) => {
        ran.push([command, ...args].join(' '));
      },
      stage: async () => {
        ran.push('stage');
      },
      startFrontend: async () => {
        ran.push('frontend');
      },
    });

    // 完整顺序由下面「构建之后把 sidecar 重铺一遍」那一档钉；这里只钉构建的内容。
    expect(ran[0]).toContain('@topos/core');
    expect(ran[0]).toContain('@topos/host');
    expect(ran[0]).toContain('build');
  });

  /*
   * dev 与打包必须构建同一份闭包：清单里的每个根都要带 `...`，否则 pnpm 只建根本身，
   * `@topos/ui` 这类不在清单里、却被插件依赖的工作区包留着旧 `dist`，界面照样是旧的。
   */
  it('构建清单里每个根都连同其工作区依赖闭包一起构建，与打包一致', async () => {
    const filters: string[] = [];
    await prepareDevRuntime({
      run: async (_command: string, args: readonly string[]) => {
        args.forEach((arg, at) => {
          if (arg === '--filter') {
            filters.push(args[at + 1] ?? '');
          }
        });
      },
      stage: async () => undefined,
      startFrontend: async () => undefined,
    });

    expect(filters).toEqual(DESKTOP_RUNTIME_PACKAGES.map((name) => `${name}...`));
  });

  it('构建失败就不起前端——起了的话用户看到的是一个跑着旧宿主的界面', async () => {
    const ran: string[] = [];

    await expect(
      prepareDevRuntime({
        run: async () => {
          throw new Error('tsc 炸了');
        },
        startFrontend: async () => {
          ran.push('frontend');
        },
      }),
    ).rejects.toThrow('tsc');
    expect(ran).toEqual([]);
  });
});

/**
 * **构建完还得把 sidecar 重铺一遍。**
 *
 * `src-tauri/src/lib.rs` 的 `host_command` **优先用包里那一份**——它起的是
 * `sidecar/bin/topos-host.mjs`，也就是 `stageSidecar` 铺出来的那份**拷贝**，
 * 而不是 `packages/topos-host/dist`。于是陈旧链有两跳：
 *
 * ```
 * src → dist（`pnpm build`）→ sidecar/ 里的拷贝（`stageSidecar`）→ 应用起的那一份
 * ```
 *
 * 只补第一跳的后果是实测出来的：用户重新编译了 core 与 host、重启了应用，
 * **新功能照样不在**——因为应用起的是几小时前铺好的那份拷贝。而这件事**不报错**。
 *
 * 判据落在"真的铺了，且排在构建之后、起前端之前"：铺在构建之前等于铺了个旧的，
 * 而 `stageSidecar` 找不到 `dist` 时会直接抛（它自己写着"本脚本不替你决定构建顺序"）。
 */
describe('构建之后把 sidecar 重铺一遍', () => {
  it('顺序是构建 → 铺包 → 起前端', async () => {
    const ran: string[] = [];
    await prepareDevRuntime({
      run: async (command: string, args: readonly string[]) => {
        ran.push([command, ...args].join(' '));
      },
      stage: async () => {
        ran.push('stage');
      },
      startFrontend: async () => {
        ran.push('frontend');
      },
    });

    expect(ran).toHaveLength(3);
    expect(ran[0]).toContain('build');
    expect(ran[1]).toBe('stage');
    expect(ran[2]).toBe('frontend');
  });

  it('开发准备调用完整 sidecar 构建，而不是只铺包树遗漏 Tauri externalBin', async () => {
    const source = await readFile(
      path.resolve(import.meta.dirname, '../scripts/ensure-app-dev.mjs'),
      'utf8',
    );
    expect(source).toContain('options.stage ?? buildSidecar');
  });

  it('铺包失败就不起前端——起了的话跑的是上一次那份拷贝', async () => {
    const ran: string[] = [];

    await expect(
      prepareDevRuntime({
        run: async () => undefined,
        stage: async () => {
          throw new Error('铺不出来');
        },
        startFrontend: async () => {
          ran.push('frontend');
        },
      }),
    ).rejects.toThrow('铺不出来');
    expect(ran).toEqual([]);
  });
});
