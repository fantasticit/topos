/**
 * 本机网页这条判据（`topos-preview-open-url` D2）。
 *
 * **它有两个消费者**：桌面宿主据它决定接不接管一次打开，界面据它决定一个地址能不能
 * 放进 `iframe`。因此它住在协议层，而这份用例守的是"两端会得到同一个答案"的那个答案。
 */
import { describe, expect, it } from 'vitest';

import { isLocalPageUrl } from '@/protocol/local-page.js';

describe('本机网页地址', () => {
  it('三种本机主机都算', () => {
    for (const url of [
      'http://127.0.0.1:56417/?doc=a',
      'http://localhost:3000/',
      'http://[::1]:8080/x',
      'https://localhost/secure',
    ]) {
      expect(isLocalPageUrl(url)).toBe(true);
    }
  });

  /**
   * **前缀相同但不是本机的那一档**。按字符串前缀判会把它认成本机——这是这道判据
   * 唯一真正危险的错法：一个外部地址被放进 iframe，还带着本机那一档的脚本权限。
   */
  it('前缀像本机但主机不是的一律不算', () => {
    for (const url of [
      'http://127.0.0.1.example.internal/',
      'http://localhost.attacker.invalid/',
      'http://notlocalhost/',
      // 回环网段里的另一个地址：**判的是主机名相等，不是"像不像本机"**。
      'http://127.0.0.2/',
    ]) {
      expect(isLocalPageUrl(url)).toBe(false);
    }
  });

  it('主机是本机但协议不是网页的不算', () => {
    for (const url of ['ws://127.0.0.1:1234/', 'ftp://localhost/pub', 'file://localhost/tmp/x']) {
      expect(isLocalPageUrl(url)).toBe(false);
    }
  });

  it('根本不是地址的不算，且不抛', () => {
    for (const value of ['', '  ', '/tmp/report.pdf', 'open -a Safari', 'http://']) {
      expect(isLocalPageUrl(value)).toBe(false);
    }
  });
});
