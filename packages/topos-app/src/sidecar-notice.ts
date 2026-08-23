/**
 * 壳派来的 sidecar 生命周期通报。
 *
 * 「未连接」三个字回答不了用户真正在问的问题：是还没连上、是崩了、还是正在重启？
 * 三种处境该做的事完全不同——等一下 / 去看日志 / 什么都不用做。壳每次连上或连不上
 * 都派一个 DOM 事件过来（`src-tauri/src/lib.rs` 的 `notify_ui`）。
 *
 * **壳不再守着一个子进程了。** `topos-automation` §2 之后后台服务是常驻进程，壳只是
 * 去连它、连不上就按需拉一次；那个重启循环（`supervise`）连同它的 stderr 转发一起
 * 删掉了。`restarting` 那一档因此今天没有任何一处会派过来——留着它是因为壳将来
 * 多一档时少说一句比说错一句强，而不是因为它现在还发生。
 *
 * **走 DOM 事件而不是新开一个 invoke**：invoke 白名单是一条纪律（桌面端有用例
 * 钉着「Rust 无领域 invoke」），而这条消息是壳的生命周期通报，不是领域 API。
 */
export const SIDECAR_EVENT = 'topos:sidecar';

export type SidecarState = 'ready' | 'restarting' | 'failed' | 'unknown';

export interface SidecarNotice {
  readonly state: SidecarState;
  /**
   * 壳给的正文。
   *
   * **它已经不是当年那种半截死因了**：`failed` 那一档带过来的是一整句三段式——
   * 要么后台服务在应答里给的，要么壳自己写的（`daemon.rs` 的 `read_side_message`、
   * `lib.rs` 的 `launch_failure_text`）。排障时这往往是唯一的线索，**不许丢**。
   */
  readonly detail: string;
  /**
   * 连不上的七档里的哪一档（`missing` / `consumed` / …）。
   *
   * **这是代码里的键，不许当名词抛给用户**（`rules/user-facing-copy.md`）。它只在
   * {@link detail} 空着的时候进那句兜底的括号里——那一档没有正文，它是仅剩的线索。
   */
  readonly reason?: string;
  /** 壳这一次给不给出「重新启动后台服务」这个入口（只有「已被取走」那一档给）。 */
  readonly restartable?: boolean;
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
    return failedText(notice);
  }
  // 认不出的状态**原样带出来**。壳将来多一档时，少说一句比说错一句强，
  // 但一个字都不说就等于把一次异常吞了。
  return `后台服务状态：${notice.state}${because}`;
}

/**
 * 连不上 / 起不来那一档。
 *
 * ## 壳给了正文就**原样显示**
 *
 * 那段正文已经是三段式。在这里再措辞一遍就是第二份事实，而两份事实里迟早有一份
 * 说错；把它塞进括号里再接一句自己的下一步，读出来是两条互相打架的指令。这条规矩
 * 不是新立的——`daemon.rs` 对后台服务给的那四档正文用的就是同一条（「壳原样显示」），
 * 界面比壳又低一层，同一条论证一字不改地适用。
 *
 * 唯一**补**的一句在 {@link restartHint}：补，不是改写，正文一个字不动。
 */
function failedText(notice: SidecarNotice): string {
  if (notice.detail !== '') {
    return `${notice.detail}${restartHint(notice)}`;
  }
  /*
   * 壳一个字都没给。**这是界面手里唯一一次该自己措辞的处境**——载荷是壳发来的，
   * 缺胳膊少腿这件事在这个文件里本来就有兜底（`noticeOf`），那就得说得出话来。
   *
   * 最后一段指的那份日志**必须真的存在**。这里曾经写着 `sidecar.log`，而那个文件
   * 已经没了：壳侧的 `forward_stderr` 整条删掉了（接住后台服务的 stderr 就得在它
   * 整个寿命里一直读，否则管子写满它阻塞；而壳一退出读端就关，那头拿到 `EPIPE`
   * ——留着那条线等于给壳留了一条新的、悄悄杀掉后台服务的路）。壳自己的那份现在
   * 叫 `shell.log`（`lib.rs` 的 `log_line`），后台服务另有自己的一份
   * （宿主包里的 `health/log.ts`，那份不归界面管）。**指一个不存在的文件比不指更糟**：
   * 照着提示去找的用户会以为是自己找错了地方。
   */
  const clue = notice.reason === undefined ? '' : `（${notice.reason}）`;
  return `后台服务启动失败${clue}，本次无法处理任何任务。请退出并重新打开应用；若仍未恢复，请查看应用日志目录下的 shell.log，其中逐行记录了每一次连接与启动的结果`;
}

/**
 * 「重新启动后台服务」那个入口够不着时补的一句。
 *
 * 只有「已被取走」那一档的正文最后一段写着「请重新启动后台服务」，而那个入口在壳的
 * **原生对话框**上，且壳只在**第一次**失败时摆它（`lib.rs` 的 `announced`，那里把这笔
 * 代价如实记着：一次重连时才出现的这一档拿不到那个入口，用户读到的就是界面上这条
 * 通报）。**一条三段式的错误消息，最后一段落空，等于整条没写**——所以补一句他此刻
 * 真的做得到的动作。
 */
function restartHint(notice: SidecarNotice): string {
  if (notice.restartable !== true) {
    return '';
  }
  return '。若窗口上没有出现「重新启动后台服务」，请退出并重新打开应用';
}

function noticeOf(detail: unknown): SidecarNotice {
  if (typeof detail !== 'object' || detail === null) {
    return { state: 'unknown', detail: '', restartable: false };
  }
  const raw = detail as {
    state?: unknown;
    detail?: unknown;
    reason?: unknown;
    restartable?: unknown;
  };
  const state = typeof raw.state === 'string' ? raw.state : 'unknown';
  /*
   * **形状不对就当没有。** 这两个字段是壳发来的，认下一个别的类型等于让壳的载荷
   * 左右界面的类型——而 `reason` 认成数字之后会被原样拼进一句给用户看的话里。
   */
  return {
    state: state as SidecarState,
    detail: typeof raw.detail === 'string' ? raw.detail : '',
    ...(typeof raw.reason === 'string' ? { reason: raw.reason } : {}),
    restartable: raw.restartable === true,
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
