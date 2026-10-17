import { sandboxCommentScript } from './sandbox-comments.js';

function localFile(raw: string, files: Readonly<Record<string, string>>): string | undefined {
  const path = raw.split(/[?#]/u)[0]?.replace(/^\/|^\.\//u, '');
  if (
    path === undefined ||
    raw.startsWith('//') ||
    path.startsWith('/') ||
    path.split('/').includes('..') ||
    path.includes(':')
  ) {
    return undefined;
  }
  return files[path];
}

function pageParts(
  html: string,
  files: Readonly<Record<string, string>>,
  cspNonce: string | undefined,
): { readonly head: string; readonly body: string } {
  const document = new DOMParser().parseFromString(html, 'text/html');
  if (cspNonce !== undefined) {
    for (const script of document.querySelectorAll('script')) {
      script.setAttribute('data-topos-sandbox-nonce', '1');
    }
    for (const style of document.querySelectorAll('style, link[rel="stylesheet"]')) {
      style.setAttribute('data-topos-sandbox-nonce', '1');
    }
  }
  for (const script of document.querySelectorAll('script[src]')) {
    const content = localFile(script.getAttribute('src') ?? '', files);
    if (content !== undefined) {
      script.setAttribute(
        'src',
        `data:text/javascript;charset=utf-8,${encodeURIComponent(content)}`,
      );
    }
  }
  for (const link of document.querySelectorAll('link[rel="stylesheet"][href]')) {
    const content = localFile(link.getAttribute('href') ?? '', files);
    if (content !== undefined) {
      link.setAttribute('href', `data:text/css;charset=utf-8,${encodeURIComponent(content)}`);
    }
  }
  for (const image of document.querySelectorAll('img[src$=".svg"]')) {
    const content = localFile(image.getAttribute('src') ?? '', files);
    if (content !== undefined) {
      image.setAttribute('src', `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}`);
    }
  }
  const stamp = (markup: string): string =>
    cspNonce === undefined
      ? markup
      : markup.replaceAll(' data-topos-sandbox-nonce="1"', ` nonce="${cspNonce}"`);
  return { head: stamp(document.head.innerHTML), body: stamp(document.body.innerHTML) };
}

/** 不透明 iframe 中的受限数据库代理。页面脚本只有这份消息 API，没有服务令牌。 */
export function sandboxPageOf(
  html: string,
  nonce: string,
  parentOrigin: string,
  files?: Readonly<Record<string, string>>,
  cspNonce?: string,
): string {
  const page = pageParts(html, files ?? {}, cspNonce);
  const session = JSON.stringify(nonce).replace(/</gu, '\\u003c');
  const origin = JSON.stringify(parentOrigin).replace(/</gu, '\\u003c');
  const sdk = `
(() => {
  const channel = 'topos-page-database';
  const nonce = ${session};
  const parentOrigin = ${origin};
  const targetOrigin = parentOrigin === 'null' ? '*' : parentOrigin;
  const pending = new Map();
  let nextId = 0;
  const listeners = new Set();
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== parentOrigin) return;
    const data = event.data;
    if (!data || data.channel !== channel || data.nonce !== nonce) return;
    if (data.type === 'tables-updated' && Array.isArray(data.tableIds)) {
      for (const callback of listeners) callback(data.tableIds);
      return;
    }
    const slot = pending.get(data.id);
    if (!slot) return;
    pending.delete(data.id);
    clearTimeout(slot.timer);
    if (data.ok) slot.resolve(data.result);
    else slot.reject(new Error(String(data.error || '数据表请求失败。')));
  });
  const invoke = (method, args) => new Promise((resolve, reject) => {
    if (pending.size >= 32) { reject(new Error('请求过多，请稍后重试。')); return; }
    const id = String(++nextId);
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('请求超时，请检查连接。'));
    }, 15000);
    pending.set(id, { resolve, reject, timer });
    window.parent.postMessage({ channel, nonce, id, method, args }, targetOrigin);
  });
  const database = Object.freeze({
    query: (tableId, options = {}) => invoke('query', { tableId, ...options }),
    getRecord: (tableId, recordId) => invoke('getRecord', { tableId, recordId }),
    getSchema: (tableId) => invoke('getSchema', { tableId }),
    addRecord: (tableId, properties) => invoke('addRecord', { tableId, properties }),
    updateRecord: (tableId, recordId, baseVersion, properties) => invoke('updateRecord', { tableId, recordId, baseVersion, properties }),
    deleteRecord: (tableId, recordId, baseVersion) => invoke('deleteRecord', { tableId, recordId, baseVersion }),
    onUpdated: (callback) => {
      if (typeof callback !== 'function') throw new TypeError('需要回调函数。');
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  });
  Object.defineProperty(window, 'toposPage', { value: Object.freeze({ database }), configurable: false });
})();`;
  const scriptNonce = cspNonce === undefined ? '' : ` nonce="${cspNonce}"`;
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"><script${scriptNonce}>${sdk}</script><script${scriptNonce}>${sandboxCommentScript(nonce, parentOrigin)}</script>${page.head}</head><body>${page.body}</body></html>`;
}
