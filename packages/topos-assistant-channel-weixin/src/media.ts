import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type {
  ConnectorAdapterContext,
  ConnectorAttachment,
  Credential,
  SendTarget,
} from '@topos/plugin-assistant-channels';
import { BASE_URL, objectOf, request } from './http.js';

const CDN_BASE_URL = 'https://novac2c.cdn.weixin.qq.com/c2c';
const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

export async function receiveAttachments(
  items: readonly unknown[],
  context: ConnectorAdapterContext | undefined,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<ConnectorAttachment[]> {
  if (context === undefined) {
    return [];
  }
  const attachments: ConnectorAttachment[] = [];
  for (const raw of items.slice(0, 10)) {
    const decoded = await decodeItem(raw, fetcher, signal).catch(() => undefined);
    if (decoded === undefined) {
      continue;
    }
    const stored = await context.media.put(decoded.bytes);
    attachments.push({
      locator: stored.locator,
      bytes: stored.bytes,
      mediaType: decoded.mediaType,
      ...(decoded.name === undefined ? {} : { name: decoded.name }),
    });
  }
  return attachments;
}

export async function outboundItems(
  credential: Credential,
  target: SendTarget,
  attachments: readonly ConnectorAttachment[],
  context: ConnectorAdapterContext | undefined,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<Record<string, unknown>[]> {
  if (attachments.length === 0) {
    return [];
  }
  if (context === undefined) {
    throw new Error('连接器媒体存储尚未配置。');
  }
  const items: Record<string, unknown>[] = [];
  for (const attachment of attachments) {
    const bytes = await context.media.get(attachment.locator);
    requireMediaSize(bytes.byteLength);
    const uploaded = await upload(
      credential,
      target.sender,
      bytes,
      mediaKindOf(attachment.mediaType),
      fetcher,
      signal,
    );
    items.push(messageItemOf(attachment, bytes.byteLength, uploaded));
  }
  return items;
}

interface DecodedMedia {
  bytes: Uint8Array;
  mediaType: string;
  name?: string;
}

async function decodeItem(
  raw: unknown,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<DecodedMedia | undefined> {
  const item = objectOf(raw);
  const type = Number(item.type);
  const body = mediaBodyOf(type, item);
  if (![2, 3, 4, 5].includes(type)) {
    return undefined;
  }
  const media = objectOf(body.media);
  const fullUrl = typeof media.full_url === 'string' ? media.full_url : undefined;
  const encrypted = typeof media.encrypt_query_param === 'string' ? media.encrypt_query_param : '';
  const url = trustedCdnUrl(
    fullUrl ?? `${CDN_BASE_URL}/download?encrypted_query_param=${encodeURIComponent(encrypted)}`,
  );
  const response = await fetcher(url, { signal, redirect: 'error' });
  if (!response.ok) {
    throw new Error('微信附件下载失败。');
  }
  requireContentLength(response.headers.get('content-length'));
  const downloaded = new Uint8Array(await response.arrayBuffer());
  requireMediaSize(downloaded.byteLength);
  const key = aesKeyOf(type, body, media);
  const bytes = key === undefined ? downloaded : decrypt(downloaded, key);
  requireMediaSize(bytes.byteLength);
  return {
    bytes,
    mediaType: mediaTypeOf(type, bytes, body),
    ...nameOf(type, body, bytes),
  };
}

function mediaBodyOf(type: number, item: Record<string, unknown>): Record<string, unknown> {
  const fields: Record<number, unknown> = {
    2: item.image_item,
    3: item.voice_item,
    4: item.file_item,
    5: item.video_item,
  };
  return objectOf(fields[type]);
}

function nameOf(type: number, body: Record<string, unknown>, bytes: Uint8Array): { name?: string } {
  if (typeof body.file_name === 'string' && body.file_name !== '') {
    return { name: body.file_name };
  }
  const names: Record<number, string> = {
    2: `微信图片.${extensionOf(bytes)}`,
    3: '微信语音.silk',
    5: '微信视频.mp4',
  };
  return names[type] === undefined ? {} : { name: names[type] };
}

function aesKeyOf(
  type: number,
  body: Record<string, unknown>,
  media: Record<string, unknown>,
): Uint8Array | undefined {
  if (type === 2 && typeof body.aeskey === 'string' && /^[a-f\d]{32}$/i.test(body.aeskey)) {
    return Buffer.from(body.aeskey, 'hex');
  }
  if (typeof media.aes_key !== 'string' || media.aes_key === '') {
    return undefined;
  }
  const decoded = Buffer.from(media.aes_key, 'base64');
  if (decoded.byteLength === 16) {
    return decoded;
  }
  if (decoded.byteLength === 32 && /^[a-f\d]{32}$/i.test(decoded.toString('ascii'))) {
    return Buffer.from(decoded.toString('ascii'), 'hex');
  }
  throw new Error('微信附件加密信息无效。');
}

function decrypt(bytes: Uint8Array, key: Uint8Array): Uint8Array {
  const decipher = createDecipheriv('aes-128-ecb', key, null);
  return Buffer.concat([decipher.update(bytes), decipher.final()]);
}

function encrypt(bytes: Uint8Array, key: Uint8Array): Uint8Array {
  const cipher = createCipheriv('aes-128-ecb', key, null);
  return Buffer.concat([cipher.update(bytes), cipher.final()]);
}

interface UploadedMedia {
  keyHex: string;
  encryptedParam: string;
  encryptedBytes: number;
}

async function upload(
  credential: Credential,
  recipient: string,
  bytes: Uint8Array,
  kind: 1 | 2 | 3,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<UploadedMedia> {
  const key = randomBytes(16);
  const keyHex = key.toString('hex');
  const fileKey = randomBytes(16).toString('hex');
  const encryptedBody = encrypt(bytes, key);
  const uploadInfo = await request(
    fetcher,
    credential.baseUrl ?? BASE_URL,
    'ilink/bot/getuploadurl',
    signal,
    {
      filekey: fileKey,
      media_type: kind,
      to_user_id: recipient,
      rawsize: bytes.byteLength,
      rawfilemd5: createHash('md5').update(bytes).digest('hex'),
      filesize: encryptedBody.byteLength,
      no_need_thumb: true,
      aeskey: keyHex,
    },
    credential.token,
  );
  const uploadUrl = uploadUrlOf(uploadInfo, fileKey);
  const response = await fetcher(uploadUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: encryptedBody,
    redirect: 'error',
    signal,
  });
  const encryptedParam = response.headers.get('x-encrypted-param');
  if (!response.ok || encryptedParam === null || encryptedParam === '') {
    throw new Error('微信附件上传失败。');
  }
  return { keyHex, encryptedParam, encryptedBytes: encryptedBody.byteLength };
}

function uploadUrlOf(info: Record<string, unknown>, fileKey: string): string {
  if (typeof info.upload_full_url === 'string' && info.upload_full_url !== '') {
    return trustedCdnUrl(info.upload_full_url);
  }
  if (typeof info.upload_param !== 'string' || info.upload_param === '') {
    throw new Error('微信没有返回附件上传地址。');
  }
  return trustedCdnUrl(
    `${CDN_BASE_URL}/upload?encrypted_query_param=${encodeURIComponent(info.upload_param)}&filekey=${encodeURIComponent(fileKey)}`,
  );
}

function messageItemOf(
  attachment: ConnectorAttachment,
  bytes: number,
  uploaded: UploadedMedia,
): Record<string, unknown> {
  const media = {
    encrypt_query_param: uploaded.encryptedParam,
    aes_key: Buffer.from(uploaded.keyHex).toString('base64'),
    encrypt_type: 1,
  };
  if (attachment.mediaType.startsWith('image/')) {
    return { type: 2, image_item: { media, mid_size: uploaded.encryptedBytes } };
  }
  if (attachment.mediaType.startsWith('video/')) {
    return { type: 5, video_item: { media, video_size: uploaded.encryptedBytes } };
  }
  return {
    type: 4,
    file_item: { media, file_name: attachment.name ?? '附件', len: String(bytes) },
  };
}

function mediaKindOf(mediaType: string): 1 | 2 | 3 {
  if (mediaType.startsWith('image/')) {
    return 1;
  }
  return mediaType.startsWith('video/') ? 2 : 3;
}

function mediaTypeOf(type: number, bytes: Uint8Array, body: Record<string, unknown>): string {
  if (type === 2) {
    return imageMediaTypeOf(bytes);
  }
  if (type === 3) {
    return 'audio/silk';
  }
  if (type === 5) {
    return 'video/mp4';
  }
  return fileMediaTypeOf(typeof body.file_name === 'string' ? body.file_name : '');
}

function imageMediaTypeOf(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (String.fromCharCode(...bytes.slice(0, 4)) === 'GIF8') {
    return 'image/gif';
  }
  if (String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') {
    return 'image/webp';
  }
  return 'application/octet-stream';
}

function extensionOf(bytes: Uint8Array): string {
  const type = imageMediaTypeOf(bytes);
  return type === 'image/jpeg' ? 'jpg' : (type.split('/')[1] ?? 'bin');
}

function fileMediaTypeOf(name: string): string {
  const extension = name.split('.').at(-1)?.toLowerCase();
  const known: Record<string, string> = {
    pdf: 'application/pdf',
    txt: 'text/plain',
    md: 'text/markdown',
    json: 'application/json',
    csv: 'text/csv',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  };
  return known[extension ?? ''] ?? 'application/octet-stream';
}

function trustedCdnUrl(raw: string): string {
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' ||
    (url.hostname !== 'novac2c.cdn.weixin.qq.com' &&
      !url.hostname.endsWith('.cdn.weixin.qq.com')) ||
    url.username !== '' ||
    url.password !== '' ||
    (url.port !== '' && url.port !== '443')
  ) {
    throw new Error('微信附件地址未通过校验。');
  }
  return url.toString();
}

function requireContentLength(raw: string | null): void {
  if (raw !== null && Number(raw) > MAX_MEDIA_BYTES) {
    throw new Error('微信附件超过接收上限。');
  }
}

function requireMediaSize(bytes: number): void {
  if (bytes > MAX_MEDIA_BYTES) {
    throw new Error('微信附件超过大小上限。');
  }
}
