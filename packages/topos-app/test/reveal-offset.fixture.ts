import { navigateToDockTarget } from '@/features/conversation/ui/activity/dock-shell.js';
import { setRevealOffsets } from '@/features/conversation/ui/activity/reveal-offset-navigation.js';

type Snapshot = Readonly<{
  outcome: string;
  cardCenter: number;
  paneCenter: number;
  scrollTop: number;
}>;

declare global {
  interface Window {
    revealOffsetFixture: {
      cardHeights(): number[];
      navigate(key: string): Snapshot;
      resizeFirst(height: number): number;
    };
  }
}

const group = document.querySelector<HTMLElement>('[data-live-instance]')!;
const pane = document.querySelector<HTMLElement>('[data-scroll-pane]')!;
const cards = [...group.querySelectorAll<HTMLElement>('[data-reveal-card]')];

function reportCurrentPositions(): void {
  const groupTop = group.getBoundingClientRect().top;
  setRevealOffsets(
    group,
    cards.map((card) => ({
      key: card.dataset['revealCard']!,
      top: card.getBoundingClientRect().top - groupTop,
      height: card.getBoundingClientRect().height,
    })),
  );
}

reportCurrentPositions();

window.revealOffsetFixture = {
  cardHeights: () => cards.map((card) => card.getBoundingClientRect().height),
  navigate(key) {
    const outcome = navigateToDockTarget(key);
    const card = cards.find((candidate) => candidate.dataset['revealCard'] === key)!;
    const cardBounds = card.getBoundingClientRect();
    const paneBounds = pane.getBoundingClientRect();
    return {
      outcome,
      cardCenter: (cardBounds.top + cardBounds.bottom) / 2,
      paneCenter: (paneBounds.top + paneBounds.bottom) / 2,
      scrollTop: pane.scrollTop,
    };
  },
  resizeFirst(height) {
    cards[0]!.style.height = `${height}px`;
    reportCurrentPositions();
    return cards[0]!.getBoundingClientRect().height;
  },
};
