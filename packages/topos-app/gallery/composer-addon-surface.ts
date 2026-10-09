/**
 * 整壳预览里那个合成输入框工具条浮层的界面正文（`?composerAddon=1`）。
 *
 * **走真的 `@topos/plugin-ui-api` 客户端**，而不是手写握手：焦点在这张界面里按 Esc 时，
 * 收起浮层靠的是客户端统一转发的 `surface.dismiss`——手写协议的夹具量不到这一条。
 */
import { connectPluginSurface } from '@topos/plugin-ui-api';

void connectPluginSurface('fixture-meter').then((client) =>
  client.report({ progress: 0.4, label: '合成计量，40%', height: 72 }),
);
