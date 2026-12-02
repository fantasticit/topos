type Invoke = (command: string, args?: unknown) => Promise<unknown>;

const MATERIAL_STATUS_TIMEOUT_MS = 2_000;

interface NativeMaterialGlobals {
  readonly __TAURI__?: { readonly core?: { readonly invoke?: Invoke } };
  readonly __TAURI_INTERNALS__?: { readonly invoke?: Invoke };
}

function nativeInvoke(win: Window): Invoke | undefined {
  const globals = win as Window & NativeMaterialGlobals;
  return globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
}

export function connectNativeMaterial(win: Window): () => void {
  const invoke = nativeInvoke(win);
  if (invoke === undefined) {
    return () => undefined;
  }
  const root = win.document.documentElement;
  root.dataset.translucency = 'pending';
  let disposed = false;
  let settled = false;
  const finish = (available: boolean) => {
    if (disposed || settled) {
      return;
    }
    settled = true;
    win.clearTimeout(timeout);
    root.dataset.translucency = available ? 'native' : 'none';
  };
  // 本机命令通常立即返回；桥接悬挂时也必须结束设置页的能力读取。
  const timeout = win.setTimeout(() => finish(false), MATERIAL_STATUS_TIMEOUT_MS);
  try {
    void invoke('native_material_status').then(
      (available) => finish(available === true),
      () => finish(false),
    );
  } catch {
    finish(false);
  }
  let lastSource: string | undefined;
  let pendingSource: string | undefined;
  let sending = false;
  const flush = async () => {
    if (sending) {
      return;
    }
    sending = true;
    try {
      while (!disposed && pendingSource !== undefined) {
        const source = pendingSource;
        pendingSource = undefined;
        try {
          await invoke('set_window_theme', { source });
          lastSource = source;
        } catch {
          lastSource = undefined;
        }
        if (pendingSource === lastSource) {
          pendingSource = undefined;
        }
      }
    } finally {
      sending = false;
    }
  };
  const sync = () => {
    // 跟随系统时保留原生继承，否则 macOS 应用级强制外观会反过来污染系统媒体查询。
    // 显式偏好只消费有效档位，材质与正文不再各自解释 light/dark。
    const source = root.dataset.themeSource === 'system' ? 'system' : root.dataset.scheme;
    if (source !== 'light' && source !== 'dark' && source !== 'system') {
      return;
    }
    if (!sending && source === lastSource) {
      return;
    }
    pendingSource = source;
    void flush();
  };
  const observer = new MutationObserver(sync);
  observer.observe(root, {
    attributes: true,
    attributeFilter: ['data-scheme', 'data-theme-source'],
  });
  sync();
  return () => {
    disposed = true;
    win.clearTimeout(timeout);
    observer.disconnect();
    delete root.dataset.translucency;
  };
}
