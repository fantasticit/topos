import { useEffect, useState } from 'react';

import styles from '@/shared/ui/sidebar.module.css';

interface DesktopAppGlobals {
  readonly __TAURI__?: { readonly app?: { readonly getVersion: () => Promise<string> } };
}

export function SidebarVersion() {
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    const app = (window as Window & DesktopAppGlobals).__TAURI__?.app;
    if (app === undefined) {
      return;
    }

    let active = true;
    void app.getVersion().then(
      (value) => {
        if (active) {
          setVersion(value);
        }
      },
      () => {
        // 桌面壳在版本不可用时仍可正常使用。
      },
    );
    return () => {
      active = false;
    };
  }, []);

  if (!version) {
    return null;
  }
  const label = `v${version}`;
  return (
    <span className={styles.version} data-app-version={version} title={label}>
      {label}
    </span>
  );
}
