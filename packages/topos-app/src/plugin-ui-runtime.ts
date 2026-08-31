import * as React from 'react';
import * as ReactDom from 'react-dom';
import * as ReactClient from 'react-dom/client';
import * as JsxRuntime from 'react/jsx-runtime';
import * as JsxDevRuntime from 'react/jsx-dev-runtime';
import * as Antd from 'antd';
import { installSharedUiRuntime } from '@topos/ui-extension/shared-runtime';

let installed = false;

/** 懒加载一次公共依赖 Adapter；不把 App 的状态或 Context 暴露给插件。 */
export function ensurePluginUiRuntime(): void {
  if (installed) {
    return;
  }
  installSharedUiRuntime({
    react: { version: React.version, exports: React },
    'react/jsx-runtime': { version: React.version, exports: JsxRuntime },
    'react/jsx-dev-runtime': { version: React.version, exports: JsxDevRuntime },
    'react-dom': { version: ReactDom.version, exports: ReactDom },
    'react-dom/client': { version: ReactDom.version, exports: ReactClient },
    antd: { version: Antd.version, exports: Antd },
  });
  installed = true;
}
