import { useCallback, useLayoutEffect, useRef } from 'react';
import {
  chooseToolbarFit,
  fitsToolbarGeometry,
  fitsToolbarText,
  fitsSummonLabel,
  geometryTolerance,
  minimumModelLabelWidth,
  toolbarFits,
  toolbarUpgradeSpare,
  type ToolbarFit,
  type ToolbarLabelWidths,
} from './composer-toolbar-fit.js';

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
  return element.scrollWidth > element.clientWidth + geometryTolerance;
}

function rightAndModel(toolbar: HTMLElement) {
  const right = toolbar.querySelector<HTMLElement>('[data-composer-tools="right"]');
  if (right === null) {
    return null;
  }
  const model = right?.querySelector<HTMLElement>('[data-composer-model]');
  if (model === null) {
    return null;
  }
  const label = model?.querySelector('span');
  const modelWrapper = model?.parentElement;
  return label && modelWrapper ? { right, model, label, modelWrapper } : null;
}

function writeMinWidth(element: HTMLElement, value: string): void {
  if (element.style.minWidth !== value) {
    element.style.minWidth = value;
  }
}

interface GroupWidths {
  readonly right: string;
  readonly model: string;
}

function allocateGroups(toolbar: HTMLElement, fit: ToolbarFit): GroupWidths {
  const right = toolbar.querySelector<HTMLElement>('[data-composer-tools="right"]');
  if (!right) {
    return { right: '', model: '' };
  }
  writeMinWidth(right, '');
  const parts = rightAndModel(toolbar);
  if (parts === null) {
    return { right: '', model: '' };
  }
  const { model, label, modelWrapper } = parts;
  writeMinWidth(modelWrapper, '');
  const fixed = [...right.children].filter((child) => child !== modelWrapper);
  const gap = Number.parseFloat(getComputedStyle(right).columnGap) || 0;
  const modelWidth = model.getBoundingClientRect().width;
  const labelWidth = label.getBoundingClientRect().width;
  const minimumModelWidth =
    modelWidth - labelWidth + Math.min(label.scrollWidth, minimumModelLabelWidth);
  const minimumRightWidth =
    fixed.reduce((width, child) => width + child.getBoundingClientRect().width, minimumModelWidth) +
    gap * fixed.length;
  const widths = {
    right: fit === 'icons' || fit === 'tight' ? `${minimumRightWidth}px` : '',
    model: fit === 'wrapped' ? `${minimumModelWidth}px` : '',
  };
  writeMinWidth(right, widths.right);
  writeMinWidth(modelWrapper, widths.model);
  return widths;
}

function applyGroupWidths(toolbar: HTMLElement, widths: GroupWidths): void {
  const right = toolbar.querySelector<HTMLElement>('[data-composer-tools="right"]');
  if (right === null) {
    return;
  }
  writeMinWidth(right, widths.right);
  const modelWrapper = rightAndModel(toolbar)?.modelWrapper;
  if (modelWrapper !== undefined) {
    writeMinWidth(modelWrapper, widths.model);
  }
}

function labelMeasurements(toolbar: HTMLElement): {
  actual: ToolbarLabelWidths;
  natural: ToolbarLabelWidths;
} {
  const labels = {
    workspace: '[data-workspace-pick] > span',
    permission: '[data-permission-pick] > span',
    thinking: '[data-composer-thinking] > span',
    model: '[data-composer-model] > span',
  };
  const actual = {} as Record<keyof ToolbarLabelWidths, number>;
  const natural = {} as Record<keyof ToolbarLabelWidths, number>;
  for (const key of Object.keys(labels) as (keyof ToolbarLabelWidths)[]) {
    const label = toolbar.querySelector<HTMLElement>(labels[key]);
    actual[key] = label?.getBoundingClientRect().width ?? Number.POSITIVE_INFINITY;
    natural[key] = label?.scrollWidth ?? Number.POSITIVE_INFINITY;
  }
  return { actual, natural };
}

