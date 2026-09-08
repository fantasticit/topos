import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
/** 基于官方 v1.0.16，关闭非 GET 重试的随包组件；构建步骤见 tools/build-tencent-meeting.mjs。 */
export const MEETING_VERSION = '1.0.16-topos.1';
export function meetingRelease(platform: string = process.platform, arch: string = process.arch) {
  const binaries: Record<string, string> = {
    'darwin-arm64': 'tmeet-macOS-AppleSilicon',
    'darwin-x64': 'tmeet-macOS-Intel',
    'win32-x64': 'tmeet-Windows-x86_64.exe',
    'linux-x64': 'tmeet-Linux-x86_64',
    'linux-arm64': 'tmeet-Linux-ARM64',
  };
  const binary = binaries[`${platform}-${arch}`];
  if (!binary) {
    throw new Error('腾讯会议连接器暂不支持当前系统架构。');
  }
  const manifest = JSON.parse(
    readFileSync(new URL('../../../assets/tencent-meeting/build.json', import.meta.url), 'utf8'),
  ) as { archiveSha256: string; binaries: Record<string, string> };
  return { binary, checksum: manifest.archiveSha256, binaryChecksum: manifest.binaries[binary] };
}

export function meetingArchive(): string {
  return fileURLToPath(
    new URL(`../../../assets/tencent-meeting/tmeet-${MEETING_VERSION}.tgz`, import.meta.url),
  );
}
