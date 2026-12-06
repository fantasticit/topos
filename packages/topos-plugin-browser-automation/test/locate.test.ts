import { describe, expect, it } from 'vitest';
import { browserNameOf, locateBrowser, type LocateInput } from '@/locate.js';

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MAC_CHROMIUM = '/Applications/Chromium.app/Contents/MacOS/Chromium';

function input(present: readonly string[], extra: Partial<LocateInput> = {}): LocateInput {
  return {
    platform: 'darwin',
    env: {},
    homedir: '/Users/someone',
    isExecutable: (file) => present.includes(file),
    ...extra,
  };
}

describe('定位本机浏览器', () => {
  it('显式配置给了就只认它：可用即用，不可用不改用别处，相对路径一律拒绝', () => {
    expect(
      locateBrowser(input([MAC_CHROME, '/opt/b/chrome'], { configuredPath: ' /opt/b/chrome ' })),
    ).toEqual({
      kind: 'found',
      executable: '/opt/b/chrome',
      source: 'configured',
    });
    expect(locateBrowser(input([MAC_CHROME], { configuredPath: '/opt/missing' }))).toEqual({
      kind: 'configured-invalid',
      path: '/opt/missing',
    });
    expect(locateBrowser(input([MAC_CHROME], { configuredPath: 'chrome' }))).toEqual({
      kind: 'configured-invalid',
      path: 'chrome',
      relative: true,
    });
  });

  it('留空时按标准落点 → PATH 的顺序找，macOS 先 Chrome 后 Chromium，也找用户目录下的应用', () => {
    expect(
      locateBrowser(input([MAC_CHROMIUM, MAC_CHROME], { configuredPath: '  ' })),
    ).toMatchObject({
      executable: MAC_CHROME,
      source: 'standard',
    });
    expect(locateBrowser(input([MAC_CHROMIUM]))).toMatchObject({ executable: MAC_CHROMIUM });
    const home = '/Users/someone/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    expect(locateBrowser(input([home]))).toMatchObject({ executable: home, source: 'standard' });
    expect(
      locateBrowser(input(['/opt/homebrew/bin/chromium'], { env: { PATH: '/usr/bin' } })),
    ).toEqual({ kind: 'found', executable: '/opt/homebrew/bin/chromium', source: 'path' });
    expect(locateBrowser(input([], { env: { PATH: '/usr/bin' } }))).toEqual({ kind: 'not-found' });
  });

  it('Windows 按 ProgramFiles 两处拼 Chrome 安装位置，其次 PATH 上的 chrome.exe', () => {
    const windows = (present: readonly string[]) =>
      input(present, {
        platform: 'win32',
        env: {
          ProgramFiles: 'C:\\Program Files',
          'ProgramFiles(x86)': 'C:\\Program Files (x86)',
          Path: 'D:\\tools;',
        },
      });
    const x86 = 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe';
    expect(locateBrowser(windows([x86]))).toMatchObject({ executable: x86, source: 'standard' });
    expect(locateBrowser(windows(['D:\\tools\\chrome.exe']))).toMatchObject({ source: 'path' });
    expect(locateBrowser({ ...windows([]), configuredPath: 'C:\\Apps\\chrome.exe' })).toMatchObject(
      { kind: 'configured-invalid' },
    );
  });

  it('macOS 没有 Chrome / Chromium 时依次认 Edge、Brave；Chrome 在时仍优先 Chrome', () => {
    const edge = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';
    const brave = '/Users/someone/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
    expect(locateBrowser(input([brave, edge]))).toEqual({
      kind: 'found',
      executable: edge,
      source: 'standard',
    });
    expect(locateBrowser(input([brave]))).toMatchObject({ executable: brave, source: 'standard' });
    expect(locateBrowser(input([edge, MAC_CHROME]))).toMatchObject({ executable: MAC_CHROME });
  });

  it('Windows 认 ProgramFiles 与用户级安装目录下的 Edge、Brave', () => {
    const windows = (present: readonly string[]) =>
      input(present, {
        platform: 'win32',
        env: {
          ProgramFiles: 'C:\\Program Files',
          'ProgramFiles(x86)': 'C:\\Program Files (x86)',
          LOCALAPPDATA: 'C:\\Users\\someone\\AppData\\Local',
        },
      });
    const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
    const brave =
      'C:\\Users\\someone\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
    expect(locateBrowser(windows([edge]))).toMatchObject({ executable: edge, source: 'standard' });
    expect(locateBrowser(windows([brave]))).toMatchObject({
      executable: brave,
      source: 'standard',
    });
    expect(locateBrowser(windows([brave, edge]))).toMatchObject({ executable: edge });
  });

  it('Linux 先查标准路径再查 PATH 上的常见名', () => {
    const linux = (present: readonly string[]) =>
      input(present, { platform: 'linux', env: { PATH: '/snap/bin' } });
    expect(locateBrowser(linux(['/usr/bin/chromium']))).toMatchObject({ source: 'standard' });
    expect(locateBrowser(linux(['/snap/bin/chromium-browser']))).toMatchObject({
      executable: '/snap/bin/chromium-browser',
      source: 'path',
    });
  });

  it('浏览器名按路径认，认不出用文件名', () => {
    expect(browserNameOf(MAC_CHROME)).toBe('Google Chrome');
    expect(browserNameOf(MAC_CHROMIUM)).toBe('Chromium');
    expect(browserNameOf('C:\\Apps\\Other\\browser.exe')).toBe('browser');
    expect(browserNameOf('C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe')).toBe(
      'Microsoft Edge',
    );
    expect(
      browserNameOf('C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
    ).toBe('Brave');
  });
});
