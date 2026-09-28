import type { DesktopPetVideoProfile, PetVideoClip } from '@topos/plugin-desktop-pet/browser';

export interface PetVideoRequest {
  readonly clip: string;
  readonly loop: boolean;
  /** 朝右：整体水平镜像（素材一律画朝左）。 */
  readonly mirror: boolean;
  /**
   * 片段之间是否 180ms 淡入。只有「上一段播完 → 下一段」的自然衔接才淡入：两边都是标准站姿，淡入读作过渡。
   * 中途打断（点击、拖拽、状态变化）两边姿势差异大，淡入会叠出重影，所以硬切。缺省为淡入。
   */
  readonly crossfade?: boolean | undefined;
  readonly onEnded?: (() => void) | undefined;
  /** 新片段成为前台时回调，行走据此按 `currentTime` 同步位移。 */
  readonly onReady?: ((video: HTMLVideoElement) => void) | undefined;
}

/** 素材加载失败或迟迟不就绪时释放这次切换的时限（参考 dsh-pet 的 10 秒兜底）。 */
const LOAD_TIMEOUT_MS = 10_000;
/** 加载或播放失败后隔多久把「播完」交还编排器；连续失败逐次加倍，避免坏片段被反复请求。 */
const FAILURE_BACKOFF_MS = 1_000;
const FAILURE_BACKOFF_MAX_MS = 30_000;
/** 自然衔接的淡入时长，与样式表 `.videoLayer` 的过渡一致。 */
export const PET_VIDEO_CROSSFADE_MS = 180;

/** WKWebView 用 HEVC-alpha mov，其余（Chromium / WebView2）用 VP9-alpha webm。 */
export function petVideoSourceOf(clip: PetVideoClip, canPlayHevc: boolean): string {
  return canPlayHevc && clip.mov !== undefined ? clip.mov : clip.webm;
}

/**
 * 只有 WebKit 解得出 HEVC 的 alpha。装了 HEVC 扩展的 WebView2 也会对 `hvc1` 说能播，但画出来是不透明底，
 * 所以先按内核排除 Chromium 系，再问能不能播。
 */
export function canPlayHevcAlpha(probe: HTMLVideoElement, userAgent: string): boolean {
  const webkit = /AppleWebKit/u.test(userAgent) && !/Chrom(e|ium)|Edg\//u.test(userAgent);
  return webkit && probe.canPlayType('video/mp4; codecs="hvc1"') !== '';
}

/**
 * 视频双缓冲播放器（参考 dsh-pet `switchTo`）：
 * - 新片段在后台元素上加载，`loadeddata` 后才换到前台；首段就绪前前台是带海报的那一层；
 * - 自然衔接只让新前台置顶淡入，旧层垫在下面保持不透明、淡入结束才隐藏——两层同时反向过渡时中点只剩约 75% 不透明；
 * - 被换下的元素立即暂停并摘掉播完回调，旧片段不会在稍后触发任何逻辑；
 * - 加载失败、10 秒未就绪、播放被拒或中途出错：当前画面留着，退避后交还「播完」，下一次切换硬切；
 * - 减少动态效果：停在首帧，不播放、不通知播完（由编排器计时收尾）。
 */
export class PetVideoPlayer {
  private front = 0;
  private generation = 0;
  private current: string | null = null;
  private disposed = false;
  private failures = 0;
  private leaving: number | null = null;

  constructor(
    private readonly layers: readonly [HTMLVideoElement, HTMLVideoElement],
    private readonly profile: DesktopPetVideoProfile,
    private readonly options: { readonly reducedMotion: boolean; readonly canPlayHevc: boolean },
  ) {
    for (const video of layers) {
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
    }
    // 第一层带海报：首段就绪前（以及首段就加载失败时）显示它，而不是一片透明。
    layers[0].dataset.petFront = 'true';
  }

  get clip(): string | null {
    return this.current;
  }

  /** 前台视频（行走同步位移、测试读取当前片段用）。 */
  get video(): HTMLVideoElement {
    return this.layers[this.front] as HTMLVideoElement;
  }

