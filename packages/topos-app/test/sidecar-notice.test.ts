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

import {
  sidecarNoticeOf,
  subscribeSidecar,
  type SidecarNotice,
  type SidecarState,
} from '@/sidecar-notice.js';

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

  /**
   * **指一个不存在的文件比不指更糟。**
   *
   * 这里曾经写着「请查看应用日志目录下的 sidecar.log」。那个文件**已经没了**：壳侧的
   * `forward_stderr` 整条删掉了（接住后台服务的 stderr 就得在它整个寿命里一直读，
   * 否则管子写满它阻塞；而壳一退出读端就关，那头拿到 `EPIPE`——留着那条线等于给壳留了
   * 一条新的、悄悄杀掉后台服务的路）。日志现在两份：后台服务自己落的那份
   * （`@topos/host` 的 `health/log.ts`），以及壳自己的 `shell.log`。
   *
   * 一个照着提示去找的用户会打开日志目录、找不到那个文件，然后**以为自己找错了地方**。
   */
  it('一个字都不许再提 sidecar.log——那个文件已经不存在了', () => {
    const said = [
      sidecarNoticeOf({ state: 'failed', detail: '' }),
      sidecarNoticeOf({ state: 'failed', detail: '起不来' }),
      sidecarNoticeOf({ state: 'restarting', detail: '退出码 1' }),
      sidecarNoticeOf({ state: 'unknown', detail: '' }),
    ].join('\n');

    expect(said).not.toContain('sidecar.log');
  });

  /**
   * **壳给的那段正文原样显示，不在外面再套一层自己的措辞。**
   *
   * `notify_ui` 的 `detail` 已经不是当年那种半截死因了：`failed` 那一档带过来的是
   * **一整句三段式**——要么后台服务在应答里给的，要么壳自己写的
   * （`daemon.rs` 的 `read_side_message` / `lib.rs` 的 `launch_failure_text`）。
   * 在这里再措辞一遍就是第二份事实，而两份事实里迟早有一份说错；把它塞进括号里
   * 再接一句自己的下一步，读出来是两条互相打架的指令。
   *
   * 这条规矩不是新立的：`daemon.rs` 对后台服务给的那四档正文用的就是同一条
   * （「壳原样显示」），界面比壳又低一层，同一条论证一字不改地适用。
   */
  it('壳给了正文就原样显示，不再包一层自己的话', () => {
    const authored =
      '应用无法连接到后台服务：后台服务当前没有在运行，本次启动没有找到它留下的连接信息。请退出并重新打开应用。';

    expect(sidecarNoticeOf({ state: 'failed', detail: authored, reason: 'missing' })).toBe(
      authored,
    );
  });

  /**
   * **正文是空的时候仍然得说出三段。**
   *
   * 载荷是壳发来的，缺胳膊少腿这件事必须有兜底（同一个文件里 `noticeOf` 守的就是它）。
   * 这一档是界面手里唯一一次该自己措辞的处境，判据仍是 `rules/user-facing-copy.md`
   * 的三段式：出了什么事、有什么后果、**现在做什么**——而最后那一段要指向一个真的
   * 存在的文件。
   */
  it('壳没给正文时自己说满三段，并指向真的存在的那份日志', () => {
    const said = sidecarNoticeOf({ state: 'failed', detail: '', reason: 'malformed' });

    expect(said).toContain('无法处理任何任务');
    expect(said).toContain('退出并重新打开应用');
    expect(said).toContain('shell.log');
    // 这一档没有正文，`reason` 就是排障时仅剩的线索——吞掉它等于把一次异常吞了。
    expect(said).toContain('malformed');
  });

  /**
   * **`restartable` 为真时，最后一段不能落空。**
   *
   * 那一档（只有「已被取走」）的正文最后一段写着「请重新启动后台服务」，而那个入口
   * 在壳的**原生对话框**上，且壳只在**第一次**失败时摆它（`lib.rs` 的 `announced`，
   * 那里的注释把这笔代价如实记着：一次重连时才出现的这一档拿不到那个入口，
   * 用户读到的就是界面上这条通报）。
   *
   * 于是界面补一句他此刻真的做得到的动作——补，不是改写：正文一个字不动。
   */
  it('给得出重新启动这个入口时，补一句他真的做得到的动作', () => {
    const authored = '应用无法连接到后台服务：连接凭据已被取走。请重新启动后台服务后再打开应用。';
    const said = sidecarNoticeOf({
      state: 'failed',
      detail: authored,
      reason: 'consumed',
      restartable: true,
    });

    expect(said.startsWith(authored)).toBe(true);
    expect(said).not.toBe(authored);
    expect(said).toContain('重新启动后台服务');
    expect(said).toContain('退出并重新打开应用');
  });

  it('给不出那个入口的六档一个字都不补', () => {
    const authored =
      '应用无法连接到后台服务：后台服务留下的连接信息无法识别。请退出并重新打开应用。';

    expect(
      sidecarNoticeOf({
        state: 'failed',
        detail: authored,
        reason: 'malformed',
        restartable: false,
      }),
    ).toBe(authored);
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

  /**
   * **壳多给的两个字段不许在这一层被吞掉。**
   *
   * `notify_ui` 现在派 `reason`（七档里的哪一档）与 `restartable`（这一档给不给
   * 「重新启动后台服务」的入口）。解析器只认 `state` / `detail` 的话，这两样在进门
   * 那一刻就没了，而**丢字段不报错**——与 `sidecar.log` 那处是同一类账。
   */
  it('壳新给的 reason 与 restartable 接得住，不在解析这一层丢掉', () => {
    const seen: SidecarNotice[] = [];
    const stop = subscribeSidecar(window, (notice) => {
      seen.push(notice);
    });

    window.dispatchEvent(
      new CustomEvent('topos:sidecar', {
        detail: { state: 'failed', detail: '连不上', reason: 'consumed', restartable: true },
      }),
    );
    stop();

    expect(seen).toEqual([
      { state: 'failed', detail: '连不上', reason: 'consumed', restartable: true },
    ]);
  });

  it('那两个字段形状不对就当没有——壳的载荷不许左右界面的类型', () => {
    const seen: SidecarNotice[] = [];
    const stop = subscribeSidecar(window, (notice) => {
      seen.push(notice);
    });

    window.dispatchEvent(
      new CustomEvent('topos:sidecar', {
        detail: { state: 'failed', detail: '', reason: 7, restartable: 'yes' },
      }),
    );
    stop();

    expect(seen).toEqual([{ state: 'failed', detail: '', restartable: false }]);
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
