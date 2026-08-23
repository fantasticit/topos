/**
 * 壳派来的 sidecar 生命周期通报。
 *
 * 「未连接」三个字回答不了用户真正在问的问题：是还没连上、是崩了、还是正在重启？
 * 三种处境该做的事完全不同——等一下 / 去看日志 / 什么都不用做。壳那边守着进程
 * （`src-tauri/src/lib.rs` 的 `supervise`），每次状态变化派一个 DOM 事件过来。
 *
 * **走 DOM 事件而不是新开一个 invoke**：invoke 白名单是一条纪律（桌面端有用例
 * 钉着「Rust 无领域 invoke」），而这条消息是壳的生命周期通报，不是领域 API。
 */
export const SIDECAR_EVENT = 'topos:sidecar';

export type SidecarState = 'ready' | 'restarting' | 'failed' | 'unknown';

export interface SidecarNotice {
  readonly state: SidecarState;
  /** 死因或错误原文。排障时这往往是唯一的线索，**不许丢**。 */
  readonly detail: string;
}

/**
 * 翻成一句人话。
 *
 * 跑起来了就**什么都不说**：一条常驻的提示等于没有提示，用户会学会无视它，
 * 于是真出事那次也一并被无视。
 */
export function sidecarNoticeOf(notice: SidecarNotice): string {
  const because = notice.detail === '' ? '' : `（${notice.detail}）`;
  if (notice.state === 'ready') {
    return '';
  }
  if (notice.state === 'restarting') {
    return `后台服务已中断${because}，正在自动重启，请稍候`;
  }
  if (notice.state === 'failed') {
    /*
     * **下一步只写他此刻真能做的那两件。**
     *
     * 从前这里写着「联系技术支持」，而本仓没有任何一处告诉用户支持渠道在哪——
     * 那半句话在屏幕上是个死胡同。这一档也不能把人指去「设置 → 诊断」：自检本身
     * 就要问后台服务，而后台服务正是起不来的那个东西。
     *
     * 留下的是两件在这台机器上确实做得到的事：重启，以及去看那份日志——壳把
     * sidecar 的 stderr 逐行转进应用日志目录的 `sidecar.log`
     * （`src-tauri/src/lib.rs` 的 `log_line`），排障时那里才有全部的行。
     */
    return `后台服务启动失败${because}，本次无法处理任何任务。请退出并重新打开应用；若仍未恢复，请查看应用日志目录下的 sidecar.log，其中逐行记录了后台服务每次启动与退出的原因`;
  }
  // 认不出的状态**原样带出来**。壳将来多一档时，少说一句比说错一句强，
  // 但一个字都不说就等于把一次异常吞了。
  return `后台服务状态：${notice.state}${because}`;
}

function noticeOf(detail: unknown): SidecarNotice {
  if (typeof detail !== 'object' || detail === null) {
    return { state: 'unknown', detail: '' };
  }
  const raw = detail as { state?: unknown; detail?: unknown };
  const state = typeof raw.state === 'string' ? raw.state : 'unknown';
  return {
    state: state as SidecarState,
    detail: typeof raw.detail === 'string' ? raw.detail : '',
  };
}

/**
 * 订阅。返回退订函数。
 *
 * **载荷缺胳膊少腿也不许炸**：它来自壳那一侧，而界面因为一条畸形通报白屏，
 * 代价和起因完全不成比例。
 */
export function subscribeSidecar(
  target: EventTarget,
  onNotice: (notice: SidecarNotice) => void,
): () => void {
  const listener = (event: Event): void => {
    onNotice(noticeOf((event as CustomEvent<unknown>).detail));
  };
  target.addEventListener(SIDECAR_EVENT, listener);
  return () => {
    target.removeEventListener(SIDECAR_EVENT, listener);
  };
}
