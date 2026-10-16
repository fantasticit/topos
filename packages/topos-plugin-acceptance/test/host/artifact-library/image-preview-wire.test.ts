/**
 * **Wire**：图片缩略图提供方真的接在生产组合根上，`library.thumbnail` 真的通到它。
 *
 * 本仓真出现过「有实现、有用例、有导出，全仓零调用者」，`preview.seam` 本身就是那个
 * 形状的又一个实例——接缝与 `thumbnail` 那一格早就在，一个提供方都没有。所以这一份
 * 从 `createDesktopHost` 起，走真实的对象库与真实的 RPC 分派，不搭任何替身。
 */
import { deflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { createDesktopHost } from '@/main.js';
import { dispatchControl } from '@/control.js';
import { ToposHost } from '@/host.js';
import { decodePng } from '@topos/document-render';
import { THUMBNAIL_MAX_EDGE, THUMBNAIL_PASSTHROUGH_BYTES } from '@/image-preview.js';

import { disposeTestHost, tempHome } from '@host-test/support.js';
import {
  artifactControlRequest,
  artifactPluginContributions,
  installArtifactPluginCatalog,
  publishDelivered,
} from '../../fixtures/artifact-host.js';

function chunk(type: string, body: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'ascii');
  return Buffer.concat([head, Buffer.from(body), Buffer.alloc(4)]);
}

/**
 * 一张**照片那样的**大 PNG：底子是渐变，每像素叠一点噪声。
 *
 * 两条都要成立，这个测才有区分力：**原图必须真的超过原样透传那道线**（否则测的不是
 * 缩放那条路），而**缩下来之后要真的小一个量级**——后者靠的正是重采样把噪声平掉，
 * 与真实截图的行为一致。纯噪声图不行：那种图缩完仍然压不动，量级差来自像素数而不是
 * 这条路本身。
 */
function photoPng(width: number, height: number): Uint8Array {
  let seed = 0x1234567;
  const next = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) % 61;
  };
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * (stride + 1) + 1 + x * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        raw[at + channel] = (x * 3 + y * 5 + channel * 40 + next() - 30) & 0xff;
      }
      raw[at + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', new Uint8Array(deflateSync(raw))),
      chunk('IEND', new Uint8Array(0)),
    ]),
  );
}

describe('桌面宿主的图片缩略图装配', () => {
  it('缺省就接着图片提供方，大 PNG 经接缝缩到长边上限之内', async () => {
    const home = await tempHome();
    const host = createDesktopHost({ home, userId: 'local' });
    try {
      const source = photoPng(1600, 1000);
      expect(source.byteLength).toBeGreaterThan(THUMBNAIL_PASSTHROUGH_BYTES);
      const stored = await host.process.blobs.put(source);

      const outcome = await host.process.preview.preview({
        kind: 'image',
        mediaType: 'image/png',
        name: 'shot.png',
        bytes: stored.bytes,
        digest: 'e'.repeat(64),
        locator: stored.locator,
      });

      expect(outcome.provider).toBe('image-thumbnail@1');
      const locator = outcome.preview?.thumbnail;
      expect(locator).toBeDefined();
      expect(locator).not.toBe(stored.locator);
      const thumbnail = await host.process.blobs.get(locator!);
      const decoded = decodePng(thumbnail)!;
      expect(Math.max(decoded.width, decoded.height)).toBe(THUMBNAIL_MAX_EDGE);
      // 这一条才是这一屏存在的理由：进 webview 的字节比原图小一个量级以上。
      expect(thumbnail.byteLength * 10).toBeLessThan(source.byteLength);
    } finally {
      await disposeTestHost(host, home);
    }
  });

  it('不是图片的产物不进这个提供方', async () => {
    const home = await tempHome();
    const host = createDesktopHost({ home, userId: 'local' });
    try {
      const outcome = await host.process.preview.preview({
        kind: 'code',
        mediaType: 'application/zip',
        name: 'bundle.zip',
        bytes: 10,
        digest: 'f'.repeat(64),
        locator: 'blob://zip',
      });

      expect(outcome.provider).not.toBe('image-thumbnail@1');
    } finally {
      /*
       * **临时目录交给 `disposeTestHost` 删，这里不许抢在它前面。**
       *
       * 它的顺序是「先等审计写入落定 → 再 dispose → 最后释放目录」（`support.ts`）。
       * 抢先 `rm` 掉 home，审计的 `cleanupExpired` 就写在一个已经不存在的目录上、
       * 当场 reject，`waitForAuditCleanup` 于是抛 `测试审计清理失败`。
       *
       * 这条在普通 `vitest run` 下时序侥幸没撞上，**只在 `--coverage`（更慢）时红**——
       * 而推送门禁跑的正是 `test:coverage`。
       */
      await disposeTestHost(host, home);
    }
  });

  it('`library.thumbnail` 一路通到提供方；不是图片的产物答「没有这一档」', async () => {
    const home = await tempHome();
    const host = new ToposHost({
      home,
      homedir: home,
      env: {},
      pluginContributions: await artifactPluginContributions(),
    });
    installArtifactPluginCatalog(host);
    try {
      await host.createWorkspace('ws', 'ws');
      // 小图走原样透传：这一条同时证明取件口回的就是那份内容本身。
      const image = photoPng(40, 24);
      const shot = await publishDelivered(host, 'ws', 'shot.png', {
        content: image,
        mediaType: 'image/png',
      });
      const notes = await publishDelivered(host, 'ws', 'notes.txt');

      const ofImage = await dispatchControl(
        host,
        artifactControlRequest(0, 'library.thumbnail', { workspaceId: 'ws', id: shot.id }),
      );
      const ofText = await dispatchControl(
        host,
        artifactControlRequest(1, 'library.thumbnail', { workspaceId: 'ws', id: notes.id }),
      );

      expect(ofImage).toMatchObject({
        result: {
          state: 'ready',
          mediaType: 'image/png',
          bytes: Buffer.from(image).toString('base64'),
        },
      });
      expect(ofText).toMatchObject({ result: { state: 'none' } });
    } finally {
      await disposeTestHost(host, home);
    }
  });
});
