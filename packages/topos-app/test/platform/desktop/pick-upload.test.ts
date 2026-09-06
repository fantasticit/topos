/**
 * 选要上传的附件：**能拿到路径就别读内容**。
 *
 * 与 `pick-archive.test.ts` 是同一条裁决的第二个落点。那一条守的是技能压缩包，
 * 这一条守的是输入框里的附件——而附件才是用户每天都在做的那件事，也正是它把
 * 界面整个卡死过（200 MB 的文件读成 base64、塞进单帧 JSON-RPC，主线程同步序列化）。
 *
 * ## 三态而不是「有没有」
 *
 * 「用户取消了」与「这个环境没有原生对话框」必须分得开：前者该**什么都不做**，
 * 后者要退回 `<input type="file">`。合成一个 `undefined` 的话，用户按一次取消
 * 就会莫名其妙再弹一个网页版的文件框。
 *
 * ## 为什么是复数
 *
 * 回形针那个按钮本来就是 `multiple`。原生对话框只回一条路径的话，桌面端会**倒退**
 * 成一次只能挑一份——修一个卡死的 bug 顺手砍掉一个既有能力，用户只会觉得又坏了一处。
 */
import { describe, expect, it } from 'vitest';

import {
  nativeFilePickerAvailable,
  pickUploadPaths,
  type UploadPickerGlobals,
} from '@/platform/desktop/pick-upload.js';

function tauriWith(reply: unknown): UploadPickerGlobals {
  return {
    __TAURI__: {
      core: { invoke: async (command) => (command === 'pick_upload_files' ? reply : undefined) },
    },
  };
}

describe('选附件优先走原生对话框', () => {
  it('注入的那一支最优先——用例与外壳都靠它', async () => {
    const picked = await pickUploadPaths({
      __TOPOS_PICK_UPLOAD: async () => ['/Users/me/报告.pdf'],
      ...tauriWith(['/never/used.pdf']),
    });

    expect(picked).toEqual({ kind: 'picked', paths: ['/Users/me/报告.pdf'] });
  });

  it('Tauri 在就调 pick_upload_files，一次挑几份就回几条', async () => {
    const picked = await pickUploadPaths(tauriWith(['C:\\Users\\me\\甲.png', '/tmp/乙.pdf']));

    expect(picked).toEqual({ kind: 'picked', paths: ['C:\\Users\\me\\甲.png', '/tmp/乙.pdf'] });
  });

  it('__TAURI_INTERNALS__ 那一支同样认', async () => {
    const picked = await pickUploadPaths({
      __TAURI_INTERNALS__: { invoke: async () => ['/Users/me/a.txt'] },
    });

    expect(picked).toEqual({ kind: 'picked', paths: ['/Users/me/a.txt'] });
  });

  /** 用户按了取消：**什么都不做**，不能退回去弹一个网页版的文件框。 */
  it('原生对话框回空 = 用户取消，不是没有这条能力', async () => {
    expect(await pickUploadPaths(tauriWith(null))).toEqual({ kind: 'cancelled' });
    expect(await pickUploadPaths(tauriWith([]))).toEqual({ kind: 'cancelled' });
  });

  /** 没有 Tauri（浏览器里跑的开发服，或单独部署的网页）：说出来，让调用方退回 file input。 */
  it('没有原生对话框时报 unsupported', async () => {
    expect(await pickUploadPaths({})).toEqual({ kind: 'unsupported' });
  });

  /**
   * 命令不存在（旧版外壳配着新版页面）时也算没有这条能力——退回 file input 仍然传得上，
   * 而当成"取消"会让按钮点了毫无反应。
   */
  it('invoke 抛出时退回 unsupported，不是静默无反应', async () => {
    const picked = await pickUploadPaths({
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

  /** 回来的东西不是路径（旧壳回了别的形状）：当没有这条能力，别把 `undefined` 拼进路径。 */
  it('回的不是字符串数组时也算 unsupported', async () => {
    expect(await pickUploadPaths(tauriWith([1, 2]))).toEqual({ kind: 'unsupported' });
  });
});

/**
 * **这一格决定超限时那句话怎么写。**
 *
 * 桌面端还有「用回形针按钮选文件」这条出路（走路径，与文件多大无关），网页端没有。
 * 两种情形给同一句话，必然有一头指向一个用户执行不了的下一步。
 */
describe('这个环境有没有原生文件对话框', () => {
  it('注入的桩与 Tauri 都算有', () => {
    expect(nativeFilePickerAvailable({ __TOPOS_PICK_UPLOAD: async () => [] })).toBe(true);
    expect(nativeFilePickerAvailable(tauriWith([]))).toBe(true);
    expect(nativeFilePickerAvailable({ __TAURI_INTERNALS__: { invoke: async () => [] } })).toBe(
      true,
    );
  });

  it('什么都没有就是没有', () => {
    expect(nativeFilePickerAvailable({})).toBe(false);
  });
});
