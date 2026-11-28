export const AVATAR_PRESETS = [
  {
    id: 'preset:meyli',
    name: '梅莉',
    src: new URL('../../assets/meyli-avatar-128.png', import.meta.url).href,
  },
  {
    id: 'preset:xiaoda',
    name: '小搭',
    src: new URL('../../assets/xiaoda-avatar.png', import.meta.url).href,
  },
  {
    id: 'preset:xiaoda-dark',
    name: '小搭 · 深色',
    src: new URL('../../assets/xiaoda-avatar-dark.png', import.meta.url).href,
  },
];
export const avatarSource = (value: string | undefined) =>
  AVATAR_PRESETS.find((one) => one.id === value)?.src ?? value;
