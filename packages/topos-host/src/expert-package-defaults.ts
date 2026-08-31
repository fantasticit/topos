import type { ExpertPackageDefaults } from '@topos/core';
import type { ToposHost } from './host.js';
import { kernelPluginCapabilitiesOf } from './kernel-plugins.js';

/** 宿主只选择基础只读工具；插件声明可选工具，最终仍由实际工具表过滤。 */
// command-tool-name: 非数据用法——这是可移植白名单的规范名称，Windows 在工具装配时统一翻译。
export const EXPERT_PACKAGE_DEFAULTS: ExpertPackageDefaults = Object.freeze({
  tools: Object.freeze(['Read', 'Glob', 'Grep', 'Bash']),
});
export function expertPackageDefaultsOf(host: ToposHost): ExpertPackageDefaults {
  return {
    ...EXPERT_PACKAGE_DEFAULTS,
    optionalTools: [
      ...new Set(
        kernelPluginCapabilitiesOf(host).flatMap(
          (one) => one.contribution.expertOptionalTools ?? [],
        ),
      ),
    ],
  };
}