  play(request: PetVideoRequest): void {
    const clip = this.profile.clips[request.clip];
    if (clip === undefined || this.disposed) {
      return;
    }
    const generation = ++this.generation;
    const target = this.layers[1 - this.front] as HTMLVideoElement;
    // 还垫在新前台下面的旧层：马上要装新片段，先收起来，别让装载中的画面从下面露出。
    if (target.dataset.petFront === 'leaving') {
      delete target.dataset.petFront;
    }
    target.onended = null;
    target.loop = request.loop;
    target.dataset.petClip = request.clip;
    target.style.transform = request.mirror ? 'scaleX(-1)' : '';
    const timer = window.setTimeout(() => this.abandon(generation, request), LOAD_TIMEOUT_MS);
    const ready = () => {
      window.clearTimeout(timer);
      if (generation !== this.generation || this.disposed) {
        return;
      }
      this.swap(target, request);
    };
    target.onloadeddata = ready;
    target.onerror = () => {
      window.clearTimeout(timer);
      this.abandon(generation, request);
    };
    target.src = petVideoSourceOf(clip, this.options.canPlayHevc);
    target.load();
  }

  dispose(): void {
    this.disposed = true;
    for (const video of this.layers) {
      video.onended = null;
      video.onloadeddata = null;
      video.onerror = null;
      video.pause();
      // 只摘 src 不会释放解码器；WKWebView 的硬件解码实例有上限，反复切换宠物会耗尽。
      video.removeAttribute('src');
      video.load();
    }
    if (this.leaving !== null) {
      window.clearTimeout(this.leaving);
    }
  }

  private swap(target: HTMLVideoElement, request: PetVideoRequest): void {
    const old = this.layers[this.front] as HTMLVideoElement;
    target.onloadeddata = null;
    // 上一次失败后当前画面可能停在片段中段，这时淡入会叠出两个不同的姿势。
    const cut = request.crossfade === false || this.failures > 0;
    this.failures = 0;
    old.onended = null;
    old.onerror = null;
    old.pause();
    target.dataset.petCut = cut ? 'true' : 'false';
    target.dataset.petFront = 'true';
    this.hide(old, cut);
    this.front = 1 - this.front;
    this.current = request.clip;
    if (this.options.reducedMotion) {
      target.onerror = null;
      target.currentTime = 0;
      target.pause();
      return;
    }
    const generation = this.generation;
    const failed = () => this.fail(generation, request);
    target.onended = request.loop ? null : () => request.onEnded?.();
    target.onerror = failed;
    target.play().catch(failed);
    request.onReady?.(target);
  }

  /** 旧前台：硬切立刻隐藏；淡入时垫在新前台下面保持不透明，淡入结束再隐藏。 */
  private hide(old: HTMLVideoElement, cut: boolean): void {
    if (this.leaving !== null) {
      window.clearTimeout(this.leaving);
      this.leaving = null;
    }
    old.dataset.petCut = 'true';
    if (cut) {
      delete old.dataset.petFront;
      return;
    }
    old.dataset.petFront = 'leaving';
    this.leaving = window.setTimeout(() => {
      this.leaving = null;
      if (old.dataset.petFront === 'leaving') {
        delete old.dataset.petFront;
      }
    }, PET_VIDEO_CROSSFADE_MS);
  }

  /**
   * 这次切换作废：当前片段继续显示。编排器在等这一段播完才接下一段，所以隔一会儿照样通知「播完」，
   * 否则前一段若已播到末帧，动作链会永远停在那里。期间又有新请求就不再通知。
   */
  private abandon(generation: number, request: PetVideoRequest): void {
    if (generation !== this.generation) {
      return;
    }
    this.fail(++this.generation, request);
  }

  /** 失败后退避交还「播完」（循环片段同样交还，否则单候选的循环状态片段坏了就再也不动）。 */
  private fail(generation: number, request: PetVideoRequest): void {
    if (generation !== this.generation || this.disposed) {
      return;
    }
    const delay = Math.min(FAILURE_BACKOFF_MS * 2 ** this.failures, FAILURE_BACKOFF_MAX_MS);
    this.failures += 1;
    const failed = ++this.generation;
    window.setTimeout(() => {
      if (!this.disposed && this.generation === failed) {
        request.onEnded?.();
      }
    }, delay);
  }
}
