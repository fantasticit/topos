/** 官方 v1.0.93 发布资产的 SHA-256；升级时必须重新核对官方发行记录。 */
export const LARK_VERSION = '1.0.93';
export const LARK_CHECKSUMS: Readonly<Record<string, string>> = {
  'lark-cli-1.0.93-darwin-amd64.tar.gz':
    'bf37861ce5b5fb10c093ffd8b7305f2a80349280cf32563267c29f81cb864e53',
  'lark-cli-1.0.93-darwin-arm64.tar.gz':
    'eaa09754925c00a6858e91518a49ab8e0a24bd4178e4698a7b185046b8ea24e2',
  'lark-cli-1.0.93-linux-amd64.tar.gz':
    '10031849a1884bf9165cb01de47102b4847fba81bb9eb76f4168125ea9746c51',
  'lark-cli-1.0.93-linux-arm64.tar.gz':
    '800832bb84b0bf74579f49de3219b2ea8b9e72049c5a3ed239680e4cbc31474c',
  'lark-cli-1.0.93-linux-riscv64.tar.gz':
    'fd7fd87674e8dda2d0e380a2e2ea83f91136d06bb7e8b5b0acbea93a5e830405',
  'lark-cli-1.0.93-windows-amd64.zip':
    '18e9320e378a0eefdb3b7004e0c6d42f48da85ae196d2bf5e89e4299ae7674d7',
  'lark-cli-1.0.93-windows-arm64.zip':
    '3739889cab8d938bbe2015032cd3e8de82ba0608b01e6b3ce3740f999199b4fb',
};
export function larkRelease(platform: string = process.platform, arch: string = process.arch) {
  const os = ({ darwin: 'darwin', win32: 'windows', linux: 'linux' } as Record<string, string>)[
    platform
  ];
  const cpu = ({ x64: 'amd64', arm64: 'arm64', riscv64: 'riscv64' } as Record<string, string>)[
    arch
  ];
  const name = `lark-cli-${LARK_VERSION}-${os}-${cpu}${platform === 'win32' ? '.zip' : '.tar.gz'}`;
  const checksum = LARK_CHECKSUMS[name];
  if (!checksum) {
    throw new Error('飞书连接器暂不支持当前系统架构。');
  }
  return {
    name,
    checksum,
    binary: platform === 'win32' ? 'lark-cli.exe' : 'lark-cli',
    url: `https://github.com/larksuite/cli/releases/download/v${LARK_VERSION}/${name}`,
  };
}
