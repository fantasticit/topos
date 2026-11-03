import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

/** 从同一轮布局读取主体和当前实例卡；实例键来自上行推送，不读载荷内标识。 */
export function memberPositionReport(root: HTMLElement) {
  const bounds = root.getBoundingClientRect();
  const cards = root.querySelectorAll<HTMLElement>('[data-reveal-key]');
  return {
    height: Math.ceil(bounds.height),
    revealOffsets: Array.from(cards, (card) => {
      const rect = card.getBoundingClientRect();
      return {
        key: card.dataset['revealKey'] ?? '',
        top: rect.top - bounds.top,
        height: rect.height,
      };
    }),
  };
}

export function reportMemberPositions(
  client: Pick<PluginSurfaceClient, 'report'>,
  root: HTMLElement,
): () => void {
  let frame = 0;
  let last = '';
  const send = () => {
    frame = 0;
    const report = memberPositionReport(root);
    const serialized = JSON.stringify(report);
    if (serialized !== last) {
      last = serialized;
      void client.report(report).catch(() => undefined);
    }
  };
  const schedule = () => {
    if (frame === 0) {
      frame = requestAnimationFrame(send);
    }
  };
  const observer = new ResizeObserver(schedule);
  const observeCards = () => {
    observer.disconnect();
    observer.observe(root);
    root
      .querySelectorAll<HTMLElement>('[data-reveal-key]')
      .forEach((card) => observer.observe(card));
    schedule();
  };
  const mutations = new MutationObserver(observeCards);
  mutations.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-reveal-key'],
  });
  observeCards();
  void document.fonts?.ready.then(schedule);
  return () => {
    mutations.disconnect();
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}
