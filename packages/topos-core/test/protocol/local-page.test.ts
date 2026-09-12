/**
 * 本机网页这条判据（`topos-preview-open-url` D2）。
 *
 * **它有两个消费者**：桌面宿主据它决定接不接管一次打开，界面据它决定一个地址能不能
 * 放进 `iframe`。因此它住在协议层，而这份用例守的是"两端会得到同一个答案"的那个答案。
 */
import { describe, expect, it } from 'vitest';

import { isLocalPageUrl, localPageOpen } from '@/protocol/local-page.js';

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

describe('认得出去开本机网页的那条命令', () => {
  it('四个平台的打开器都认得', () => {
    for (const command of [
      'open http://127.0.0.1:56417/',
      'xdg-open http://127.0.0.1:56417/',
      'start http://127.0.0.1:56417/',
      'Start-Process http://127.0.0.1:56417/',
    ]) {
      expect(localPageOpen(command)?.url).toBe('http://127.0.0.1:56417/');
    }
  });

  it('三种本机主机都算本机', () => {
    for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
      expect(localPageOpen(`open http://${host}:8080/x`)?.url).toBe(`http://${host}:8080/x`);
    }
  });

  /**
   * **不是本机就不接管。** 这一档不是"拦下来再放走"——它压根不进这条路，
   * 因此界面上一个字都不会多（spec 场景 3）。
   */
  it('不是本机地址一律不认', () => {
    for (const command of [
      'open http://127.0.0.2/',
      'open http://127.0.0.1.example.internal/',
      'open http://notlocalhost/',
    ]) {
      expect(localPageOpen(command)).toBeUndefined();
    }
  });

  /**
   * **串联命令不接管。** 接管意味着后半截不执行，而那是替用户做一个他没同意的决定
   * （design 的「已知口子」第一条）。
   */
  it('一条命令里串了别的东西就不认', () => {
    for (const command of [
      'open http://127.0.0.1:56417/ && rm -rf out',
      'open http://127.0.0.1:56417/; echo done',
      'open http://127.0.0.1:56417/ | tee log',
      'echo x && open http://127.0.0.1:56417/',
    ]) {
      expect(localPageOpen(command)).toBeUndefined();
    }
  });

  it('不是打开器的命令不认——哪怕参数正好是个本机地址', () => {
    for (const command of [
      'curl http://127.0.0.1:56417/',
      'python -m webbrowser http://127.0.0.1:56417/',
      'openssl s_client -connect http://127.0.0.1:56417/',
    ]) {
      expect(localPageOpen(command)).toBeUndefined();
    }
  });

  it('带引号、带参数、前后有空白都认得', () => {
    expect(localPageOpen('  open  "http://127.0.0.1:56417/?doc=a b"  ')?.url).toBe(
      'http://127.0.0.1:56417/?doc=a b',
    );
    expect(localPageOpen("open 'http://localhost:3000/'")?.url).toBe('http://localhost:3000/');
    expect(localPageOpen('Start-Process -FilePath http://127.0.0.1:5173/')?.url).toBe(
      'http://127.0.0.1:5173/',
    );
  });

  /**
   * **协议这道判据要落在"主机确实是本机"的地址上才有区分力。**
   *
   * `file:///tmp/x.html` 的 `hostname` 是空串，主机那道判据自己就拦下了它——拿它当
   * 判据的话，把协议整个不判也一条都不红（变异检验实测 M4 红 0 条）。真正只差协议这
   * 一道的是 `ws://127.0.0.1:1234` 这类：主机是本机，但它不是一个能放进 iframe 的网页。
   */
  it('主机是本机、协议不是 http 的一律不认', () => {
    for (const command of [
      'open ws://127.0.0.1:1234/',
      'open ftp://localhost/pub',
      'open file://localhost/tmp/x.html',
    ]) {
      expect(localPageOpen(command)).toBeUndefined();
    }
  });

  it('不是地址的参数不认', () => {
    expect(localPageOpen('open file:///tmp/x.html')).toBeUndefined();
    expect(localPageOpen('open /tmp/report.pdf')).toBeUndefined();
    expect(localPageOpen('open -a Safari')).toBeUndefined();
  });
});
