import { describe, expect, it } from 'vitest';

import { meetsMinimumVersion, parseSofficeVersion } from '@/version.js';

describe('parseSofficeVersion', () => {
  it('新旧两种版本号都解析得出', () => {
    // 版本号来自 TDF 发行包目录；按官网版本号构造命令前缀，非本机实测。
    // https://dev-builds.libreoffice.org/pre-releases/src/
    expect(parseSofficeVersion('LibreOffice 24.8.2.1\n')).toEqual({
      major: 24,
      minor: 8,
      text: '24.8.2.1',
    });
    expect(parseSofficeVersion('LibreOffice 7.6.4.1')).toEqual({
      major: 7,
      minor: 6,
      text: '7.6.4.1',
    });
  });

  it('版本行前有其他输出行时仍按行首识别', () => {
    expect(parseSofficeVersion('Warning: failed to read path\nLibreOffice 24.8.2.1\n')).toEqual({
      major: 24,
      minor: 8,
      text: '24.8.2.1',
    });
    expect(parseSofficeVersion('Not LibreOffice 24.8.2.1')).toBeUndefined();
  });

  it('识别本机 LibreOfficeDev alpha 输出并保留预发布身份', () => {
    // 2026-10-17 本机 `soffice --version` 原样输出；Codex runtime 内置 LibreOfficeDev。
    const output = 'LibreOfficeDev 26.8.0.0.alpha0 2c87e51eeaa2b413ff4ae097b2705eea1995d8e5\n';
    expect(parseSofficeVersion(output)).toEqual({
      major: 26,
      minor: 8,
      text: '26.8.0.0.alpha0',
      kind: 'development',
    });
  });

  it('衍生版不能套用 LibreOffice 的最低版本门槛', () => {
    // Collabora 样本来自其项目 issue 的 LOKit version，非本机 `soffice --version`。
    // https://github.com/CollaboraOnline/online/issues/15053
    expect(parseSofficeVersion('Collabora Office 26.04.0.1')).toBeUndefined();
    // 产品名与版本据 Apache 官方 4.1.17 公告构造；非本机 `soffice --version`。
    // https://openoffice.apache.org/blog/announcing-apache-openoffice-4-1-17.html
    expect(parseSofficeVersion('Apache OpenOffice 4.1.17')).toBeUndefined();
  });

  it('识别预发布后缀但不把同版本线的 beta 当作正式版', () => {
    // 版本号来自 TDF 预发布源码目录；命令输出形式据版本号构造，非本机实测。
    // https://dev-builds.libreoffice.org/pre-releases/src/
    const beta = parseSofficeVersion('LibreOffice 26.2.0.0.beta1');
    expect(beta).toEqual({ major: 26, minor: 2, text: '26.2.0.0.beta1', kind: 'prerelease' });
    expect(meetsMinimumVersion(beta!)).toBe(false);
  });

  it('认不出时答 undefined，不猜', () => {
    expect(parseSofficeVersion('')).toBeUndefined();
    expect(parseSofficeVersion('soffice: command not found')).toBeUndefined();
  });
});

describe('meetsMinimumVersion', () => {
  it('门槛是 TDF 仍在维护的最老主线（26.2）：26.2 及以上可用，25.8 与发行版自带的 7.x 不可用', () => {
    expect(meetsMinimumVersion({ major: 26, minor: 2, text: '26.2' })).toBe(true);
    expect(meetsMinimumVersion({ major: 26, minor: 8, text: '26.8' })).toBe(true);
    expect(meetsMinimumVersion({ major: 25, minor: 8, text: '25.8' })).toBe(false);
    expect(meetsMinimumVersion({ major: 7, minor: 6, text: '7.6' })).toBe(false);
  });
});
