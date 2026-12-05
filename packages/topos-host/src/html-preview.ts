import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { URL } from 'node:url';

const PREVIEW_PATH = '/html-preview/';
const PREVIEW_TTL_MS = 5 * 60 * 1000;
const MAX_PREVIEWS = 16;

interface PreviewRecord {
  readonly document: string;
  readonly expiresAt: number;
}

export interface HtmlPreviewStore {
  grant(html: string): string;
  read(token: string): string | undefined;
}

export function createHtmlPreviewStore(
  options: {
    readonly now?: (() => number) | undefined;
    readonly mint?: (() => string) | undefined;
    readonly ttlMs?: number | undefined;
    readonly capacity?: number | undefined;
  } = {},
): HtmlPreviewStore {
  const now = options.now ?? Date.now;
  const mint = options.mint ?? randomUUID;
  const ttlMs = options.ttlMs ?? PREVIEW_TTL_MS;
  const capacity = options.capacity ?? MAX_PREVIEWS;
  const records = new Map<string, PreviewRecord>();

  const expire = (): void => {
    const current = now();
    for (const [token, record] of records) {
      if (record.expiresAt <= current) {
        records.delete(token);
      }
    }
  };

  const reserve = (): void => {
    expire();
    while (records.size >= capacity) {
      const oldest = records.keys().next().value as string | undefined;
      if (oldest === undefined) {
        break;
      }
      records.delete(oldest);
    }
  };

  return {
    grant(html) {
      reserve();
      const token = mint();
      records.set(token, { document: htmlPreviewDocument(html), expiresAt: now() + ttlMs });
      return token;
    },
    read(token) {
      expire();
      return records.get(token)?.document;
    },
  };
}

const stores = new WeakMap<object, HtmlPreviewStore>();

function storeOf(host: object): HtmlPreviewStore {
  const found = stores.get(host);
  if (found !== undefined) {
    return found;
  }
  const created = createHtmlPreviewStore();
  stores.set(host, created);
  return created;
}

export function grantHtmlPreview(host: object, html: string): string {
  return storeOf(host).grant(html);
}

const PREVIEW_STYLE =
  '<style data-topos-preview="true">' +
  'html,body{overflow:visible;}' +
  'canvas{display:block;max-width:100%;}' +
  'html,body,*{scrollbar-width:none!important;scrollbar-gutter:auto!important;}' +
  ':is(#topos-preview-scrollbar-guard,*)::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}' +
  '</style>';

const PREVIEW_RUNTIME = `<script data-topos-preview="true">
(() => {
  const measured = (node) => typeof node?.offsetLeft === 'number';
  const positionOf = (element) => {
    let left = 0;
    let top = 0;
    let current = element;
    while (measured(current)) {
      left += current.offsetLeft;
      top += current.offsetTop;
      current = current.offsetParent;
    }
    return { left, top };
  };
  const sizeOf = () => {
    let width = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0);
    let height = Math.max(document.documentElement.clientHeight, document.body?.scrollHeight ?? 0);
    for (const element of document.body?.querySelectorAll('*') ?? []) {
      if (measured(element)) {
        const position = positionOf(element);
        width = Math.max(width, position.left + element.offsetWidth, element.scrollWidth);
        height = Math.max(height, position.top + element.offsetHeight, element.scrollHeight);
      }
    }
    return { width: Math.ceil(width), height: Math.ceil(height) };
  };
  let pending = 0;
  const report = () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => {
      for (const element of document.querySelectorAll('*')) {
        element.style.setProperty('scrollbar-width', 'none', 'important');
        element.style.setProperty('scrollbar-gutter', 'auto', 'important');
      }
      parent.postMessage({ type: 'topos.html-preview.layout.v1', ...sizeOf() }, '*');
    });
  };
  const ready = () => {
    report();
    const observer = new ResizeObserver(report);
    observer.observe(document.documentElement);
    if (document.body) observer.observe(document.body);
    if (document.body) {
      new MutationObserver(report).observe(document.body, { childList: true, subtree: true });
    }
  };
  document.readyState === 'loading'
    ? document.addEventListener('DOMContentLoaded', ready, { once: true })
    : ready();
  addEventListener('load', report, true);
  addEventListener('resize', report);
})();
</script>`;

/** 把预览控制样式与单向布局桥放在用户自己的 head 内容之前。 */
export function htmlPreviewDocument(html: string): string {
  const runtime = `${PREVIEW_STYLE}${PREVIEW_RUNTIME}`;
  return /<head(?:\s[^>]*)?>/iu.test(html)
    ? html.replace(/<head(?:\s[^>]*)?>/iu, (head) => `${head}${runtime}`)
    : `${runtime}${html}`;
}

const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** 无控制面凭据的窄 HTTP 面：路径里的随机值只读一份短期 HTML。 */
export function serveHtmlPreview(
  host: object,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
): boolean {
  if (!url.pathname.startsWith(PREVIEW_PATH)) {
    return false;
  }
  if (request.method !== 'GET') {
    response.writeHead(405, { 'Cache-Control': 'no-store' });
    response.end();
    return true;
  }
  const token = url.pathname.slice(PREVIEW_PATH.length);
  const document = token.includes('/') ? undefined : storeOf(host).read(token);
  if (document === undefined) {
    response.writeHead(404, { 'Cache-Control': 'no-store' });
    response.end();
    return true;
  }
  response.writeHead(200, {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': PREVIEW_CSP,
    'Content-Type': 'text/html; charset=utf-8',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(document);
  return true;
}
