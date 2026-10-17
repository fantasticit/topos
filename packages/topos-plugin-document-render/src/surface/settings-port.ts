/**
 * 配置页对外的四件事：读配置与状态、存路径、重新检测、打开官方下载页。界面只认这个端口，用例换成替身即可。
 */
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import {
  LIBREOFFICE_DOWNLOAD_URL,
  SETTINGS_READ_METHOD,
  SETTINGS_REDETECT_METHOD,
  SETTINGS_SAVE_METHOD,
  settingsResultOf,
  type DocumentRenderSettingsSaveResult,
  type DocumentRenderSettingsView,
} from '../settings.js';

export interface DocumentRenderSettingsPort {
  read(): Promise<DocumentRenderSettingsView>;
  save(executablePath: string | null): Promise<DocumentRenderSettingsSaveResult>;
  /** 丢掉探测缓存后重读状态。 */
  redetect(): Promise<DocumentRenderSettingsView>;
  /** 系统浏览器打开下载页（平台能力 `external.open`）。 */
  openDownloadPage(): Promise<void>;
}

export function createSettingsPort(
  client: Pick<PluginSurfaceClient, 'call' | 'callControl'>,
): DocumentRenderSettingsPort {
  return {
    read: async () => settingsResultOf(await client.callControl(SETTINGS_READ_METHOD)),
    save: async (executablePath) =>
      settingsResultOf(await client.callControl(SETTINGS_SAVE_METHOD, { executablePath })),
    redetect: async () => settingsResultOf(await client.callControl(SETTINGS_REDETECT_METHOD)),
    openDownloadPage: async () => {
      await client.call('external.open', { url: LIBREOFFICE_DOWNLOAD_URL });
    },
  };
}
