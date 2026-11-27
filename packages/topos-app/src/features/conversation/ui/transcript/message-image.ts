/** 复制已渲染正文的计算样式；导出不加载外部图片、附件或交互控件。 */
function exportNode(node: HTMLElement): HTMLElement {
  const clone = node.cloneNode(true) as HTMLElement;
  const originals = [node, ...node.querySelectorAll<HTMLElement>('*')];
  const copies = [clone, ...clone.querySelectorAll<HTMLElement>('*')];
  if (copies.length > 20000) {
    throw new Error('正文过长，请选择较短的消息后导出。');
  }
  const properties = [
    'display',
    'box-sizing',
    'padding',
    'margin',
    'color',
    'background-color',
    'font-family',
    'font-size',
    'font-weight',
    'font-style',
    'line-height',
    'letter-spacing',
    'white-space',
    'word-break',
    'overflow-wrap',
    'border',
    'border-radius',
    'border-collapse',
    'text-align',
    'text-decoration',
    'list-style-type',
    'vertical-align',
  ];
  originals.forEach((original, index) => {
    const computed = getComputedStyle(original);
    const target = copies[index]!;
    for (const property of properties) {
      target.style.setProperty(property, computed.getPropertyValue(property));
    }
  });
  clone
    .querySelectorAll('button,input,textarea,select,iframe,video,audio,canvas')
    .forEach((element) => element.remove());
  clone
    .querySelectorAll('img')
    .forEach((image) =>
      image.replaceWith(document.createTextNode(image.getAttribute('alt') || '图片未包含')),
    );
  clone.querySelectorAll('a').forEach((link) => link.removeAttribute('href'));
  clone.style.maxHeight = 'none';
  clone.style.height = 'auto';
  clone.style.overflow = 'visible';
  clone.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  return clone;
}
export async function messageImageBlob(node: HTMLElement): Promise<Blob> {
  const width = Math.max(1, Math.ceil(node.getBoundingClientRect().width));
  const height = Math.max(1, Math.ceil(node.scrollHeight));
  if (height > 16000 || width * height > 16000000) {
    throw new Error('正文过长，请选择较短的消息后导出。');
  }
  const clone = exportNode(node);
  clone.style.width = `${width}px`;
  const content = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${content}</foreignObject></svg>`;
  const image = new window.Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('当前环境未能生成图片，请重试或复制正文。'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('当前环境不支持图片导出。');
  }
  context.drawImage(image, 0, 0);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('图片生成失败，请重试。'))),
      'image/png',
    ),
  );
}
