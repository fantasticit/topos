export interface PetTextureSource {
  readonly url: string;
  readonly columns: number;
  readonly rows: number;
  readonly row: number;
  readonly frameCount: number;
  readonly frameDuration: number;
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

const VERTEX_SHADER = `
attribute vec2 a_position;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_uv = a_uv;
}`;

const FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_texture;
uniform vec2 u_offset;
uniform vec2 u_scale;
varying vec2 v_uv;
void main() {
  gl_FragColor = texture2D(u_texture, u_offset + v_uv * u_scale);
}`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (shader === null) {
    throw new Error('WebGL shader creation failed');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    throw new Error('WebGL shader compilation failed');
  }
  return shader;
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram {
  const program = gl.createProgram();
  if (program === null) {
    throw new Error('WebGL program creation failed');
  }
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error('WebGL link failed');
  }
  return program;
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
      this.program = createProgram(gl);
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
    this.startedAt = this.options?.startedAt ?? performance.now();
    const initial = this.options?.reducedMotion
      ? { frame: 0, complete: false }
      : petAnimationSample(
          performance.now() - this.startedAt,
          source.frameDuration,
          source.frameCount,
          this.options?.loop ?? false,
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
    const sample = petAnimationSample(
      now - this.startedAt,
      this.source.frameDuration,
      this.source.frameCount,
      this.options.loop,
    );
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

  private draw(frame: number): void {
    if (
      frame === this.lastFrame ||
      this.gl === null ||
      this.program === null ||
      this.source === null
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
    const insetX = 0.5 / this.textureSize.width;
    const insetY = 0.5 / this.textureSize.height;
    this.gl.viewport(0, 0, width, height);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    this.gl.uniform2f(
      this.gl.getUniformLocation(this.program, 'u_offset'),
      region.offsetX + insetX,
      region.offsetY + insetY,
    );
    this.gl.uniform2f(
      this.gl.getUniformLocation(this.program, 'u_scale'),
      region.scaleX - insetX * 2,
      region.scaleY - insetY * 2,
    );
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
    this.options?.onUnavailable();
  };

  private readonly handleContextRestored = () => {
    this.gl = null;
    this.program = null;
    this.buffer = null;
    if (this.sources !== null && this.options !== null) {
      this.start(this.sources, this.options);
    }
  };
}
