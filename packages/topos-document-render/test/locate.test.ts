import { describe, expect, it } from 'vitest';

import { locateSoffice, type LocateInput } from '@/locate.js';

function inputWith(executables: readonly string[], patch: Partial<LocateInput> = {}): LocateInput {
  const present = new Set(executables);
  return {
    platform: 'darwin',
    env: { PATH: '/usr/bin:/bin' },
    homedir: '/Users/someone',
    isExecutable: (file) => present.has(file),
    listDir: () => [],
    ...patch,
  };
}

const MAC_APP = '/Applications/LibreOffice.app/Contents/MacOS/soffice';

describe('locateSoffice', () => {
  it('显式配置优先于一切，且给了就只认它', () => {
    const result = locateSoffice(
      inputWith(['/custom/soffice', MAC_APP], { configuredPath: '/custom/soffice' }),
    );
    expect(result).toEqual({ kind: 'found', executable: '/custom/soffice', source: 'configured' });
  });

  it('显式配置无效时答「配置的路径无效」，不回退到标准落点', () => {
    const result = locateSoffice(inputWith([MAC_APP], { configuredPath: '/missing/soffice' }));
    expect(result).toEqual({ kind: 'configured-invalid', path: '/missing/soffice' });
  });

  it('相对路径一律拒绝，不回退', () => {
    expect(
      locateSoffice(inputWith([MAC_APP, 'bin/soffice'], { configuredPath: 'bin/soffice' })),
    ).toEqual({
      kind: 'configured-invalid',
      path: 'bin/soffice',
      relative: true,
    });
  });

  it('空白配置视同未配置', () => {
    expect(locateSoffice(inputWith([MAC_APP], { configuredPath: '   ' }))).toEqual({
      kind: 'found',
      executable: MAC_APP,
      source: 'standard',
    });
  });

  it('macOS：标准落点先于 PATH，用户目录下的 .app 也认', () => {
    expect(locateSoffice(inputWith([MAC_APP, '/usr/bin/soffice'])).kind === 'found').toBe(true);
    expect(locateSoffice(inputWith([MAC_APP, '/usr/bin/soffice']))).toMatchObject({
      executable: MAC_APP,
    });
    expect(
      locateSoffice(
        inputWith(['/Users/someone/Applications/LibreOffice.app/Contents/MacOS/soffice']),
      ),
    ).toMatchObject({ source: 'standard' });
  });

  it('PATH 之外补查 Homebrew 目录（壳从 Finder 起时 PATH 里没有它）', () => {
    expect(locateSoffice(inputWith(['/opt/homebrew/bin/soffice']))).toEqual({
      kind: 'found',
      executable: '/opt/homebrew/bin/soffice',
      source: 'path',
    });
  });

  it('Linux：发行版落点 → /opt 下最新的官方包 → snap → PATH 上的 libreoffice', () => {
    const linux = (present: readonly string[]) =>
      locateSoffice(
        inputWith(present, {
          platform: 'linux',
          listDir: () => ['libreoffice7.6', 'libreoffice24.8', 'other'],
        }),
      );
    expect(linux(['/usr/lib/libreoffice/program/soffice', '/snap/bin/libreoffice'])).toMatchObject({
      executable: '/usr/lib/libreoffice/program/soffice',
    });
    expect(
      linux(['/opt/libreoffice7.6/program/soffice', '/opt/libreoffice24.8/program/soffice']),
    ).toMatchObject({ executable: '/opt/libreoffice24.8/program/soffice' });
    expect(linux(['/usr/bin/libreoffice'])).toMatchObject({
      executable: '/usr/bin/libreoffice',
      source: 'path',
    });
  });

  it('Windows：Program Files 下控制台入口 soffice.com 先于 soffice.exe', () => {
    const root = 'C:\\Program Files';
    const result = locateSoffice(
      inputWith(
        [
          `${root}\\LibreOffice\\program\\soffice.exe`,
          `${root}\\LibreOffice\\program\\soffice.com`,
        ],
        {
          platform: 'win32',
          env: { ProgramFiles: root, Path: 'C:\\Windows' },
        },
      ),
    );
    expect(result).toEqual({
      kind: 'found',
      executable: `${root}\\LibreOffice\\program\\soffice.com`,
      source: 'standard',
    });
  });

  it('哪里都没有时答 not-found', () => {
    expect(locateSoffice(inputWith([]))).toEqual({ kind: 'not-found' });
  });
});
