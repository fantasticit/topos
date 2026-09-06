/**
 * 选一个本地压缩包：**能拿到路径就别读内容**。
 *
 * ## 为什么要有这条，而不是继续用 `<input type="file">`
 *
 * webview 里的 `File` 说不出自己在盘上的路径，于是压缩包那条路只能
 * 「读进内存 → base64（+37%）→ JSON 串 → WebSocket → 解码 → 写回盘」。
 * 而 `installSkills` 要的**本来就是一条盘上的路径**——桌面端明明有原生对话框
 * （「选择目录」走的就是它），却在这一条上绕了一整圈内存。
 *
 * 那一圈上每一处都实测出过毛病：控制面的消息上限对单帧形同虚设（40 MB 单帧
 * 畅通无阻）、接收是 O(n²)（16 MB 要 454 ms）。走路径之后这些全都不再发生，
 * 且与包多大无关。
 *
 * ## 三态而不是「有没有」
 *
 * 「用户取消了」与「这个环境没有原生对话框」必须分得开：前者该什么都不做，
 * 后者要退回 `<input type="file">`。合成一个 `undefined` 的话，用户按一次
 * 取消就会莫名其妙再弹一个网页版的文件框。
 */
import { describe, expect, it } from 'vitest';

import { pickArchivePath, type ArchivePickerGlobals } from '@/platform/desktop/pick-archive.js';

function tauriWith(reply: unknown): ArchivePickerGlobals {
  return {
    __TAURI__: {
      core: { invoke: async (command) => (command === 'pick_file' ? reply : undefined) },
    },
  };
}

describe('选压缩包优先走原生对话框', () => {
  it('注入的那一支最优先——用例与外壳都靠它', async () => {
    const picked = await pickArchivePath({
      __TOPOS_PICK_ARCHIVE: async () => '/Users/me/charts.zip',
      ...tauriWith('/never/used.zip'),
    });

    expect(picked).toEqual({ kind: 'picked', path: '/Users/me/charts.zip' });
  });

  it('Tauri 在就调 pick_file', async () => {
    const picked = await pickArchivePath(tauriWith('C:\\Users\\me\\charts.tar.gz'));

    expect(picked).toEqual({ kind: 'picked', path: 'C:\\Users\\me\\charts.tar.gz' });
  });

  it('__TAURI_INTERNALS__ 那一支同样认', async () => {
    const picked = await pickArchivePath({
      __TAURI_INTERNALS__: { invoke: async () => '/Users/me/a.tgz' },
    });

    expect(picked).toEqual({ kind: 'picked', path: '/Users/me/a.tgz' });
  });

  /** 用户按了取消：**什么都不做**，不能退回去弹一个网页版的文件框。 */
  it('原生对话框回空 = 用户取消，不是没有这条能力', async () => {
    expect(await pickArchivePath(tauriWith(null))).toEqual({ kind: 'cancelled' });
    expect(await pickArchivePath(tauriWith(''))).toEqual({ kind: 'cancelled' });
  });

  /** 没有 Tauri（浏览器里跑的开发服）：说出来，让调用方退回 file input。 */
  it('没有原生对话框时报 unsupported', async () => {
    expect(await pickArchivePath({})).toEqual({ kind: 'unsupported' });
  });

  /**
   * 命令不存在（旧版外壳配着新版页面）时也算没有这条能力——退回 file input
   * 仍然装得上，而当成"取消"会让按钮点了毫无反应。
   */
  it('invoke 抛出时退回 unsupported，不是静默无反应', async () => {
    const picked = await pickArchivePath({
      __TAURI__: {
        core: {
          invoke: async () => {
            throw new Error('未注册的命令');
          },
        },
      },
    });

    expect(picked).toEqual({ kind: 'unsupported' });
  });
});
