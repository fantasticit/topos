type Invoke = (command: string, args?: unknown) => Promise<unknown>;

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
  root.dataset.translucency = 'none';
  let disposed = false;
  void invoke('native_material_status').then(
    (available) => {
      if (!disposed) {
        root.dataset.translucency = available === true ? 'native' : 'none';
      }
    },
    () => {
      if (!disposed) {
        root.dataset.translucency = 'none';
      }
    },
  );
  let lastSource: string | undefined;
  const sync = () => {
    const source = root.dataset.themeSource;
    if (source !== 'light' && source !== 'dark' && source !== 'system') {
      return;
    }
    if (source === lastSource) {
      return;
    }
    lastSource = source;
    void invoke('set_window_theme', { source }).catch(() => {
      lastSource = undefined;
    });
  };
  const observer = new MutationObserver(sync);
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme-source'] });
  sync();
  return () => {
    disposed = true;
    observer.disconnect();
    delete root.dataset.translucency;
  };
}
