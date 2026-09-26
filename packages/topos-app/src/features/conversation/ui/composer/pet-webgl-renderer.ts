import { createPetWebglProgram } from '@/features/conversation/ui/composer/pet-webgl-shaders.js';

export interface PetTextureSource {
  readonly url: string;
  readonly columns: number;
  readonly rows: number;
  readonly row: number;
  readonly frameCount: number;
  readonly frameDuration: number;
  /** 在同一条带内由 GPU 连续合成当前帧与下一帧。 */
  readonly interpolate?: true;
  /** 这些帧到下一帧的边被重影门槛拒绝，必须保持硬切。 */
  readonly blockedBlendFrames?: readonly number[];
  readonly linearFrames?: boolean | undefined;
}

export interface PetWebglSources {
  readonly primary: PetTextureSource;
  readonly fallback?: PetTextureSource;
}

export function petAnimationSample(
  elapsed: number,
  frameDuration: number,
  frameCount: number,
  loop: boolean,
): { readonly frame: number; readonly complete: boolean } {
  if (frameDuration <= 0 || frameCount <= 1) {
    return { frame: 0, complete: false };
  }
  const elapsedFrame = Math.floor(Math.max(0, elapsed) / frameDuration);
  if (loop) {
    return { frame: elapsedFrame % frameCount, complete: false };
  }
  return { frame: Math.min(elapsedFrame, frameCount - 1), complete: elapsedFrame >= frameCount };
}

export interface PetAnimationBlendSample {
  readonly frame: number;
  readonly nextFrame: number;
  readonly progress: number;
  readonly complete: boolean;
}

/** 按绝对时间取得相邻两帧与补间进度；循环末帧会自然衔接首帧。 */
export function petAnimationBlendSample(
  elapsed: number,
  frameDuration: number,
  frameCount: number,
  loop: boolean,
  blockedBlendFrames: readonly number[] = [],
): PetAnimationBlendSample {
  const sample = petAnimationSample(elapsed, frameDuration, frameCount, loop);
  if (frameDuration <= 0 || frameCount <= 1 || sample.complete) {
    return { ...sample, nextFrame: sample.frame, progress: 0 };
  }
  if (blockedBlendFrames.includes(sample.frame)) {
    return { ...sample, nextFrame: sample.frame, progress: 0 };
  }
  const progress = (Math.max(0, elapsed) % frameDuration) / frameDuration;
  if (loop) {
    return {
      ...sample,
      nextFrame: (sample.frame + 1) % frameCount,
      progress,
    };
  }
  return {
    ...sample,
    nextFrame: Math.min(sample.frame + 1, frameCount - 1),
    progress: sample.frame === frameCount - 1 ? 0 : progress,
  };
}

export function petTextureRegion(source: {
  readonly columns: number;
  readonly rows: number;
  readonly row: number;
  readonly frame: number;
  readonly linearFrames?: boolean | undefined;
}) {
  const column = source.linearFrames === true ? source.frame % source.columns : source.frame;
  const row =
    source.linearFrames === true
      ? source.row + Math.floor(source.frame / source.columns)
      : source.row;
  return {
    offsetX: column / source.columns,
    offsetY: row / source.rows,
    scaleX: 1 / source.columns,
    scaleY: 1 / source.rows,
  };
}

export function petTextureFitsLimit(
  size: { readonly width: number; readonly height: number },
  maxTextureSize: number,
): boolean {
  return size.width <= maxTextureSize && size.height <= maxTextureSize;
}

