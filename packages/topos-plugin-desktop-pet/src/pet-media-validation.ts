import sharp from 'sharp';

export function expectWebm(bytes: Uint8Array, label: string): void {
  if (
    bytes.byteLength < 4 ||
    bytes[0] !== 0x1a ||
    bytes[1] !== 0x45 ||
    bytes[2] !== 0xdf ||
    bytes[3] !== 0xa3
  ) {
    throw new Error(`${label} 不是有效的 WebM 容器。`);
  }
}

export async function expectDecodableWebp(
  bytes: Uint8Array,
  expectedWidth: number,
  expectedHeight: number,
  label: string,
): Promise<void> {
  try {
    const decoded = await sharp(Buffer.from(bytes)).raw().toBuffer({ resolveWithObject: true });
    if (decoded.info.width !== expectedWidth || decoded.info.height !== expectedHeight) {
      throw new Error(
        `${label} 解码尺寸应为 ${String(expectedWidth)}×${String(expectedHeight)}，实际为 ${String(decoded.info.width)}×${String(decoded.info.height)}。`,
      );
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(`${label} 解码尺寸`)) {
      throw error;
    }
    throw new Error(`${label} 无法解码为 WebP。`, { cause: error });
  }
}

function assertCompleteWebpChunks(bytes: Buffer, label: string): void {
  let offset = 12;
  let hasImagePayload = false;
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const end = offset + 8 + size;
    if (end > bytes.length) {
      throw new Error(`${label} 包含截断的 WebP 数据块。`);
    }
    if (type === 'VP8 ') {
      const frame = offset + 8;
      const partitionSize =
        (bytes[frame]! >> 5) | (bytes[frame + 1]! << 3) | (bytes[frame + 2]! << 11);
      hasImagePayload ||=
        size >= 10 &&
        (bytes[frame]! & 1) === 0 &&
        bytes[frame + 3] === 0x9d &&
        bytes[frame + 4] === 0x01 &&
        bytes[frame + 5] === 0x2a &&
        partitionSize > 0 &&
        10 + partitionSize < size;
    } else if (type === 'VP8L') {
      const frame = offset + 8;
      hasImagePayload ||=
        size > 10 && bytes[frame] === 0x2f && ((bytes.readUInt32LE(frame + 1) >>> 29) & 0x7) === 0;
    }
    offset = end + (size % 2);
  }
  if (offset !== bytes.length || !hasImagePayload) {
    throw new Error(`${label} 缺少完整的 WebP 图像数据。`);
  }
}

export function expectWebpSize(
  input: Uint8Array,
  expectedWidth: number,
  expectedHeight: number,
  label: string,
): void {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (
    bytes.length < 30 ||
    bytes.toString('ascii', 0, 4) !== 'RIFF' ||
    bytes.toString('ascii', 8, 12) !== 'WEBP' ||
    bytes.readUInt32LE(4) + 8 !== bytes.length
  ) {
    throw new Error(`${label} 不是完整的 WebP 文件。`);
  }
  assertCompleteWebpChunks(bytes, label);
  const chunk = bytes.toString('ascii', 12, 16);
  let width: number;
  let height: number;
  if (chunk === 'VP8X') {
    width = bytes.readUIntLE(24, 3) + 1;
    height = bytes.readUIntLE(27, 3) + 1;
  } else if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
    const bits = bytes.readUInt32LE(21);
    width = (bits & 0x3fff) + 1;
    height = ((bits >>> 14) & 0x3fff) + 1;
  } else if (
    chunk === 'VP8 ' &&
    bytes.length >= 30 &&
    bytes[23] === 0x9d &&
    bytes[24] === 0x01 &&
    bytes[25] === 0x2a
  ) {
    width = bytes.readUInt16LE(26) & 0x3fff;
    height = bytes.readUInt16LE(28) & 0x3fff;
  } else {
    throw new Error(`${label} 使用了无效的 WebP 位流。`);
  }
  if (width !== expectedWidth || height !== expectedHeight) {
    throw new Error(
      `${label} 尺寸应为 ${String(expectedWidth)}×${String(expectedHeight)}，实际为 ${String(width)}×${String(height)}。`,
    );
  }
}
