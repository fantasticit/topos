/* eslint-env browser */
// 每个 frame 独立注入；只保留计数、几何与样式，不记录对话正文和 RPC 参数。
export function installProbe() {
  const history = { shifts: [], tasks: [], events: [], rpc: [], pushes: [], commits: [] };
  const support = Object.fromEntries(
    ['layout-shift', 'longtask', 'event'].map((type) => [
      type,
      PerformanceObserver.supportedEntryTypes.includes(type),
    ]),
  );
  let active;
  const stamp = () => performance.timeOrigin + performance.now();
  const observe = (type, sink, project) => {
    if (!support[type]) {
      return;
    }
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        sink.push(project(entry));
      }
    }).observe({ type, buffered: true, ...(type === 'event' ? { durationThreshold: 16 } : {}) });
  };
  observe('layout-shift', history.shifts, (e) => ({
    at: performance.timeOrigin + e.startTime,
    value: e.value,
    recentInput: e.hadRecentInput,
  }));
  observe('longtask', history.tasks, (e) => ({
    at: performance.timeOrigin + e.startTime,
    duration: e.duration,
  }));
  observe('event', history.events, (e) => ({
    at: performance.timeOrigin + e.startTime,
    name: e.name,
    duration: e.duration,
    interactionId: e.interactionId,
    inputDelay: e.processingStart - e.startTime,
    processing: e.processingEnd - e.processingStart,
  }));
  window.__r27gProfiler = (id, phase, actualDuration, baseDuration, startTime, commitTime) => {
    history.commits.push({
      id,
      phase,
      actualDuration,
      baseDuration,
      at: performance.timeOrigin + commitTime,
      start: performance.timeOrigin + startTime,
    });
  };
  // 运行内的请求指纹足以判重，避免把请求内容写进报告。
  const fingerprint = (value) => {
    let hash = 2166136261;
    for (const c of JSON.stringify(value ?? null)) {
      hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
    }
    return (hash >>> 0).toString(16);
  };
  const NativeSocket = window.WebSocket;
  window.WebSocket = class extends NativeSocket {
    constructor(...args) {
      super(...args);
      const pending = new Map();
      const nativeSend = this.send.bind(this);
      this.send = (data) => {
        try {
          const row = JSON.parse(data);
          if (row.jsonrpc === '2.0' && row.method) {
            const record = {
              at: stamp(),
              method: row.method,
              id: row.id,
              signature: fingerprint([row.method, row.params]),
              end: null,
            };
            pending.set(row.id, record);
            history.rpc.push(record);
          }
        } catch {
          /* 非 JSON 帧不参与 RPC 统计。 */
        }
        return nativeSend(data);
      };
      this.addEventListener('message', ({ data }) => {
        try {
          const row = JSON.parse(data);
          const request = pending.get(row.id);
          if (request) {
            request.end = stamp();
            request.failed = Boolean(row.error);
            pending.delete(row.id);
          } else if (row.jsonrpc !== '2.0') {
            history.pushes.push({ at: stamp(), type: row.type ?? 'unknown' });
          }
        } catch {
          /* 二进制及非 JSON 帧不参与统计。 */
        }
      });
    }
  };
  const visible = (node) => {
    if (!node?.isConnected || !node.getClientRects().length) {
      return false;
    }
    for (let parent = node; parent; parent = parent.parentElement) {
      const css = getComputedStyle(parent);
      if (parent.hidden || css.display === 'none' || css.visibility === 'hidden') {
        return false;
      }
    }
    return true;
  };
  const loadingSelector =
    '.ant-skeleton,.ant-spin-spinning,[aria-busy="true"],[data-wait-skeleton],[data-sidebar-placeholder]';
  const ids = new WeakMap();
  let nextId = 0;
  const identity = (node) => {
    if (!ids.has(node)) {
      ids.set(node, ++nextId);
    }
    return ids.get(node);
  };
  const choose = (selector) =>
    [...document.querySelectorAll(selector)]
      .filter(visible)
      .find((node) => node !== document.body) ??
    (selector.split(',').includes('body') && visible(document.body) ? document.body : undefined);
  const inheritedStyle = (root) => {
    let effectiveOpacity = 1;
    const ancestorTransforms = [];
    for (let parent = root; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      effectiveOpacity *= Number(style.opacity || 1);
      if (style.transform && style.transform !== 'none') {
        ancestorTransforms.push(style.transform);
      }
    }
    return { effectiveOpacity, ancestorTransforms };
  };
  const sample = () => {
    if (!active) {
      return;
    }
    if (!document.documentElement) {
      active.raf = requestAnimationFrame(sample);
      return;
    }
    const now = stamp();
    const root = choose(active.selector);
    const loading = [...document.querySelectorAll(loadingSelector)].filter(visible).length;
    const box = root?.getBoundingClientRect();
    const css = root && getComputedStyle(root);
    const { effectiveOpacity, ancestorTransforms } = inheritedStyle(root);
    const containers = [...document.querySelectorAll(active.containers)]
      .filter(visible)
      .map((node) => ({ id: identity(node), tag: node.tagName }));
    const animations = document
      .getAnimations()
      .filter((animation) => {
        const target = animation.effect?.target;
        return visible(target) && (target === root || target?.contains(root));
      })
      .map((animation) => ({
        target: animation.effect.target.tagName,
        properties: [...new Set(animation.effect.getKeyframes().flatMap(Object.keys))],
        playState: animation.playState,
      }));
    const frame = {
      at: now,
      dt: now - active.lastFrame,
      rootId: root ? identity(root) : null,
      box: box ? [box.x, box.y, box.width, box.height] : null,
      loading,
      containers,
      effectiveOpacity,
      ancestorTransforms,
      transitionProperty: css?.transitionProperty,
      opacity: css?.opacity,
      transform: css?.transform,
      animations,
      scheme: document.documentElement.dataset.scheme,
      background: getComputedStyle(document.documentElement).backgroundColor,
    };
    active.lastFrame = now;
    const shape = JSON.stringify([
      frame.containers,
      frame.box,
      frame.loading,
      frame.rootId,
      frame.opacity,
      frame.transform,
    ]);
    if (shape !== active.shape || animations.some((a) => a.playState === 'running')) {
      active.changed = now;
      active.shape = shape;
    }
    active.frames.push(frame);
    if (active.ready && root && box.width > 0 && box.height > 0) {
      if (root.textContent.trim() || root.querySelector('img,canvas,input,[contenteditable]')) {
        active.meaningful ??= now;
      }
      const lastShift = history.shifts.at(-1)?.at ?? 0;
      if (!loading && now - Math.max(active.changed, lastShift, active.readyAt) >= active.quietMs) {
        active.stable ??= now;
      } else {
        active.stable = null;
      }
    } else {
      active.stable = null;
    }
    active.raf = requestAnimationFrame(sample);
  };
  const statusReason = (last) => {
    if (!document.documentElement) {
      return 'waiting-dom';
    }
    if (!last?.rootId) {
      return 'missing-target';
    }
    if (last.loading) {
      return 'loading';
    }
    if (!active.meaningful) {
      return 'empty-content';
    }
    return active.stable ? 'stable' : 'changing';
  };
  window.__r27g = {
    support,
    start({
      selector = 'main,[data-main],[data-settings-scroll],#root,body',
      quietMs = 350,
      containers = '[data-settings-scroll] > div > *,[data-view="transcript"],[data-workbar],[contenteditable="true"],iframe,[data-retained-surface]',
    } = {}) {
      if (active) {
        this.stop();
      }
      const now = stamp();
      active = {
        selector,
        containers,
        quietMs,
        start: now,
        changed: now,
        lastFrame: now,
        ready: false,
        readyAt: now,
        frames: [],
        mutations: [],
        meaningful: null,
        stable: null,
      };
      active.observer = new MutationObserver((records) => {
        for (const record of records) {
          const containers = (nodes) =>
            [...nodes]
              .filter((n) => n.nodeType === 1)
              .flatMap((node) =>
                [node, ...node.querySelectorAll(active.containers)]
                  .filter((n) => n.matches(active.containers))
                  .map((n) => identity(n)),
              );
          const added = containers(record.addedNodes);
          const removed = containers(record.removedNodes);
          if (added.length || removed.length) {
            active.mutations.push({ at: stamp(), added, removed });
          }
        }
      });
      active.observer.observe(document, { childList: true, subtree: true });
      sample();
      return now;
    },
    ready() {
      if (active && !active.ready) {
        active.ready = true;
        active.readyAt = stamp();
      }
    },
    status() {
      if (!active) {
        return null;
      }
      const last = active.frames.at(-1);
      return {
        stable: active.stable,
        meaningful: active.meaningful,
        frames: active.frames.length,
        reason: statusReason(last),
        last,
      };
    },
    stop() {
      if (!active) {
        return null;
      }
      cancelAnimationFrame(active.raf);
      active.observer.disconnect();
      const end = stamp();
      const since = (rows) => rows.filter((r) => r.at >= active.start && r.at <= end);
      const commits = since(history.commits);
      const hot = new Map();
      for (const row of commits) {
        const item = hot.get(row.id) ?? { id: row.id, commits: 0, duration: 0 };
        item.commits += 1;
        item.duration += row.actualDuration;
        hot.set(row.id, item);
      }
      const intervals = [];
      let began;
      for (const frame of active.frames) {
        if (frame.loading) {
          began ??= frame.at;
        } else if (began !== undefined) {
          intervals.push({ duration: frame.at - began, ended: true });
          began = undefined;
        }
      }
      if (began !== undefined) {
        intervals.push({ duration: end - began, ended: false });
      }
      const shifts = since(history.shifts);
      const tasks = since(history.tasks);
      const output = {
        start: active.start,
        end,
        support,
        frames: active.frames,
        mutations: active.mutations,
        meaningfulMs: active.meaningful === null ? null : active.meaningful - active.start,
        stableMs: active.stable === null ? null : active.stable - active.start,
        shifts,
        cls: support['layout-shift']
          ? shifts.filter((r) => !r.recentInput).reduce((n, r) => n + r.value, 0)
          : null,
        allShiftSum: support['layout-shift'] ? shifts.reduce((n, r) => n + r.value, 0) : null,
        loading: intervals.map((r) => ({ ...r, flash: r.ended && r.duration < 150 })),
        longtasks: support.longtask ? tasks : null,
        tbtApproxMs: support.longtask
          ? tasks.reduce((n, r) => n + Math.max(0, r.duration - 50), 0)
          : null,
        events: support.event ? since(history.events) : null,
        rpc: since(history.rpc),
        pushes: since(history.pushes),
        profiler: commits.length
          ? {
              commits,
              top20: [...hot.values()].sort((a, b) => b.duration - a.duration).slice(0, 20),
            }
          : null,
        resources: performance
          .getEntriesByType('resource')
          .filter((r) => performance.timeOrigin + r.startTime >= active.start)
          .map((r) => ({
            path: new URL(r.name).pathname,
            type: r.initiatorType,
            start: performance.timeOrigin + r.startTime,
            duration: r.duration,
            transferSize: r.transferSize,
            decodedBodySize: r.decodedBodySize,
          })),
        images: [...document.images].filter(visible).map((img) => ({
          width: img.width,
          height: img.height,
          naturalWidth: img.naturalWidth,
          complete: img.complete,
          explicitSize: img.hasAttribute('width') && img.hasAttribute('height'),
        })),
      };
      active = null;
      return output;
    },
  };
}