export function petWebglSource(input: {
  readonly spritesheet: string;
  readonly columns: number;
  readonly rows: number;
  readonly row: number;
  readonly frameCount: number;
  readonly frameDuration: number;
  readonly loop?: boolean;
  readonly smoothRow?: string | undefined;
  readonly smoothKeyFrameCount?: number;
  readonly smoothTextureColumns?: number | undefined;
  readonly smoothFactor: number;
  readonly smoothFrameInterpolation?: boolean;
  readonly smoothBlockedBlendFrames?: readonly number[] | undefined;
}): PetWebglSources {
  const atlas = {
    url: input.spritesheet,
    columns: input.columns,
    rows: input.rows,
    row: input.row,
    frameCount: input.frameCount,
    frameDuration: input.frameDuration,
  };
  if (input.smoothRow === undefined) {
    return { primary: atlas };
  }
  let smoothPlaybackFrameCount = input.frameCount * input.smoothFactor;
  if (input.frameDuration <= 0) {
    smoothPlaybackFrameCount = input.frameCount;
  } else if (input.loop === false) {
    smoothPlaybackFrameCount = (input.frameCount - 1) * input.smoothFactor + 1;
  }
  const smoothTextureFrameCount =
    (input.smoothKeyFrameCount ?? input.frameCount) * input.smoothFactor;
  const smoothColumns = Math.min(
    input.smoothTextureColumns ?? smoothTextureFrameCount,
    smoothTextureFrameCount,
  );
  const smoothRows = Math.ceil(smoothTextureFrameCount / smoothColumns);
  return {
    primary: {
      url: input.smoothRow,
      columns: smoothColumns,
      rows: smoothRows,
      row: 0,
      frameCount: smoothPlaybackFrameCount,
      frameDuration: Math.round(input.frameDuration / input.smoothFactor),
      ...(input.smoothFrameInterpolation === true ? { interpolate: true as const } : {}),
      ...(input.smoothBlockedBlendFrames === undefined ||
      input.smoothBlockedBlendFrames.length === 0
        ? {}
        : { blockedBlendFrames: input.smoothBlockedBlendFrames }),
      ...(smoothRows > 1 ? { linearFrames: true } : {}),
    },
    fallback: atlas,
  };
}

