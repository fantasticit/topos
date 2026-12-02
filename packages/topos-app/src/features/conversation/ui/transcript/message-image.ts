import { BRAND_ROW_HEIGHT, drawBrandRow } from './message-image-brand.js';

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
/**
 * 导出为一整张纸：底色铺满、不带预览框的描边与圆角；正文之下接品牌行（`message-image-brand.ts`）。
 * 正文的底部内边距让给品牌行上方的留白，免得两段空白叠加。
 */
export async function messageImageBlob(node: HTMLElement): Promise<Blob> {
  const width = Math.max(1, Math.ceil(node.getBoundingClientRect().width));
  const paperStyle = getComputedStyle(node);
  const paddingBottom = Number.parseFloat(paperStyle.paddingBottom) || 0;
  const height = Math.max(1, Math.ceil(node.scrollHeight - paddingBottom));
  const total = height + BRAND_ROW_HEIGHT;
  if (total > 16000 || width * total > 16000000) {
    throw new Error('正文过长，请选择较短的消息后导出。');
  }
  const clone = exportNode(node);
  clone.style.width = `${width}px`;
  clone.style.border = 'none';
  clone.style.borderRadius = '0';
  clone.style.paddingBottom = '0';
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
  canvas.height = total;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('当前环境不支持图片导出。');
  }
  context.fillStyle = paperStyle.backgroundColor;
  context.fillRect(0, 0, width, total);
  context.drawImage(image, 0, 0);
  // 亮暗以正文所处主题为准（与起始页字标同一取法），找不到就看根节点。
  const themed = node.closest<HTMLElement>('[data-scheme]') ?? document.documentElement;
  await drawBrandRow(context, width, height, themed.dataset['scheme'] === 'dark');
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('图片生成失败，请重试。'))),
      'image/png',
    ),
  );
}
