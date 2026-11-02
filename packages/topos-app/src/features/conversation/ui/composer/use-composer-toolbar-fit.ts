import { useLayoutEffect, useRef } from 'react';
import {
  chooseToolbarFit,
  fitsToolbarGeometry,
  fitsToolbarText,
  minimumModelLabelWidth,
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

function allocateGroups(toolbar: HTMLElement, fit: ToolbarFit): void {
  const right = toolbar.children[1] as HTMLElement | undefined;
  const model = right?.querySelector<HTMLElement>('[data-composer-model]');
  const label = model?.querySelector('span');
  const modelWrapper = model?.parentElement;
  if (!right || !model || !label || !modelWrapper) {
    return;
  }
  const fixed = [...right.children].filter((child) => child !== modelWrapper);
  const gap = Number.parseFloat(getComputedStyle(right).columnGap) || 0;
  const modelWidth = model.getBoundingClientRect().width;
  const labelWidth = label.getBoundingClientRect().width;
  const minimumModelWidth = modelWidth - labelWidth + minimumModelLabelWidth;
  const minimumRightWidth =
    fixed.reduce((width, child) => width + child.getBoundingClientRect().width, minimumModelWidth) +
    gap * fixed.length;
  right.style.minWidth = fit === 'icons' || fit === 'tight' ? `${minimumRightWidth}px` : '';
  modelWrapper.style.minWidth = fit === 'wrapped' ? `${minimumModelWidth}px` : '';
}

function geometryFits(toolbar: HTMLElement, fit: ToolbarFit): boolean {
  const boundary = toolbar.getBoundingClientRect();
  const right = toolbar.children[1];
  const controls = [
    ...toolbar.querySelectorAll(controlSelector),
    ...[...(right?.children ?? [])].filter(
      (child) => !child.matches(controlSelector) && child.querySelector(controlSelector) === null,
    ),
  ].filter(visible);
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
    allocateGroups(toolbar, fit);
    fits.push(geometryFits(toolbar, fit));
    if (current !== null && order.indexOf(fit) < order.indexOf(current)) {
      toolbar.style.width = `${String(Math.max(0, width - 8))}px`;
      spare.push(geometryFits(toolbar, fit) ? 8 : 0);
      toolbar.style.removeProperty('width');
    } else {
      spare.push(0);
    }
  }
  const next = chooseToolbarFit(current, fits, spare);
  toolbar.dataset.toolbarFit = next;
  allocateGroups(toolbar, next);
  return next;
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
    for (const control of toolbar.querySelectorAll(controlSelector)) {
      observer.observe(control);
    }
    const modelLabel = toolbar.querySelector('[data-composer-model] > span');
    if (modelLabel) {
      observer.observe(modelLabel);
    }
    return () => observer.disconnect();
  });
  return ref;
}
