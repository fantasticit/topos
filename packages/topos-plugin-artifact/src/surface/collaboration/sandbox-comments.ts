/** 在不透明预览中采集用户选区；页面脚本不能直接决定评论写入。 */
export function sandboxCommentScript(nonce: string, parentOrigin: string): string {
  const session = JSON.stringify(nonce).replace(/</gu, '\\u003c');
  const origin = JSON.stringify(parentOrigin).replace(/</gu, '\\u003c');
  return `
(() => {
  const channel = 'topos-page-comment';
  const nonce = ${session};
  const parentOrigin = ${origin};
  const targetOrigin = parentOrigin === 'null' ? '*' : parentOrigin;
  let enabled = false;
  let selected = null;
  let selectedRegion = null;
  let excerpt = '';
  let hover = null;
  const anchorOf = (element) => element?.closest?.('[data-topos-node-id]') || null;
  const send = (type, element, text = '', region = element) => {
    if (!element) return;
    const rect = region.getBoundingClientRect();
    window.parent.postMessage({
      channel, nonce, type,
      nodeId: element.getAttribute('data-topos-node-id'),
      excerpt: text.slice(0, 160),
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    }, targetOrigin);
  };
  const clear = () => {
    selected = null;
    excerpt = '';
    hover = null;
    window.parent.postMessage({ channel, nonce, type: 'clear' }, targetOrigin);
  };
  document.addEventListener('pointermove', (event) => {
    if (!enabled) return;
    const next = anchorOf(event.target);
    if (next === hover) return;
    hover = next;
    if (next) send('hover', next);
    else window.parent.postMessage({ channel, nonce, type: 'hover-clear' }, targetOrigin);
  }, true);
  for (const type of ['pointerdown', 'pointerup', 'mousedown']) {
    window.addEventListener(type, (event) => {
      if (enabled && anchorOf(event.target)) event.stopImmediatePropagation();
    }, true);
  }
  window.addEventListener('mouseup', (event) => {
    if (!enabled || !anchorOf(event.target)) return;
    event.stopImmediatePropagation();
    const range = window.getSelection();
    const text = range?.toString().trim() || '';
    if (!text || range?.rangeCount === 0) return;
    const node = range.getRangeAt(0).commonAncestorContainer;
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    const next = anchorOf(element);
    if (!next) return;
    selected = next;
    selectedRegion = range.getRangeAt(0).cloneRange();
    excerpt = text;
    send('selection', next, excerpt, selectedRegion);
  }, true);
  window.addEventListener('click', (event) => {
    if (!enabled) return;
    const next = anchorOf(event.target);
    if (!next) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (window.getSelection()?.toString().trim()) return;
    selected = next;
    selectedRegion = event.target instanceof Element ? event.target : next;
    excerpt = (selectedRegion.textContent || '').trim().replace(/\\s+/gu, ' ').slice(0, 160);
    send('selection', next, excerpt, selectedRegion);
  }, true);
  document.addEventListener('keydown', (event) => {
    if (!enabled || event.key !== 'Escape') return;
    clear();
  }, true);
  const updatePosition = () => {
    if (enabled && selected) send('selection', selected, excerpt, selectedRegion || selected);
  };
  window.addEventListener('scroll', updatePosition, true);
  window.addEventListener('resize', updatePosition);
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== parentOrigin) return;
    const data = event.data;
    if (!data || data.channel !== channel || data.nonce !== nonce) return;
    if (data.type === 'set-mode') {
      enabled = data.enabled === true;
      if (!enabled) clear();
      return;
    }
    if (data.type === 'clear') { clear(); return; }
    if (data.type !== 'locate' || typeof data.nodeId !== 'string') return;
    const element = [...document.querySelectorAll('[data-topos-node-id]')]
      .find((one) => one.getAttribute('data-topos-node-id') === data.nodeId);
    if (!element) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    element.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
    requestAnimationFrame(() => send('located', element));
  });
})();`;
}
