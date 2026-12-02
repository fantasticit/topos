export interface BackgroundResource {
  readonly id: string;
  readonly kind: 'none' | 'image' | 'video';
  readonly src?: string;
  readonly poster?: string;
  readonly playback: 'static' | 'dynamic';
  readonly visibility: number;
  readonly darkVisibility?: number;
  readonly blur: number;
  readonly contrastMode?: 'average';
  readonly focalPoint?: { readonly x: number; readonly y: number };
  readonly notice?: string;
}
const IMAGE = /^data:image\/(?:png|jpeg|gif|bmp|webp|svg\+xml);base64,/;
function localSource(source: unknown, video = false): source is string {
  return (
    typeof source === 'string' &&
    source.length <= 140 * 1024 * 1024 &&
    (video ? source.startsWith('data:video/mp4;base64,') : IMAGE.test(source))
  );
}
function validNotice(notice: unknown): boolean {
  return notice === undefined || (typeof notice === 'string' && notice.length <= 1000);
}
export function backgroundResourceOf(raw: unknown): BackgroundResource | null {
  if (!Array.isArray(raw)) {
    throw new Error('BACKGROUND_INVALID');
  }
  if (raw.length === 0) {
    return null;
  }
  const value = raw[0] as BackgroundResource;
  if (
    value === null ||
    typeof value !== 'object' ||
    typeof value.id !== 'string' ||
    !['none', 'image', 'video'].includes(value.kind) ||
    !['static', 'dynamic'].includes(value.playback) ||
    !Number.isFinite(value.visibility) ||
    value.visibility < 0 ||
    value.visibility > 100 ||
    !validDarkVisibility(value.darkVisibility) ||
    !validBlur(value.blur) ||
    !validFocalPoint(value.focalPoint) ||
    !validPresentation(value)
  ) {
    throw new Error('BACKGROUND_INVALID');
  }
  if (value.kind === 'image' && !localSource(value.src)) {
    throw new Error('BACKGROUND_INVALID');
  }
  if (value.kind === 'video' && (!localSource(value.src, true) || !localSource(value.poster))) {
    throw new Error('BACKGROUND_INVALID');
  }
  return value;
}

function validDarkVisibility(value: number | undefined): boolean {
  return value === undefined || (Number.isFinite(value) && value >= 0 && value <= 100);
}

function validBlur(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 20;
}

function validFocalPoint(value: BackgroundResource['focalPoint']): boolean {
  return (
    value === undefined ||
    (value !== null &&
      typeof value === 'object' &&
      [value.x, value.y].every((part) => Number.isFinite(part) && part >= 0 && part <= 1))
  );
}

function validContrastMode(value: unknown): boolean {
  return value === undefined || value === 'average';
}

function validPresentation(value: BackgroundResource): boolean {
  return validNotice(value.notice) && validContrastMode(value.contrastMode);
}
