import { createInstance, createReveal, destroyInstance, PRESETS } from 'img-fx';

/** 使用已解码的同一张图片，避免库的URL调度器重新请求或循环隐藏内容。 */
export function revealImage(image: HTMLImageElement, done: () => void): () => void {
  const doc = image.ownerDocument;
  const parent = image.parentElement;
  if (parent === null) {
    throw new Error('图片未连接到文档');
  }
  // 跨域图片仍可显示，但不能读取像素；在建立特效前判断，避免渲染循环异步抛错。
  const probe = doc.createElement('canvas');
  probe.width = 1;
  probe.height = 1;
  const context = probe.getContext('2d');
  context?.drawImage(image, 0, 0, 1, 1);
  context?.getImageData(0, 0, 1, 1);
  const savedPosition = parent.style.position;
  const positioned = getComputedStyle(parent).position === 'static';
  const shader = doc.createElement('canvas');
  const overlay = doc.createElement('canvas');
  const box = contentBox(image);
  const dark = doc.documentElement.dataset.theme === 'dark';
  const preset = PRESETS['pixels-organic'].modes[dark ? 'dark' : 'light'];
  const instance = createInstance({
    canvas: shader,
    cssWidth: box.width,
    cssHeight: box.height,
    preset: {
      ...preset,
      revealConfig: { ...preset.revealConfig, duration: 0.45, pixDuration: 0.45 },
    },
  });
  let intersection: IntersectionObserver | undefined;
  let resize: ResizeObserver | undefined;
  const stop = () => {
    intersection?.disconnect();
    resize?.disconnect();
    doc.removeEventListener('scroll', done, true);
    doc.defaultView?.removeEventListener('resize', done);
    destroyInstance(instance);
    shader.remove();
    overlay.remove();
    if (positioned) {
      parent.style.position = savedPosition;
    }
  };
  try {
    if (positioned) {
      parent.style.position = 'relative';
    }
    const origin = parent.getBoundingClientRect();
    for (const canvas of [shader, overlay]) {
      canvas.setAttribute('aria-hidden', 'true');
      canvas.dataset.imageReveal = '';
      Object.assign(canvas.style, {
        position: 'absolute',
        left: `${box.left - origin.left - parent.clientLeft + parent.scrollLeft}px`,
        top: `${box.top - origin.top - parent.clientTop + parent.scrollTop}px`,
        width: `${box.width}px`,
        height: `${box.height}px`,
        pointerEvents: 'none',
        borderRadius: getComputedStyle(image).borderRadius,
      });
    }
    // 特效只覆盖图片；后续文件名和版本标记保持在装饰层上方。
    image.after(shader, overlay);
    const reveal = createReveal({
      canvas: overlay,
      shaderCanvas: shader,
      cssWidth: box.width,
      cssHeight: box.height,
    });
    instance.reveal = reveal;
    intersection = new IntersectionObserver((entries) => {
      if (entries.some((entry) => !entry.isIntersecting)) {
        done();
      }
    });
    intersection.observe(image);
    resize = new ResizeObserver(() => {
      const current = contentBox(image);
      if (current.width !== box.width || current.height !== box.height) {
        done();
      }
    });
    resize.observe(image);
    doc.addEventListener('scroll', done, true);
    doc.defaultView?.addEventListener('resize', done);
    // 入场期间布局或滚动变化时结束装饰，避免像素层与原图发生错位。
    reveal.startReveal({
      image,
      cssWidth: box.width,
      cssHeight: box.height,
      onRevealComplete: done,
    });
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}

function contentBox(image: HTMLImageElement) {
  const box = image.getBoundingClientRect();
  if (getComputedStyle(image).objectFit !== 'contain') {
    return box;
  }
  const scale = Math.min(box.width / image.naturalWidth, box.height / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  return {
    width,
    height,
    left: box.left + (box.width - width) / 2,
    top: box.top + (box.height - height) / 2,
  };
}
