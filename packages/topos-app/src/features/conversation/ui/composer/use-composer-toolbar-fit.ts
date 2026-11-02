import { useLayoutEffect, useRef } from 'react';
import {
  chooseToolbarFit,
  fitsToolbarGeometry,
  fitsToolbarText,
  type ToolbarFit,
} from './composer-toolbar-fit.js';

const order: readonly ToolbarFit[] = ['full', 'icons', 'tight', 'wrapped'];
const controlSelector = [
  '[data-plus-toggle]',
  '[data-composer-attach]',
  '[data-workspace-pick]',
  '[data-permission-pick]',
  '[data-summon-chip]',
  '[data-composer-model]',
  '[data-composer-thinking]',
  '[data-composer-send]',
  '[data-composer-shortcut]',
].join(',');

function visible(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function clipped(element: Element): boolean {
  return element.scrollWidth > element.clientWidth + 1;
}

function geometryFits(toolbar: HTMLElement, fit: ToolbarFit): boolean {
  const boundary = toolbar.getBoundingClientRect();
  const groups = [...toolbar.children].filter(visible);
  const controls = [
    ...toolbar.querySelectorAll(controlSelector),
    ...[...(groups[1]?.children ?? [])].filter(
      (child) => !child.matches(controlSelector) && child.querySelector(controlSelector) === null,
    ),
  ].filter(visible);
  if (groups.length !== 2) {
    return true;
  }
  const rectangles = controls.map((element) => element.getBoundingClientRect());
  const labelWidths = [
    '[data-workspace-pick] > span',
    '[data-permission-pick] > span',
    '[data-composer-thinking] > span',
    '[data-composer-model] > span',
  ].map((selector) => toolbar.querySelector(selector)?.getBoundingClientRect().width ?? Infinity);
  const summon = toolbar.querySelector('[data-summon-chip]');
  const textFits = fitsToolbarText(fit, labelWidths, summon !== null && clipped(summon));
  return fitsToolbarGeometry(boundary, rectangles, !textFits);
}

function measure(toolbar: HTMLElement, current: ToolbarFit | null): ToolbarFit {
  const fits: boolean[] = [];
  const spare: number[] = [];
  const width = toolbar.clientWidth;
  for (const fit of order) {
    toolbar.dataset.toolbarFit = fit;
    fits.push(geometryFits(toolbar, fit));
    if (current !== null && order.indexOf(fit) < order.indexOf(current)) {
      toolbar.style.width = `${String(Math.max(0, width - 8))}px`;
      spare.push(geometryFits(toolbar, fit) ? 8 : 0);
      toolbar.style.removeProperty('width');
    } else {
      spare.push(0);
    }
  }
  return chooseToolbarFit(current, fits, spare);
}

export function useComposerToolbarFit() {
  const ref = useRef<HTMLDivElement>(null);
  const current = useRef<ToolbarFit | null>(null);
  useLayoutEffect(() => {
    const toolbar = ref.current;
    if (toolbar === null) {
      return;
    }
    const update = () => {
      const next = measure(toolbar, current.current);
      current.current = next;
      toolbar.dataset.toolbarFit = next;
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(update);
    observer.observe(toolbar);
    for (const group of toolbar.children) {
      observer.observe(group);
    }
    return () => observer.disconnect();
  });
  return ref;
}
