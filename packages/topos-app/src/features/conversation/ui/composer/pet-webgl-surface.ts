import type {
  PetClipSource,
  PetSurface,
  PetSurfaceLayer,
} from '@/features/conversation/ui/composer/pet-clip-player.js';
import { petTextureRegion } from '@/features/conversation/ui/composer/pet-webgl-sampling.js';
import { createPetWebglProgram } from '@/features/conversation/ui/composer/pet-webgl-shaders.js';

interface CachedTexture {
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

/**
 * 同时驻留的纹理上限。高清条带单张解码后可达数十 MB，全量常驻会吃掉显存；
 * 待机、当前、下一段三张足够让切换不等解码。
 */
const TEXTURE_CACHE_LIMIT = 4;

/**
 * 解码条带，并按显示尺寸降采样：高清条带单格 576×624，而画布单格通常只有两三百物理像素，
 * 原尺寸上传会让一张纹理占到数十 MB 显存。用 2D 画布缩放而不是 `createImageBitmap`
 * 的 resize 选项——后者在 Chromium 里实测上传后整张透明。
 */
async function decodeStrip(
  url: string,
  source: PetClipSource,
  cellHeight: number,
  maxTextureSize: number,
) {
  const image = new Image();
  image.decoding = 'async';
  image.src = url;
  await image.decode();
  const naturalCell = image.naturalHeight / source.rows;
  // 同时受显卡纹理上限约束：高清图集 4608×6864 超过常见的 4096 上限，原样上传必然失败。
  const ratio = Math.min(
    1,
    cellHeight / naturalCell,
    maxTextureSize / image.naturalWidth,
    maxTextureSize / image.naturalHeight,
  );
  if (ratio > 0.9) {
    return image;
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
  const context = canvas.getContext('2d');
  if (context === null) {
    return image;
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * 画布尚未布局（尺寸为 0，例如输入区过窄时桌宠被隐藏）时的保底单格高度（CSS px）。
 * 不能退回原尺寸：那会把整张高清图集按原尺寸解码上传，显存占到上百 MB。
 */
const FALLBACK_CELL_CSS = 320;

/** 以 WebGL 画片段帧；纹理按显示尺寸降采样后上传。 */
export class PetWebglSurface implements PetSurface {
  private readonly gl: WebGLRenderingContext;
  private readonly program: WebGLProgram;
  private readonly buffer: WebGLBuffer;
  private readonly uniforms: {
    readonly offset: WebGLUniformLocation;
    readonly scale: WebGLUniformLocation;
    readonly alpha: WebGLUniformLocation;
  };
  private readonly textures = new Map<string, CachedTexture>();
  private readonly loading = new Map<string, Promise<void>>();
  private lastDraw = '';
  private lost = false;
  /** 销毁后在途的解码结果不再上传，否则那张纹理没人删。 */
  private disposed = false;

  /** 取不到 WebGL 时抛错，调用方改用 DOM 降级。 */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onLost: () => void,
  ) {
    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
    });
    if (gl === null) {
      throw new Error('WebGL context unavailable');
    }
    this.gl = gl;
    this.program = createPetWebglProgram(gl);
    gl.useProgram(this.program);
    const buffer = gl.createBuffer();
    const offset = gl.getUniformLocation(this.program, 'u_offset');
    const scale = gl.getUniformLocation(this.program, 'u_scale');
    const alpha = gl.getUniformLocation(this.program, 'u_alpha');
    if (buffer === null || offset === null || scale === null || alpha === null) {
      throw new Error('WebGL setup failed');
    }
    this.buffer = buffer;
    this.uniforms = { offset, scale, alpha };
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
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    canvas.addEventListener('webglcontextlost', this.handleLost);
  }

  has(url: string): boolean {
    const cached = this.textures.get(url);
    if (cached !== undefined) {
      this.textures.delete(url);
      this.textures.set(url, cached);
    }
    return cached !== undefined;
  }

  load(url: string, source: PetClipSource): Promise<void> {
    const existing = this.loading.get(url);
    if (existing !== undefined) {
      return existing;
    }
    const css = this.canvas.clientHeight > 0 ? this.canvas.clientHeight : FALLBACK_CELL_CSS;
    const cellHeight = css * (window.devicePixelRatio || 1);
    const maximum = Number(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE));
    const task = decodeStrip(url, source, cellHeight, maximum)
      .then((image) => this.upload(url, image))
      .finally(() => this.loading.delete(url));
    this.loading.set(url, task);
    return task;
  }

  draw(layers: readonly PetSurfaceLayer[]): void {
    if (this.lost) {
      return;
    }
    this.resize();
    const key = `${String(this.canvas.width)}|${layers
      .map((layer) => `${layer.url}#${String(layer.frame)}@${layer.alpha.toFixed(3)}`)
      .join('|')}`;
    if (key === this.lastDraw) {
      return;
    }
    this.lastDraw = key;
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (const layer of layers) {
      const cached = this.textures.get(layer.url);
      if (cached === undefined || layer.alpha <= 0) {
        continue;
      }
      // 正在画的纹理挪到最近使用端，淘汰只会落在不在屏上的那几张。
      this.textures.delete(layer.url);
      this.textures.set(layer.url, cached);
      const region = petTextureRegion({ ...layer, row: 0, linearFrames: true });
      const insetX = 0.5 / cached.width;
      const insetY = 0.5 / cached.height;
      gl.bindTexture(gl.TEXTURE_2D, cached.texture);
      gl.uniform2f(this.uniforms.offset, region.offsetX + insetX, region.offsetY + insetY);
      gl.uniform2f(this.uniforms.scale, region.scaleX - insetX * 2, region.scaleY - insetY * 2);
      gl.uniform1f(this.uniforms.alpha, layer.alpha);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      // 画出第一帧真实像素后才显示画布，纹理解码期间不露出空白画布。
      this.canvas.dataset.petReady = 'true';
    }
  }

  dispose(): void {
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.handleLost);
    if (!this.lost) {
      this.textures.forEach((cached) => this.gl.deleteTexture(cached.texture));
      this.gl.deleteBuffer(this.buffer);
      this.gl.deleteProgram(this.program);
    }
    this.textures.clear();
  }

  private upload(url: string, image: TexImageSource & { width: number; height: number }): void {
    if (this.lost || this.disposed) {
      throw new Error('WebGL surface no longer available');
    }
    const gl = this.gl;
    const maximum = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
    if (image.width > maximum || image.height > maximum) {
      throw new Error(`Pet texture exceeds MAX_TEXTURE_SIZE ${String(maximum)}`);
    }
    const texture = gl.createTexture();
    if (texture === null) {
      throw new Error('WebGL texture creation failed');
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    this.textures.set(url, { texture, width: image.width, height: image.height });
    this.evict();
  }

  private evict(): void {
    while (this.textures.size > TEXTURE_CACHE_LIMIT) {
      const oldest = this.textures.keys().next().value;
      if (oldest === undefined) {
        return;
      }
      const cached = this.textures.get(oldest);
      this.textures.delete(oldest);
      if (cached !== undefined) {
        this.gl.deleteTexture(cached.texture);
      }
    }
  }

  private resize(): void {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.lastDraw = '';
    }
  }

  private readonly handleLost = (event: Event) => {
    event.preventDefault();
    this.lost = true;
    this.textures.clear();
    this.onLost();
  };
}
