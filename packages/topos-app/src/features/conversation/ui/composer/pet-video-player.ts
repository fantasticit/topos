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
/** 加载失败后隔多久把「播完」交还编排器，避免坏片段被立刻反复请求。 */
const FAILURE_BACKOFF_MS = 1_000;

/** WKWebView 能播 HEVC-alpha 就用 mov，其余（Chromium / WebView2）用 VP9-alpha webm。 */
export function petVideoSourceOf(clip: PetVideoClip, canPlayHevc: boolean): string {
  return canPlayHevc && clip.mov !== undefined ? clip.mov : clip.webm;
}

export function canPlayHevcAlpha(probe: HTMLVideoElement): boolean {
  return probe.canPlayType('video/mp4; codecs="hvc1"') !== '';
}

/**
 * 视频双缓冲播放器（参考 dsh-pet `switchTo`）：
 * - 新片段在后台元素上加载，`loadeddata` 后才换到前台，前台用 CSS 180ms 透明度过渡；
 * - 被换下的元素立即暂停并摘掉播完回调，旧片段不会在稍后触发任何逻辑；
 * - 加载失败或 10 秒未就绪就释放这次切换，当前片段继续播；
 * - 减少动态效果：停在首帧，不播放、不通知播完（由编排器计时收尾）。
 */
export class PetVideoPlayer {
  private front = 0;
  private generation = 0;
  private current: string | null = null;
  private disposed = false;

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
      video.removeAttribute('src');
    }
  }

  private swap(target: HTMLVideoElement, request: PetVideoRequest): void {
    const old = this.layers[this.front] as HTMLVideoElement;
    target.onloadeddata = null;
    target.onerror = null;
    const cut = request.crossfade === false;
    old.dataset.petCut = cut ? 'true' : 'false';
    target.dataset.petCut = cut ? 'true' : 'false';
    old.onended = null;
    old.pause();
    delete old.dataset.petFront;
    target.dataset.petFront = 'true';
    this.front = 1 - this.front;
    this.current = request.clip;
    if (this.options.reducedMotion) {
      target.currentTime = 0;
      target.pause();
      return;
    }
    target.onended = request.loop ? null : () => request.onEnded?.();
    void target.play().catch(() => undefined);
    request.onReady?.(target);
  }

  /**
   * 这次切换作废：当前片段继续显示。编排器在等这一段播完才接下一段，所以隔一会儿照样通知「播完」，
   * 否则前一段若已播到末帧，动作链会永远停在那里。期间又有新请求就不再通知。
   */
  private abandon(generation: number, request: PetVideoRequest): void {
    if (generation !== this.generation) {
      return;
    }
    const abandoned = ++this.generation;
    window.setTimeout(() => {
      if (!this.disposed && this.generation === abandoned) {
        request.onEnded?.();
      }
    }, FAILURE_BACKOFF_MS);
  }
}
