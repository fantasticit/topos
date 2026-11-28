import { readFileSync } from 'node:fs';
import { fail, text } from './validation.js';

const presets = new Map<string, string>(
  [
    ['meyli', '../assets/meyli-avatar-128.png'],
    ['xiaoda', '../assets/xiaoda-avatar.png'],
    ['xiaoda-dark', '../assets/xiaoda-avatar-dark.png'],
  ].map(([id, path]) => [
    `preset:${id}`,
    `data:image/png;base64,${readFileSync(new URL(path!, import.meta.url)).toString('base64')}`,
  ]),
);

export const avatarImage = (value: string) => presets.get(value) ?? value;

/** 只接收内置资源键或有大小上限的本机位图，不接受网络地址与脚本图像。 */
export function imageParam(params: Record<string, unknown>) {
  const value = text(params, 'avatar', 131072);
  if (presets.has(value)) {
    return value;
  }
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(value);
  if (!match) {
    return fail('INVALID_PARAMS', '请选择有效的 PNG、JPEG 或 WebP 头像。');
  }
  const bytes = Buffer.from(match[2]!, 'base64');
  const signatures: Record<string, boolean> = {
    png: bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    jpeg: bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
    webp: bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
  };
  if (bytes.length > 96000 || !signatures[match[1]!] || bytes.toString('base64') !== match[2]) {
    fail('INVALID_PARAMS', '头像格式或大小不受支持，请重新选择图片。');
  }
  return value;
}
