import { expect, it } from 'vitest';
import {
  credentialReason,
  credentialPaths,
  runtimeCriticalReason,
} from '@/scope/runtime-access.js';

it('服务凭据文件不能进入模型读取或写入路径', () => {
  expect(credentialReason('/data', '/data/secrets.json')).toBeDefined();
  expect(runtimeCriticalReason('/data', '/data/secrets.json')).toBeDefined();
  expect(credentialPaths('/data')).toContain('/data/secrets.json');
});
