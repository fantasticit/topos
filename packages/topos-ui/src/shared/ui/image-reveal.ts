/** 图片始终留在文档流；像素层只负责一次入场，不改变尺寸、焦点或加载错误路径。 */
export function prepareImageReveal(image: HTMLImageElement, revealOnMount?: boolean): () => void {
  const doc = image.ownerDocument;
  const media = doc.defaultView?.matchMedia('(prefers-reduced-motion: reduce)');
  const root = doc.documentElement;
  const reduced = () => media?.matches === true || root.dataset.motion === 'reduce';
  // 已缓存的图片直接显示；行内徽章保留原有排版与即时可读性。
  if (revealOnMount === false || (image.complete && !revealOnMount) || reduced() || doc.hidden) {
    return () => undefined;
  }
  const opacity = image.style.opacity;
  const transition = image.style.transitionProperty;
  image.style.transitionProperty = 'none';
  image.style.opacity = '0';
  let disposed = false;
  let started = false;
  let stopEffect: (() => void) | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const restore = () => {
    image.style.opacity = opacity;
    // 先提交原图的可见样式，避免链接原有的透明度过渡在交接帧从零重新淡入。
    image.getBoundingClientRect();
    image.style.transitionProperty = transition;
    stopEffect?.();
    stopEffect = undefined;
  };
  const finish = () => {
    disposed = true;
    clearTimeout(deadline);
    restore();
    observer.disconnect();
    media?.removeEventListener('change', preferenceChanged);
    doc.removeEventListener('visibilitychange', preferenceChanged);
    image.removeEventListener('load', loaded);
    image.removeEventListener('error', finish);
  };
  const preferenceChanged = () => {
    if (reduced() || doc.hidden) {
      finish();
    }
  };
  const observer = new MutationObserver(preferenceChanged);
  observer.observe(root, { attributes: true, attributeFilter: ['data-motion', 'data-theme'] });
  media?.addEventListener('change', preferenceChanged);
  doc.addEventListener('visibilitychange', preferenceChanged);
  // 在请求图片时并行加载；模块失败只影响装饰，不影响内容。
  const effect = import('./image-reveal-effect.js').catch(() => null);
  const loaded = async () => {
    if (disposed || started) {
      return;
    }
    started = true;
    // 特效初始化失败或上下文丢失时，也必须在有限时间内恢复原图。
    deadline = setTimeout(finish, 1800);
    try {
      await image.decode();
      const module = await effect;
      if (disposed) {
        return;
      }
      if (module === null || !eligible(image) || reduced() || doc.hidden) {
        finish();
        return;
      }
      stopEffect = module.revealImage(image, finish);
    } catch {
      finish();
    }
  };
  image.addEventListener('load', loaded);
  image.addEventListener('error', finish);
  // 取件完成后才挂载的data URL可能已解码，不再等待已经发生过的load事件。
  if (image.complete) {
    if (image.naturalWidth > 0) {
      void loaded();
    } else {
      finish();
    }
  }
  return finish;
}

function eligible(image: HTMLImageElement): boolean {
  if (image.hasAttribute('data-md-image') && image.closest('[data-md-figure]') === null) {
    return false;
  }
  const box = image.getBoundingClientRect();
  const view = image.ownerDocument.defaultView;
  return (
    box.width >= 80 &&
    box.height >= 80 &&
    box.bottom > 0 &&
    box.right > 0 &&
    box.top < (view?.innerHeight ?? 0) &&
    box.left < (view?.innerWidth ?? 0)
  );
}
