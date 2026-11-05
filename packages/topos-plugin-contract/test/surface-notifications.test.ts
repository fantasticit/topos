import { expect, it } from 'vitest';
import { parseSurfacePlatformRequest } from '@/index.js';

it('通知只接收标题正文与空授权请求，拒绝混入开关或额外字段', () => {
  expect(
    parseSurfacePlatformRequest('notification.deliver', { title: '提醒', body: '' }),
  ).not.toBeNull();
  expect(parseSurfacePlatformRequest('notification.requestPermission', {})).not.toBeNull();
  for (const input of [
    { title: '', body: '内容' },
    { title: '提醒' },
    { title: '提醒', body: 1 },
    { title: '提醒', body: '', enabled: true },
  ]) {
    expect(parseSurfacePlatformRequest('notification.deliver', input)).toBeNull();
  }
  expect(
    parseSurfacePlatformRequest('notification.requestPermission', { enabled: true }),
  ).toBeNull();
});
