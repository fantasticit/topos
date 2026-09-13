/**
 * **认得出"这条命令是去开一个本机网页的"**（`topos-preview-open-url` D2）。
 *
 * 判据分两半：地址那一道在 `@topos/core/protocol`（界面也读它），命令这一道只有宿主用，
 * 因此住在这里。两个方向的认错后果不对称——少认一条，网页照旧从系统浏览器弹出来
 * （今天的样子）；多认一条，一条用户本来要执行的命令被吞掉，而模型收到"已经打开了"。
 */
import { describe, expect, it } from 'vitest';

import { localPageOpen } from '@/local-page-open.js';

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

  it('打开器写成系统绝对路径时仍会接管', () => {
    expect(localPageOpen('/usr/bin/open http://127.0.0.1:56417/')?.url).toBe(
      'http://127.0.0.1:56417/',
    );
    expect(localPageOpen('/usr/bin/xdg-open http://localhost:8080/')?.url).toBe(
      'http://localhost:8080/',
    );
  });

  it('任意目录下的同名程序不冒充系统打开器', () => {
    expect(localPageOpen('/tmp/open http://127.0.0.1:56417/')).toBeUndefined();
    expect(localPageOpen('/opt/tools/xdg-open http://localhost:8080/')).toBeUndefined();
    expect(localPageOpen('/usr/bin/XDG-OPEN http://localhost:8080/')).toBeUndefined();
    expect(localPageOpen('\\usr\\bin\\open http://localhost:8080/')).toBeUndefined();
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
