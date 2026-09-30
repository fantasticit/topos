import { ToposHost as RuntimeToposHost, type HostOptions } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';

import { TEST_PLUGIN_CATALOG } from './capability-fixture.js';

/** 需要随仓插件行为的纵向用例统一从真实 manifest 夹具装配宿主。 */
export class ToposHost extends RuntimeToposHost {
  constructor(options: HostOptions) {
    super(options);
    installPluginCatalog(this, TEST_PLUGIN_CATALOG);
  }
}
