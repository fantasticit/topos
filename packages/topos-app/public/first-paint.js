/*
 * 首帧预涂：**在浏览器画出第一个像素之前，把配色档写到根节点上。**
 *
 * ## 为什么是这里、而且是这种形态
 *
 * 样式表里的缺省是亮色档（`tokens.css` 的 `--background`），而界面真正用哪一档要等
 * 宿主首轮拉取回话——那几百毫秒里屏幕上是一整副亮色外壳，随后整个换成暗色。用户原话：
 * 「先是白的，再是黑的」。
 *
 * 要赶在第一帧之前，就只能是 `<head>` 里一条**同步的经典脚本**：模块脚本一律延后，
 * 浏览器完全可以先画一帧再去跑它，而那恰好是要消掉的那一帧。
 *
 * **不能写成内联脚本**：桌面壳的 `script-src` 只有 `'self'`（`tauri.conf.json`），
 * 内联脚本在打包后的应用里会被 CSP 直接拦掉，开发服上却一切正常——一个只在正式包里
 * 复现的失效。独立文件走 `'self'`，两边一致。
 *
 * ## 它读的那一份不是真相
 *
 * 只是上一次的绘制结果。宿主首轮拉取一到就无条件覆盖（`use-appearance-sync.ts`）。
 * 读不出来、读出来不认识，一律**一个字都不写**，让样式表里的缺省生效——也就是今天
 * 的行为。逻辑与口径见 `src/app/bootstrap/first-paint.ts`，键在那里也有一份，
 * 两者由 `test/app/bootstrap/first-paint-boot.test.ts` 逐字比对看着。
 */
(function () {
  try {
    const raw = localStorage.getItem('topos.first-paint.v2');
    if (raw === null) {
      return;
    }
    const hint = JSON.parse(raw);
    if (hint === null || (hint.scheme !== 'light' && hint.scheme !== 'dark')) {
      return;
    }
    document.documentElement.dataset.scheme = hint.scheme;
  } catch (error) {
    // 存储关着、内容损坏、配额异常——一律当作没记过。这里不许抛：抛出去就是白屏。
    void error;
  }
})();
