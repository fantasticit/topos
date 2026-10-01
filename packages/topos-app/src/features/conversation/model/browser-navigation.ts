export type BrowserAddressError = 'empty' | 'invalid' | 'unsupported';

export type BrowserAddressResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly error: BrowserAddressError };

export interface BrowserNavigation {
  readonly entries: readonly string[];
  readonly index: number;
  readonly revision: number;
  readonly canBack: boolean;
  readonly canForward: boolean;
}

const LOOPBACK_WITHOUT_SCHEME = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:[/?#]|$)/iu;
const EXPLICIT_SCHEME = /^[a-z][a-z\d+.-]*:\/\//iu;
const NON_HTTP_SCHEME_WITHOUT_AUTHORITY = /^(?:about|blob|data|file|javascript|mailto):/iu;

export function normalizeBrowserAddress(value: string): BrowserAddressResult {
  const address = value.trim();
  if (address === '') {
    return { ok: false, error: 'empty' };
  }
  let candidate = address;
  if (LOOPBACK_WITHOUT_SCHEME.test(address)) {
    candidate = `http://${address}`;
  } else if (!EXPLICIT_SCHEME.test(address) && !NON_HTTP_SCHEME_WITHOUT_AUTHORITY.test(address)) {
    candidate = `https://${address}`;
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { ok: false, error: 'unsupported' };
    }
    return { ok: true, url: url.href };
  } catch {
    return { ok: false, error: 'invalid' };
  }
}

function navigationOf(
  entries: readonly string[],
  index: number,
  revision: number,
): BrowserNavigation {
  return {
    entries,
    index,
    revision,
    canBack: index > 0,
    canForward: index >= 0 && index < entries.length - 1,
  };
}

export function createBrowserNavigation(): BrowserNavigation {
  return navigationOf([], -1, 0);
}

export function browserUrlOf(state: BrowserNavigation): string | null {
  return state.entries[state.index] ?? null;
}

export function navigateBrowser(state: BrowserNavigation, url: string): BrowserNavigation {
  if (browserUrlOf(state) === url) {
    return navigationOf(state.entries, state.index, state.revision + 1);
  }
  const entries = [...state.entries.slice(0, state.index + 1), url];
  return navigationOf(entries, entries.length - 1, state.revision + 1);
}

export function moveBrowserNavigation(state: BrowserNavigation, offset: -1 | 1): BrowserNavigation {
  const index = Math.min(Math.max(state.index + offset, 0), state.entries.length - 1);
  if (index === state.index || index < 0) {
    return state;
  }
  return navigationOf(state.entries, index, state.revision + 1);
}

export function reloadBrowser(state: BrowserNavigation): BrowserNavigation {
  if (browserUrlOf(state) === null) {
    return state;
  }
  return navigationOf(state.entries, state.index, state.revision + 1);
}
