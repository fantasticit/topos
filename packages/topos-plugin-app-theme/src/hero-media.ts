export interface HeroMedia {
  readonly mediaType: string;
  readonly extension: string;
}

const HERO_SIGNATURES: readonly (HeroMedia & {
  readonly at: number;
  readonly bytes: readonly number[];
})[] = [
  { mediaType: 'image/png', extension: '.png', at: 0, bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mediaType: 'image/jpeg', extension: '.jpg', at: 0, bytes: [0xff, 0xd8, 0xff] },
  { mediaType: 'image/gif', extension: '.gif', at: 0, bytes: [0x47, 0x49, 0x46, 0x38] },
  { mediaType: 'image/bmp', extension: '.bmp', at: 0, bytes: [0x42, 0x4d] },
  { mediaType: 'image/webp', extension: '.webp', at: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
];

/** 主题主视觉按内容识别媒体类型；未知内容不根据文件名猜测。 */
export function heroMediaTypeOf(bytes: Uint8Array): string | undefined {
  return heroMediaOf(bytes)?.mediaType;
}

/** 媒体类型与盘上扩展名的唯一映射。 */
export function heroMediaOf(bytes: Uint8Array): HeroMedia | undefined {
  const matched = HERO_SIGNATURES.find((signature) =>
    signature.bytes.every((byte, index) => bytes[signature.at + index] === byte),
  );
  return matched === undefined
    ? undefined
    : { mediaType: matched.mediaType, extension: matched.extension };
}

export function heroMediaForType(mediaType: string): HeroMedia | undefined {
  const normalized = mediaType === 'image/jpg' ? 'image/jpeg' : mediaType.toLowerCase();
  const matched = HERO_SIGNATURES.find((candidate) => candidate.mediaType === normalized);
  return matched === undefined
    ? undefined
    : { mediaType: matched.mediaType, extension: matched.extension };
}

export function heroMediaForExtension(extension: string): HeroMedia | undefined {
  const normalized = extension.toLowerCase() === '.jpeg' ? '.jpg' : extension.toLowerCase();
  const matched = HERO_SIGNATURES.find((candidate) => candidate.extension === normalized);
  return matched === undefined
    ? undefined
    : { mediaType: matched.mediaType, extension: matched.extension };
}
