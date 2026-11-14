import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';

export function githubMarkdownLink(href: string, base: string): string | undefined {
  try {
    const url = new URL(href, base);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function markdownBody(
  body: string | undefined,
  base: string,
  open: (url: string) => void,
): HTMLElement {
  const container = document.createElement('div');
  container.className = 'markdown';
  if (!body?.trim()) {
    const empty = document.createElement('p');
    empty.textContent = '此条目没有正文。';
    container.append(empty);
    return container;
  }
  const template = document.createElement('template');
  // 渲染器默认转义原始 HTML 并禁用危险协议。模板保持惰性，移除外部图片后才挂到页面。
  template.innerHTML = micromark(body, { extensions: [gfm()], htmlExtensions: [gfmHtml()] });
  for (const img of template.content.querySelectorAll('img')) {
    img.replaceWith(document.createTextNode(img.alt));
  }
  for (const link of template.content.querySelectorAll('a')) {
    const href = link.getAttribute('href');
    const url = href ? githubMarkdownLink(href, base) : undefined;
    if (url === undefined) {
      link.replaceWith(...link.childNodes);
      continue;
    }
    link.href = url;
    link.addEventListener('click', (event) => {
      event.preventDefault();
      open(url);
    });
  }
  container.append(template.content);
  return container;
}
