/**
 * 状态话的长度：配置路径再长，整句也不超过就绪自报的上限；截短保留开头与文件名。
 */
import { describe, expect, it } from 'vitest';

import {
  configUnreadableStatus,
  configuredInvalidStatus,
  elidePath,
  STATUS_MESSAGE_LIMIT,
} from '@/status.js';

const LONG_DIR = `/opt/${'very-long-directory-name/'.repeat(30)}program`;

function messageOf(status: ReturnType<typeof configuredInvalidStatus>): string {
  return status.available ? '' : status.message;
}

describe('状态话不超过上限', () => {
  it('路径过长 → 整句不超过上限，保留路径开头与文件名', () => {
    const message = messageOf(configuredInvalidStatus(`${LONG_DIR}/soffice`));

    expect(message.length).toBeLessThanOrEqual(STATUS_MESSAGE_LIMIT);
    expect(message).toContain('/opt/very-long-directory-name/');
    expect(message).toContain('…/soffice');
  });

  it('路径不长 → 原样放进去', () => {
    expect(messageOf(configuredInvalidStatus('/opt/lo/program/soffice'))).toContain(
      '/opt/lo/program/soffice',
    );
  });

  it('配置文件读不出来、数据根很深 → 同样不超过上限', () => {
    const status = configUnreadableStatus(`${LONG_DIR}/config.json`, 'EACCES');

    expect(messageOf(status).length).toBeLessThanOrEqual(STATUS_MESSAGE_LIMIT);
  });

  it('文件名本身就放不下 → 保留末尾', () => {
    const elided = elidePath(`/a/${'x'.repeat(50)}`, 10);

    expect(elided.length).toBe(10);
    expect(elided.startsWith('…')).toBe(true);
    expect(elided.endsWith('xxxx')).toBe(true);
  });
});
