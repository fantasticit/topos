/* eslint-env browser */
export function installCascadeProbe() {
  window.r27iRules = (node) => {
    const result = [];
    const properties = [
      'position',
      'inset',
      'left',
      'top',
      'right',
      'bottom',
      'transition',
      'transition-property',
      'transition-duration',
      'animation',
      'transform',
    ];
    const visit = (rules, source) => {
      for (const rule of rules) {
        if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) {
          continue;
        }
        if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) {
          continue;
        }
        if (rule.selectorText && node.matches(rule.selectorText)) {
          const declarations = Object.fromEntries(
            properties
              .filter((key) => rule.style.getPropertyValue(key))
              .map((key) => [
                key,
                {
                  value: rule.style.getPropertyValue(key),
                  priority: rule.style.getPropertyPriority(key),
                },
              ]),
          );
          if (Object.keys(declarations).length) {
            result.push({ source, selector: rule.selectorText, declarations });
          }
        }
        if (rule.cssRules) {
          visit(rule.cssRules, source);
        }
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        visit(sheet.cssRules, sheet.href ?? sheet.ownerNode?.getAttribute('data-vite-dev-id'));
      } catch (error) {
        result.push({ error: error.message, source: sheet.href });
      }
    }
    const names = new Set(JSON.stringify(result).match(/--[a-zA-Z0-9-]+/g) ?? []);
    return {
      rules: result,
      variables: Object.fromEntries(
        [...names].map((name) => [name, getComputedStyle(node).getPropertyValue(name)]),
      ),
    };
  };
}
// 在页面加载前安装；不改变焦点调用的参数、返回值或时序。
export function installEvents() {
  window.r27iEvents = [];
  window.r27iPhase = 'loading';
  const identify = (node) =>
    node instanceof Element
      ? {
          tag: node.tagName,
          id: node.id,
          className: node.getAttribute('class'),
          role: node.getAttribute('role'),
          connected: node.isConnected,
        }
      : null;
  const record = (type, detail) =>
    window.r27iEvents.push({
      type,
      time: performance.now(),
      phase: window.r27iPhase,
      active: identify(document.activeElement),
      ...detail,
    });
  window.r27iRecord = record;
  for (const type of [
    'focusin',
    'focusout',
    'keydown',
    'keyup',
    'animationstart',
    'animationend',
    'animationcancel',
    'transitionrun',
    'transitionend',
  ]) {
    document.addEventListener(
      type,
      (event) =>
        record(type, {
          target: identify(event.target),
          relatedTarget: identify(event.relatedTarget),
          key: event.key,
          animationName: event.animationName,
          propertyName: event.propertyName,
        }),
      true,
    );
  }
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (...args) {
    record('focus-call', { target: identify(this), args, stack: new Error().stack });
    const result = focus.apply(this, args);
    record('focus-return', { target: identify(this) });
    return result;
  };
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      const node = change.target;
      if (!(node instanceof Element) || !node.closest('.ant-dropdown')) {
        continue;
      }
      record('mutation', {
        target: identify(node),
        attribute: change.attributeName,
        oldValue: change.oldValue,
        value: node.getAttribute(change.attributeName),
      });
    }
  });
  observer.observe(document, {
    subtree: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ['style', 'class', 'aria-hidden'],
  });
}

