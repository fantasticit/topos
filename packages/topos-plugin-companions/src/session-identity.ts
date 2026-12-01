import { avatarImage } from './avatar-image.js';
import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import type { Companion } from './types.js';
const assetPath = '../assets/meyli-session.png';
const image = `data:image/png;base64,${readFileSync(new URL(assetPath, import.meta.url)).toString('base64')}`;
export function avatarOf(one: Companion) {
  if (one.avatar) {
    return avatarImage(one.avatar);
  }
  return one.builtin ? image : undefined;
}
export function identityOf(one: Companion) {
  return {
    name: one.productIdentity ? '梅莉' : one.name,
    messageAction: {
      pluginId: '@topos/plugin-companions',
      method: 'companions.comment',
      title: '评论',
      input: { companionId: one.id },
    },
    avatar: avatarOf(one),
    settings: {
      pluginId: '@topos/plugin-companions',
      surfaceId: 'companions-home',
      title: one.productIdentity ? '梅莉设置' : '专家资料',
      input: { view: 'profile', companionId: one.id },
    },
  };
}
