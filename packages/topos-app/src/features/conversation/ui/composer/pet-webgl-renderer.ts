import { createPetWebglProgram } from '@/features/conversation/ui/composer/pet-webgl-shaders.js';
import {
  petAnimationSample,
  petTextureFitsLimit,
  petTextureRegion,
} from '@/features/conversation/ui/composer/pet-webgl-sampling.js';
import type { DesktopPetMotionAction } from '@/shared/lib/desktop-pet-motion.js';

export {
  petAnimationSample,
  petTextureFitsLimit,
  petTextureRegion,
} from '@/features/conversation/ui/composer/pet-webgl-sampling.js';

export function petTimelineFrame(frame: number, sequence?: readonly number[]): number {
  return sequence?.[frame] ?? frame;
}

export interface PetTextureSource {
  readonly url: string;
  readonly columns: number;
  readonly rows: number;
  readonly row: number;
  readonly frameCount: number;
  readonly frameDuration: number;
  readonly frameSequence?: readonly number[] | undefined;
  /** 帧按行优先铺入二维纹理，帧号超过列数时继续读取下一行。 */
  readonly linearFrames?: boolean | undefined;
}

export interface PetWebglSources {
  readonly primary: PetTextureSource;
  readonly fallback?: PetTextureSource;
}

export function petWebglSource(input: {
  readonly spritesheet: string;
  readonly fallbackSpritesheet?: string | undefined;
  readonly columns: number;
  readonly rows: number;
  readonly row: number;
  readonly frameCount: number;
  readonly frameDuration: number;
  readonly frameSequence?: readonly number[] | undefined;
  readonly loop?: boolean;
  readonly action?: DesktopPetMotionAction | undefined;
}): PetWebglSources {
  const atlas = {
    url: input.spritesheet,
    columns: input.columns,
    rows: input.rows,
    row: input.row,
    frameCount: input.frameCount,
    frameDuration: input.frameDuration,
    ...(input.frameSequence === undefined ? {} : { frameSequence: input.frameSequence }),
  };
  if (input.action === undefined) {
    if (
      input.fallbackSpritesheet === undefined ||
      input.fallbackSpritesheet === input.spritesheet
    ) {
      return { primary: atlas };
    }
    return {
      primary: atlas,
      fallback: { ...atlas, url: input.fallbackSpritesheet },
    };
  }
  const action = input.action;
  const textureColumns = action.textureColumns ?? action.textureFrameCount;
  const textureRows = Math.ceil(action.textureFrameCount / textureColumns);
  const fallbackFrameRatio = action.textureFrameCount / action.keyFrameCount;
  return {
    primary: {
      url: action.strip,
      columns: textureColumns,
      rows: textureRows,
      row: 0,
      frameCount: input.frameCount,
      frameDuration: input.frameDuration,
      ...(textureRows > 1 ? { linearFrames: true } : {}),
    },
    fallback: {
      ...atlas,
      frameCount: input.frameDuration <= 0 ? 1 : action.keyFrameCount,
      frameDuration:
        input.frameDuration <= 0 ? 0 : Math.round(input.frameDuration * fallbackFrameRatio),
    },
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
  private uniformScale: WebGLUniformLocation | null = null;
  private textureSize = { width: 1, height: 1 };
  private source: PetTextureSource | null = null;
  private sources: PetWebglSources | null = null;
  private options: RendererOptions | null = null;
  private animationFrame: number | null = null;
  private startedAt = 0;
  private lastFrame = -1;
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
      if (sources.fallback === undefined) {
        return;
      }
      void this.load(sources.fallback, version).catch((fallbackError: unknown) => {
        if (version === this.loadVersion) {
          options.onUnavailable(fallbackError);
        }
      });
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
      this.uniformScale = gl.getUniformLocation(this.program, 'u_scale');
      if (this.uniformOffset === null || this.uniformScale === null) {
        throw new Error('WebGL uniform lookup failed');
      }
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(uv);
      gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, stride, 2 * Float32Array.BYTES_PER_ELEMENT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      return true;
    } catch {
      this.gl = null;
      this.program = null;
      this.uniformOffset = null;
      this.uniformScale = null;
      return false;
    }
  }

  private async load(source: PetTextureSource, version: number): Promise<void> {
    const image = await loadImage(source.url);
    if (version !== this.loadVersion || this.gl === null) {
      return;
    }
    const maxTextureSize = Number(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE));
    if (
      !petTextureFitsLimit(
        { width: image.naturalWidth, height: image.naturalHeight },
        maxTextureSize,
      )
    ) {
      throw new Error(
        `Pet texture ${String(image.naturalWidth)}×${String(image.naturalHeight)} exceeds WebGL MAX_TEXTURE_SIZE ${String(maxTextureSize)}`,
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
      this.gl.pixelStorei(this.gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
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
        throw new Error(`WebGL pet texture upload failed with error ${String(uploadError)}`);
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
    this.startedAt = this.options?.startedAt ?? performance.now();
    const initial = this.sample(
      this.options?.reducedMotion ? 0 : performance.now() - this.startedAt,
    );
    this.draw(initial.frame);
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
    this.draw(sample.frame);
    if (sample.complete) {
      if (!this.completed) {
        this.completed = true;
        this.options.onComplete();
      }
      return;
    }
    this.animationFrame = requestAnimationFrame(this.tick);
  };

  private sample(elapsed: number): { readonly frame: number; readonly complete: boolean } {
    if (this.source === null || this.options === null) {
      return { frame: 0, complete: false };
    }
    return petAnimationSample(
      elapsed,
      this.source.frameDuration,
      this.source.frameCount,
      this.options.loop,
    );
  }

  private draw(frame: number): void {
    if (
      frame === this.lastFrame ||
      this.gl === null ||
      this.program === null ||
      this.source === null ||
      this.uniformOffset === null ||
      this.uniformScale === null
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
    const sampledFrame = petTimelineFrame(frame, this.source.frameSequence);
    const region = petTextureRegion({ ...this.source, frame: sampledFrame });
    const insetX = 0.5 / this.textureSize.width;
    const insetY = 0.5 / this.textureSize.height;
    this.gl.viewport(0, 0, width, height);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    this.gl.uniform2f(this.uniformOffset, region.offsetX + insetX, region.offsetY + insetY);
    this.gl.uniform2f(this.uniformScale, region.scaleX - insetX * 2, region.scaleY - insetY * 2);
    this.gl.blendFunc(this.gl.ONE, this.gl.ONE_MINUS_SRC_ALPHA);
    this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
    this.lastFrame = frame;
  }

  private redraw(): void {
    if (this.source === null || this.lastFrame < 0) {
      return;
    }
    const frame = this.lastFrame;
    this.lastFrame = -1;
    this.draw(frame);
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
    this.uniformScale = null;
    this.options?.onUnavailable();
  };

  private readonly handleContextRestored = () => {
    this.gl = null;
    this.program = null;
    this.buffer = null;
    this.uniformOffset = null;
    this.uniformScale = null;
    if (this.sources !== null && this.options !== null) {
      this.start(this.sources, this.options);
    }
  };
}
