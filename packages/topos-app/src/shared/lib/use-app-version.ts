import { useEffect, useState } from 'react';
import manifestText from '../../../../../package.json?raw';

/** 构建版本用于网页与开发环境；桌面环境优先显示实际安装版本。 */
export function useAppVersion(): string {
  const [version, setVersion] = useState(
    () => (JSON.parse(manifestText) as { version: string }).version,
  );
  useEffect(() => {
    let active = true;
    const app = (window as Window & { __TAURI__?: { app?: { getVersion(): Promise<string> } } })
      .__TAURI__?.app;
    void app?.getVersion().then(
      (value) => {
        if (active) {
          setVersion(value);
        }
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);
  return version;
}