interface RendererOptions {
  readonly loop: boolean;
  readonly reducedMotion: boolean;
  readonly startedAt: number;
  readonly onReady: (source: PetTextureSource) => void;
  readonly onUnavailable: (reason?: unknown) => void;
  readonly onComplete: () => void;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  if (typeof image.decode === 'function') {
    image.src = url;
    return image.decode().then(() => image);
  }
  return new Promise((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Cannot load pet texture: ${url}`));
    image.src = url;
  });
}

export class PetWebglRenderer {
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private buffer: WebGLBuffer | null = null;
  private texture: WebGLTexture | null = null;
  private uniformOffset: WebGLUniformLocation | null = null;
  private uniformNextOffset: WebGLUniformLocation | null = null;
  private uniformScale: WebGLUniformLocation | null = null;
  private uniformMix: WebGLUniformLocation | null = null;
  private textureSize = { width: 1, height: 1 };
  private source: PetTextureSource | null = null;
  private sources: PetWebglSources | null = null;
  private options: RendererOptions | null = null;
  private animationFrame: number | null = null;
  private startedAt = 0;
  private lastFrame = -1;
  private lastNextFrame = -1;
  private lastProgress = -1;
  private loadVersion = 0;
  private completed = false;
  private readonly resizeObserver: ResizeObserver | null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    canvas.addEventListener('webglcontextlost', this.handleContextLost);
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
    this.resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.redraw());
    this.resizeObserver?.observe(canvas);
  }

  start(sources: PetWebglSources, options: RendererOptions): void {
    this.sources = sources;
    this.options = options;
    this.completed = false;
    this.lastFrame = -1;
    this.lastNextFrame = -1;
    this.lastProgress = -1;
    this.cancelFrame();
    const version = ++this.loadVersion;
    if (!this.ensureContext()) {
      options.onUnavailable(new Error('WebGL context unavailable'));
      return;
    }
    if (this.texture !== null && this.source?.url === sources.primary.url) {
      this.play(sources.primary);
      return;
    }
    void this.load(sources.primary, version).catch((primaryError: unknown) => {
      if (version !== this.loadVersion) {
        return;
      }
      options.onUnavailable(primaryError);
    });
  }

  dispose(): void {
    this.loadVersion += 1;
    this.cancelFrame();
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.resizeObserver?.disconnect();
    if (this.gl !== null && this.texture !== null) {
      this.gl.deleteTexture(this.texture);
    }
    if (this.gl !== null && this.program !== null) {
      this.gl.deleteProgram(this.program);
    }
    if (this.gl !== null && this.buffer !== null) {
      this.gl.deleteBuffer(this.buffer);
    }
  }

  private ensureContext(): boolean {
    if (this.gl !== null && this.program !== null) {
      return true;
    }
    const gl = this.canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
    });
    if (gl === null) {
      return false;
    }
    try {
      this.gl = gl;
      this.program = createPetWebglProgram(gl);
      gl.useProgram(this.program);
      const buffer = gl.createBuffer();
      if (buffer === null) {
        throw new Error('WebGL buffer creation failed');
      }
      this.buffer = buffer;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, 1, 1, 1, 0]),
        gl.STATIC_DRAW,
      );
      const stride = 4 * Float32Array.BYTES_PER_ELEMENT;
      const position = gl.getAttribLocation(this.program, 'a_position');
      const uv = gl.getAttribLocation(this.program, 'a_uv');
      this.uniformOffset = gl.getUniformLocation(this.program, 'u_offset');
      this.uniformNextOffset = gl.getUniformLocation(this.program, 'u_next_offset');
      this.uniformScale = gl.getUniformLocation(this.program, 'u_scale');
      this.uniformMix = gl.getUniformLocation(this.program, 'u_mix');
      if (
        this.uniformOffset === null ||
        this.uniformNextOffset === null ||
        this.uniformScale === null ||
        this.uniformMix === null
      ) {
        throw new Error('WebGL uniform lookup failed');
      }
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(uv);
      gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, stride, 2 * Float32Array.BYTES_PER_ELEMENT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      return true;
    } catch {
      this.gl = null;
      this.program = null;
      this.uniformOffset = null;
      this.uniformNextOffset = null;
      this.uniformScale = null;
      this.uniformMix = null;
      return false;
    }
  }

  private async load(source: PetTextureSource, version: number): Promise<void> {
    const image = await loadImage(source.url);
    if (version !== this.loadVersion || this.gl === null) {
      return;
    }
    const maxTextureSize = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
    if (
      !petTextureFitsLimit(
        { width: image.naturalWidth, height: image.naturalHeight },
        maxTextureSize,
      )
    ) {
      throw new Error(
        `WebGL texture ${String(image.naturalWidth)}×${String(image.naturalHeight)} exceeds ${String(maxTextureSize)}`,
      );
    }
    const texture = this.gl.createTexture();
    if (texture === null) {
      throw new Error('WebGL texture creation failed');
    }
    try {
      this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.CLAMP_TO_EDGE);
      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.CLAMP_TO_EDGE);
      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.LINEAR);
      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, this.gl.LINEAR);
      this.gl.texImage2D(
        this.gl.TEXTURE_2D,
        0,
        this.gl.RGBA,
        this.gl.RGBA,
        this.gl.UNSIGNED_BYTE,
        image,
      );
      const uploadError = this.gl.getError();
      if (uploadError !== this.gl.NO_ERROR) {
        throw new Error(`WebGL texture upload failed (${String(uploadError)})`);
      }
    } catch (error) {
      this.gl.deleteTexture(texture);
      throw error;
    }
    if (this.texture !== null) {
      this.gl.deleteTexture(this.texture);
    }
    this.texture = texture;
    this.textureSize = { width: image.naturalWidth, height: image.naturalHeight };
    this.play(source);
  }

  private play(source: PetTextureSource): void {
    this.source = source;
    this.lastFrame = -1;
    this.lastNextFrame = -1;
    this.lastProgress = -1;
    this.startedAt = this.options?.startedAt ?? performance.now();
    const initial = this.sample(
      this.options?.reducedMotion ? 0 : performance.now() - this.startedAt,
    );
    this.draw(initial.frame, initial.nextFrame, initial.progress);
    this.options?.onReady(source);
    if (initial.complete) {
      this.completed = true;
      this.options?.onComplete();
      return;
    }
    if (!this.options?.reducedMotion && source.frameDuration > 0) {
      this.animationFrame = requestAnimationFrame(this.tick);
    }
  }

  private readonly tick = (now: number) => {
    if (this.source === null || this.options === null) {
      return;
    }
    const sample = this.sample(now - this.startedAt);
    this.draw(sample.frame, sample.nextFrame, sample.progress);
    if (sample.complete) {
      if (!this.completed) {
        this.completed = true;
        this.options.onComplete();
      }
      return;
    }
    this.animationFrame = requestAnimationFrame(this.tick);
  };

  private sample(elapsed: number): PetAnimationBlendSample {
    if (this.source === null || this.options === null) {
      return { frame: 0, nextFrame: 0, progress: 0, complete: false };
    }
    if (this.source.interpolate === true) {
      return petAnimationBlendSample(
        elapsed,
        this.source.frameDuration,
        this.source.frameCount,
        this.options.loop,
        this.source.blockedBlendFrames,
      );
    }
    const sample = petAnimationSample(
      elapsed,
      this.source.frameDuration,
      this.source.frameCount,
      this.options.loop,
    );
    return { ...sample, nextFrame: sample.frame, progress: 0 };
  }

  private draw(frame: number, nextFrame: number, progress: number): void {
    if (
      (frame === this.lastFrame &&
        nextFrame === this.lastNextFrame &&
        progress === this.lastProgress) ||
      this.gl === null ||
      this.program === null ||
      this.source === null ||
      this.uniformOffset === null ||
      this.uniformNextOffset === null ||
      this.uniformScale === null ||
      this.uniformMix === null
    ) {
      return;
    }
    const pixelRatio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(this.canvas.clientWidth * pixelRatio));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * pixelRatio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const region = petTextureRegion({ ...this.source, frame });
    const nextRegion = petTextureRegion({ ...this.source, frame: nextFrame });
    const insetX = 0.5 / this.textureSize.width;
    const insetY = 0.5 / this.textureSize.height;
    this.gl.viewport(0, 0, width, height);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    this.gl.uniform2f(this.uniformOffset, region.offsetX + insetX, region.offsetY + insetY);
    this.gl.uniform2f(
      this.uniformNextOffset,
      nextRegion.offsetX + insetX,
      nextRegion.offsetY + insetY,
    );
    this.gl.uniform2f(this.uniformScale, region.scaleX - insetX * 2, region.scaleY - insetY * 2);
    this.gl.uniform1f(this.uniformMix, progress);
    if (this.source.interpolate === true) {
      this.gl.blendFuncSeparate(
        this.gl.SRC_ALPHA,
        this.gl.ONE_MINUS_SRC_ALPHA,
        this.gl.ONE,
        this.gl.ONE_MINUS_SRC_ALPHA,
      );
    } else {
      this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
    }
    this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
    this.lastFrame = frame;
    this.lastNextFrame = nextFrame;
    this.lastProgress = progress;
  }

  private redraw(): void {
    if (this.source === null || this.lastFrame < 0) {
      return;
    }
    const frame = this.lastFrame;
    const nextFrame = this.lastNextFrame;
    const progress = this.lastProgress;
    this.lastFrame = -1;
    this.lastNextFrame = -1;
    this.lastProgress = -1;
    this.draw(frame, nextFrame, progress);
  }

  private cancelFrame(): void {
    if (this.animationFrame !== null) {
      cancelAnimationFrame(this.animationFrame);
    }
    this.animationFrame = null;
  }

  private readonly handleContextLost = (event: Event) => {
    event.preventDefault();
    this.cancelFrame();
    this.gl = null;
    this.program = null;
    this.buffer = null;
    this.texture = null;
    this.uniformOffset = null;
    this.uniformNextOffset = null;
    this.uniformScale = null;
    this.uniformMix = null;
    this.options?.onUnavailable();
  };

  private readonly handleContextRestored = () => {
    this.gl = null;
    this.program = null;
    this.buffer = null;
    this.uniformOffset = null;
    this.uniformNextOffset = null;
    this.uniformScale = null;
    this.uniformMix = null;
    if (this.sources !== null && this.options !== null) {
      this.start(this.sources, this.options);
    }
  };
}
