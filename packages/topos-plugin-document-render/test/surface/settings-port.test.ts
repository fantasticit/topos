/**
 * 配置页端口：四件事各走哪一个插件 control / 平台能力，答复经解码再交给界面。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  LIBREOFFICE_DOWNLOAD_URL,
  SETTINGS_READ_METHOD,
  SETTINGS_REDETECT_METHOD,
  SETTINGS_SAVE_METHOD,
} from '@/settings.js';
import { createSettingsPort } from '@/surface/settings-port.js';

function clientWith(answer: unknown) {
  return {
    call: vi.fn(async () => undefined),
    callControl: vi.fn(async () => answer),
  };
}

describe('配置页端口', () => {
  it('读 / 存 / 重新检测走本插件的三个 control，答复经解码（认不出的字段丢掉）', async () => {
    const client = clientWith({ executablePath: '/opt/lo/soffice', stray: 1 });
    const port = createSettingsPort(client as never);

    expect(await port.read()).toEqual({ executablePath: '/opt/lo/soffice' });
    await port.save(null);
    await port.redetect();

    expect(client.callControl.mock.calls).toEqual([
      [SETTINGS_READ_METHOD],
      [SETTINGS_SAVE_METHOD, { executablePath: null }],
      [SETTINGS_REDETECT_METHOD],
    ]);
  });

  it('下载页经平台能力 external.open 交给系统浏览器', async () => {
    const client = clientWith({});
    await createSettingsPort(client as never).openDownloadPage();

    expect(client.call).toHaveBeenCalledWith('external.open', { url: LIBREOFFICE_DOWNLOAD_URL });
  });
});