export function installSnapshot() {
  const snapshot = (node) => {
    if (!node) {
      return null;
    }
    const base = {
      tag: node.tagName,
      className: node.getAttribute('class'),
      style: {
        left: node.style.left,
        top: node.style.top,
        right: node.style.right,
        bottom: node.style.bottom,
        transform: node.style.transform,
        cssText: node.style.cssText,
      },
    };
    if (window.r27iReadMode === 'events') {
      return base;
    }
    const style = getComputedStyle(node),
      r = node.getBoundingClientRect();
    return {
      ...base,
      rect: { x: r.x, y: r.y, width: r.width, height: r.height },
      offsetLeft: node.offsetLeft,
      offsetTop: node.offsetTop,
      offsetWidth: node.offsetWidth,
      offsetHeight: node.offsetHeight,
      clientWidth: node.clientWidth,
      clientHeight: node.clientHeight,
      scrollLeft: node.scrollLeft,
      scrollTop: node.scrollTop,
      offsetParent: node.offsetParent?.getAttribute('class') ?? node.offsetParent?.tagName,
      containingBlockCandidate: node.offsetParent
        ? {
            tag: node.offsetParent.tagName,
            className: node.offsetParent.className,
            rect: node.offsetParent.getBoundingClientRect().toJSON(),
            style: Object.fromEntries(
              ['position', 'transform', 'filter', 'perspective', 'contain', 'willChange'].map(
                (key) => [key, getComputedStyle(node.offsetParent)[key]],
              ),
            ),
          }
        : { kind: 'viewport', width: innerWidth, height: innerHeight },
      computed: Object.fromEntries(
        [
          'left',
          'top',
          'right',
          'bottom',
          'position',
          'transform',
          'transformOrigin',
          'translate',
          'scale',
          'zoom',
          'padding',
          'boxSizing',
          'width',
          'height',
          'opacity',
          'visibility',
          'display',
          'animationName',
          'animationDuration',
          'animationDelay',
          'animationFillMode',
          'transitionProperty',
          'transitionDuration',
        ].map((key) => [key, style[key]]),
      ),
    };
  };
  window.r27iSnapshot = snapshot;
}

// rAF 同一回调同时记录视觉矩形、未变换的 offset 链及祖先 transform；不修改 DOM。
export function startFrames({ mode, count }) {
  const probe = { frames: [], done: false };
  window.r27iProbe = probe;
  window.r27iReadMode = mode;
  const snapshot = window.r27iSnapshot;
  const sample = (timestamp) => {
    const menu =
      document.querySelector('[data-model-menu]') ?? document.querySelector('[role="menu"]');
    const popup = menu?.closest('.ant-dropdown');
    if (mode === 'geometry' && popup) {
      const style = getComputedStyle(popup);
      const mismatch = ['right', 'bottom'].some(
        (key) =>
          Number.isFinite(parseFloat(popup.style[key])) &&
          Math.abs(parseFloat(popup.style[key]) - parseFloat(style[key])) > 0.1,
      );
      if (!probe.rulesCaptured || mismatch) {
        window.r27iRecord('cascade', {
          mismatch,
          inline: popup.style.cssText,
          right: style.right,
          bottom: style.bottom,
          position: style.position,
          rules: window.r27iRules(popup),
        });
        probe.rulesCaptured = true;
      }
    }
    const ancestors = [];
    if (mode === 'geometry') {
      for (let parent = menu?.parentElement; parent; parent = parent.parentElement) {
        ancestors.push(snapshot(parent));
      }
    }
    const offsetChain = [];
    if (mode === 'geometry') {
      for (let node = menu; node; node = node.offsetParent) {
        offsetChain.push({
          tag: node.tagName,
          className: node.getAttribute('class'),
          left: node.offsetLeft,
          top: node.offsetTop,
          clientLeft: node.clientLeft,
          clientTop: node.clientTop,
          scrollLeft: node.scrollLeft,
          scrollTop: node.scrollTop,
        });
      }
    }
    probe.frames.push({
      type: 'frame',
      index: probe.frames.length,
      timestamp,
      phase: window.r27iPhase,
      timeOrigin: performance.timeOrigin,
      active: document.activeElement?.getAttribute('class'),
      documentScroll: mode === 'geometry' ? [scrollX, scrollY] : null,
      menu: snapshot(menu),
      popup: snapshot(popup),
      trigger: snapshot(document.querySelector('[data-composer-model]')),
      ancestors,
      offsetChain,
      animations:
        mode === 'events'
          ? null
          : document.getAnimations().map((animation) => ({
              name: animation.animationName,
              property: animation.transitionProperty,
              playState: animation.playState,
              currentTime: animation.currentTime,
              target: animation.effect?.target?.getAttribute('class'),
              timing: animation.effect?.getComputedTiming(),
              keyframes: animation.effect?.getKeyframes(),
            })),
    });
    if (probe.frames.length >= count) {
      probe.done = true;
    } else {
      requestAnimationFrame(sample);
    }
  };
  requestAnimationFrame(sample);
}