function geometryFits(toolbar: HTMLElement, fit: ToolbarFit): boolean {
  const boundary = toolbar.getBoundingClientRect();
  const right = toolbar.querySelector('[data-composer-tools="right"]');
  const controls = [
    ...toolbar.querySelectorAll(controlSelector),
    ...[...(right?.children ?? [])].filter(
      (child) => !child.matches(controlSelector) && child.querySelector(controlSelector) === null,
    ),
  ].filter(visible);
  const rectangles = controls.map((element) => element.getBoundingClientRect());
  const { actual, natural } = labelMeasurements(toolbar);
  const summon = toolbar.querySelector('[data-summon-chip]');
  const summonLabel = toolbar.querySelector('[data-summon-label]');
  const summonClipped = summonLabel !== null && clipped(summonLabel);
  const textFits = fitsToolbarText(fit, actual, summonClipped, natural);
  const chipFits =
    summon === null ||
    (summonLabel !== null &&
      fitsSummonLabel(summonLabel.getBoundingClientRect().width, summonLabel.scrollWidth));
  return chipFits && fitsToolbarGeometry(boundary, rectangles, !textFits);
}

function measureAndWriteToolbarFit(toolbar: HTMLElement, current: ToolbarFit | null): ToolbarFit {
  const probe = toolbar.cloneNode(true) as HTMLElement;
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.style.width = `${toolbar.getBoundingClientRect().width}px`;
  toolbar.parentElement?.append(probe);
  try {
    const fits: boolean[] = [];
    const hasSpare: boolean[] = [];
    const widths: GroupWidths[] = [];
    for (const fit of toolbarFits) {
      probe.dataset.toolbarFit = fit;
      widths.push(allocateGroups(probe, fit));
      fits.push(geometryFits(probe, fit));
      if (current !== null && toolbarFits.indexOf(fit) < toolbarFits.indexOf(current)) {
        probe.style.width = `${Math.max(0, toolbar.clientWidth - toolbarUpgradeSpare)}px`;
        hasSpare.push(geometryFits(probe, fit));
        probe.style.width = `${toolbar.getBoundingClientRect().width}px`;
      } else {
        hasSpare.push(false);
      }
    }
    const next = chooseToolbarFit(current, fits, hasSpare);
    if (toolbar.dataset.toolbarFit !== next) {
      toolbar.dataset.toolbarFit = next;
    }
    applyGroupWidths(toolbar, widths[toolbarFits.indexOf(next)] ?? { right: '', model: '' });
    return next;
  } finally {
    probe.remove();
  }
}

export function useComposerToolbarFit() {
  const ref = useRef<HTMLDivElement>(null);
  const current = useRef<ToolbarFit | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const setToolbar = useCallback((toolbar: HTMLDivElement | null) => {
    if (ref.current === toolbar) {
      return;
    }
    cleanup.current?.();
    cleanup.current = null;
    ref.current = toolbar;
    current.current = null;
    if (toolbar === null) {
      return;
    }
    const update = () => {
      current.current = measureAndWriteToolbarFit(toolbar, current.current);
    };
    update();
    const observed = new Set<Element>();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    const syncTargets = () => {
      if (resize === null) {
        return;
      }
      const targets = new Set<Element>([toolbar, ...toolbar.children]);
      const right = toolbar.querySelector('[data-composer-tools="right"]');
      for (const element of right?.querySelectorAll('*') ?? []) {
        targets.add(element);
      }
      for (const element of observed) {
        if (!targets.has(element)) {
          resize.unobserve(element);
          observed.delete(element);
        }
      }
      for (const element of targets) {
        if (!observed.has(element)) {
          resize.observe(element);
          observed.add(element);
        }
      }
    };
    syncTargets();
    const mutation =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            syncTargets();
            update();
          });
    mutation?.observe(toolbar, { childList: true, subtree: true });
    cleanup.current = () => {
      resize?.disconnect();
      mutation?.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    const toolbar = ref.current;
    if (toolbar !== null) {
      current.current = measureAndWriteToolbarFit(toolbar, current.current);
    }
  });
  useLayoutEffect(() => () => cleanup.current?.(), []);
  return setToolbar;
}
