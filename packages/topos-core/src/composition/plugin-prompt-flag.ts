/**
 * 插件的提示词标志：`plugin.` + 净化过的插件 id。
 *
 * 它原先住在旧内核轨的注册面（`kernel-plugin-contrib.ts`）里；那条轨随 design §23.1
 * 整块删除，这一个纯函数是两个组合根与各插件包都要用的稳定出口，因此单独留下。
 */
import { sanitizePluginId } from '../prompt/section.js';

/**
 * 把插件 id 净化成一个**合法的提示词标志**。
 *
 * `prompt/section.ts` 的 `FLAG_CONDITION` 是 `/^(!?)([A-Za-z_][A-Za-z0-9_.]*)$/`
 * ——只认字母、数字、下划线、点。而插件 id 是 npm 包名：`topos-plugin-weather`
 * 带连字符，`@acme/thing` 还带 `@` 与 `/`。因此**不能**直接用 id 当标志，
 * 也不能用 `plugin:<id>` 那种写法（冒号先挂，连字符再挂，`INVALID_CONDITION`）。
 *
 * **不改那条正则**：它是 core 自己的节也在用的共享解析器，为插件放宽它，等于让
 * 一条只影响插件的需求去动所有节的语法。
 *
 * 映射必须**可预测**：这个标志要由插件作者亲手写进自己节的 `when:`，所以不能带哈希、
 * 不能带序号——作者算不出来的名字等于没有名字。
 *
 * | 插件 id                | 标志                          |
 * | ---------------------- | ----------------------------- |
 * | `topos-plugin-weather` | `plugin.topos_plugin_weather` |
 * | `@acme/thing`          | `plugin.acme_thing`           |
 *
 * 第二行**没有**前导下划线，那是刻意的：同一个净化结果还要拼成节 id 的前缀
 * （`<净化>.<节名>`），而节 id 的正则首字符不许是下划线。规则的完整论证写在
 * `prompt/section.ts` 的 `sanitizePluginId` 上，这里只是它的一个消费者。
 *
 * **代价是可能撞车**：`@acme/thing`、`acme-thing`、`acme_thing` 三种写法映射到同一个
 * 标志。撞车的处置不在这里，在装配那一层。
 *
 * **一个字母数字都不剩的 id 当场抛 `PromptError`**（`INVALID_PLUGIN_ID`），不返回
 * `plugin.`：那个标志会被所有此类插件共用，等于这道闸不存在。
 */
export function pluginPromptFlag(pluginId: string): string {
  return `plugin.${sanitizePluginId(pluginId)}`;
}
