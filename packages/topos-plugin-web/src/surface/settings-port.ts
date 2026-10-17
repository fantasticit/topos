/**
 * 配置页对外的三件事：读设置与状态、保存两节、恢复默认搜索服务。界面只认这个端口，用例换成替身即可。
 */
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import {
  WEB_SETTINGS_READ_METHOD,
  WEB_SETTINGS_RESET_PROVIDER_METHOD,
  WEB_SETTINGS_SAVE_METHOD,
  webSettingsResultOf,
  type WebSettingsForm,
  type WebSettingsSaveResult,
} from '../settings-contract.js';

export interface WebSettingsPort {
  read(): Promise<WebSettingsSaveResult>;
  save(form: WebSettingsForm): Promise<WebSettingsSaveResult>;
  resetProvider(): Promise<WebSettingsSaveResult>;
}

export function createWebSettingsPort(
  client: Pick<PluginSurfaceClient, 'callControl'>,
): WebSettingsPort {
  return {
    read: async () => webSettingsResultOf(await client.callControl(WEB_SETTINGS_READ_METHOD)),
    save: async (form) =>
      webSettingsResultOf(
        await client.callControl(WEB_SETTINGS_SAVE_METHOD, { ...form, noProxy: [...form.noProxy] }),
      ),
    resetProvider: async () =>
      webSettingsResultOf(await client.callControl(WEB_SETTINGS_RESET_PROVIDER_METHOD)),
  };
}
