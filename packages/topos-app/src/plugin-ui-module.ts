import { awaitPluginLoad } from './plugin-load-cancellation.js';
import type { UiDisposer, UiModule } from '@topos/ui-extension';

function strings(value: unknown, field: string): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`插件界面 ${field} 声明无效。`);
  }
  return value as string[];
}

export function pluginUiModuleOf(value: unknown, owner: string): UiModule {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('activateUi' in value) ||
    typeof value.activateUi !== 'function'
  ) {
    throw new Error('插件界面入口必须显式导出 activateUi。');
  }
  const record = value as Record<string, unknown>;
  if (record.owner !== undefined && record.owner !== owner) {
    throw new Error('插件界面 owner 与已批准的插件身份不一致。');
  }
  if (record.connect !== undefined && typeof record.connect !== 'function') {
    throw new Error('插件界面 connect 声明无效。');
  }
  const styles = strings(record.styles, 'styles');
  if (styles?.some((path) => !validStylePath(path))) {
    throw new Error('插件界面样式必须是包内的相对 CSS 资源。');
  }
  return {
    ...record,
    owner,
    activateUi: value.activateUi as UiModule['activateUi'],
    styles,
    configurationNamespaces: strings(record.configurationNamespaces, 'configurationNamespaces'),
  } as UiModule;
}

function validStylePath(path: string): boolean {
  return (
    path.endsWith('.css') &&
    !/[\\:#?]/u.test(path) &&
    path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

export async function loadPluginStyles(
  urls: readonly string[],
  load: (url: string, signal?: AbortSignal) => Promise<UiDisposer>,
  signal?: AbortSignal,
): Promise<UiDisposer> {
  const disposers: UiDisposer[] = [];
  const dispose = (): void => {
    const errors: unknown[] = [];
    for (const off of disposers.splice(0).reverse()) {
      try {
        off();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, '插件样式清理失败。');
    }
  };
  try {
    for (const url of urls) {
      // eslint-disable-next-line no-await-in-loop -- 样式级联顺序遵循模块声明。
      const pending = load(url, signal);
      disposers.push(
        await (signal === undefined ? pending : awaitPluginLoad(pending, signal, (off) => off())),
      );
    }
    return dispose;
  } catch (error) {
    try {
      dispose();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], '插件样式加载及清理失败。');
    }
    throw error;
  }
}

export function loadPluginStylesheet(url: string, signal?: AbortSignal): Promise<UiDisposer> {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    const abort = (): void => {
      link.remove();
      reject(new Error('插件界面加载已取消。'));
    };
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
    link.rel = 'stylesheet';
    link.href = url;
    link.onload = () => {
      signal?.removeEventListener('abort', abort);
      link.onload = null;
      link.onerror = null;
      resolve(() => link.remove());
    };
    link.onerror = () => {
      signal?.removeEventListener('abort', abort);
      link.remove();
      reject(new Error('插件样式资源未能加载。请检查插件内容后重试。'));
    };
    document.head.append(link);
  });
}
