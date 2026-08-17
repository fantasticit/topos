/**
 * **sidecar 崩了要说出来，而不是只把连接状态变灰。**
 *
 * 「未连接」这三个字回答不了用户真正在问的那个问题：是还没连上、还是崩了、
 * 还是正在重启？三种处境该做的事完全不同（等一下 / 看日志 / 什么都不用做）。
 *
 * 壳那边守着 sidecar，崩了会重启并派一个 `topos:sidecar` 事件过来
 * （`src-tauri/src/lib.rs` 的 `notify_ui`）。界面要认这条，把它翻成一句人话。
 */
import { describe, expect, it } from 'vitest';

import { sidecarNoticeOf, subscribeSidecar, type SidecarState } from '@/sidecar-notice.js';

describe('sidecar 状态翻成人话', () => {
  it('崩了正在重启时说得出「正在重启」，不是一句「未连接」', () => {
    expect(sidecarNoticeOf({ state: 'restarting', detail: '退出码 1' })).toContain('重启');
  });

  it('带上死因——排障时那就是唯一线索', () => {
    expect(sidecarNoticeOf({ state: 'restarting', detail: '被信号杀掉' })).toContain('被信号杀掉');
  });

  it('起不来和崩了要分开说：一个要看日志，一个等一下就好', () => {
    const failed = sidecarNoticeOf({ state: 'failed', detail: 'ENOENT' });
    const restarting = sidecarNoticeOf({ state: 'restarting', detail: '退出码 1' });

    expect(failed).not.toBe(restarting);
    expect(failed).toContain('ENOENT');
  });

  it('跑起来了就什么都不说——一条常驻的提示等于没有提示', () => {
    expect(sidecarNoticeOf({ state: 'ready', detail: '' })).toBe('');
  });

  it('认不出的状态原样带出来，不吞掉', () => {
    // 壳将来多一档状态时，界面少说一句比说错一句强，但**不能什么都不说**。
    expect(sidecarNoticeOf({ state: 'zonked' as SidecarState, detail: '' })).not.toBe('');
  });
});

describe('订阅壳派来的事件', () => {
  it('收得到，且退订之后不再收', () => {
    const seen: string[] = [];
    const stop = subscribeSidecar(window, (notice) => {
      seen.push(notice.state);
    });

    window.dispatchEvent(
      new CustomEvent('topos:sidecar', { detail: { state: 'restarting', detail: '退出码 1' } }),
    );
    stop();
    window.dispatchEvent(
      new CustomEvent('topos:sidecar', { detail: { state: 'ready', detail: '' } }),
    );

    expect(seen).toEqual(['restarting']);
  });

  /**
   * **Wire**：光有翻译函数不算数。本仓库出过「有实现、有用例、有导出，全仓零调用者」，
   * 这一条盯住最后一段线——壳派事件过来，界面真的把那句话摆出去了。
   */
  it('壳派事件过来时，界面真的把那句话摆了出去', async () => {
    const { useHostRuntime } = await import('@/use-host.js');
    const { renderHook } = await import('@testing-library/react');
    const said: string[] = [];
    const dispatch = (action: { type: string; message?: string }): void => {
      if (action.type === 'error' && action.message !== undefined) {
        said.push(action.message);
      }
    };

    renderHook(() => useHostRuntime(undefined, dispatch as never));
    window.dispatchEvent(
      new CustomEvent('topos:sidecar', { detail: { state: 'restarting', detail: '退出码 1' } }),
    );

    expect(said.join('')).toContain('正在自动重启');
  });

  it('载荷缺胳膊少腿也不许炸——那是壳发来的，界面不能因此白屏', () => {
    const seen: string[] = [];
    const stop = subscribeSidecar(window, (notice) => {
      seen.push(notice.state);
    });

    window.dispatchEvent(new CustomEvent('topos:sidecar', { detail: undefined }));
    stop();

    expect(seen).toEqual(['unknown']);
  });
});
