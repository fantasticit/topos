import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { createExternalPluginLifecycle } from './plugin-lifecycle.js';
import {
  EXTERNAL_SESSION_INPUT_ID,
  EXTERNAL_SESSION_PROJECTION_ID,
  externalSessionInputContribution,
  externalSessionProjection,
} from './node/session-input/index.js';
import {
  createExternalProfileCheckContributions,
  EXTERNAL_PROFILE_CHECK_SERVICE,
} from './node/profile-check-control.js';
import { EXTERNAL_READINESS_METHOD, externalReadinessControl } from './readiness.js';
import {
  createExternalEngineQuotaControl,
  EXTERNAL_ENGINE_QUOTA_METHODS,
} from './quota/engine-quota-control.js';

/** 用户作用域运行时的生命周期标识，与清单 `declares.lifecycles` 一致。 */
export const LOCAL_ENGINES_LIFECYCLE = 'local-engines-runtime';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const lifecycle = createExternalPluginLifecycle();
    // Codex 列模型先用该用户常驻 app-server 上的目录（P2-6），没有才起一次性检查进程。
    const profileCheck = createExternalProfileCheckContributions((engine) =>
      lifecycle.currentControlRuntime()?.readHostedEngineModels(engine),
    );
    registrar.register('lifecycle', LOCAL_ENGINES_LIFECYCLE, lifecycle.contribution);
    registrar.register(
      'session-input',
      EXTERNAL_SESSION_INPUT_ID,
      externalSessionInputContribution(lifecycle.currentSessionInputs),
    );
    registrar.register(
      'session-projection',
      EXTERNAL_SESSION_PROJECTION_ID,
      externalSessionProjection(
        lifecycle.sessionInputsFor,
        registrar.manifest.declares?.brandIcons,
      ),
    );
    registrar.register(
      'background-service',
      EXTERNAL_PROFILE_CHECK_SERVICE,
      profileCheck.background,
    );
    // 引擎检查与两款引擎的列模型（清单 `sessionEngines[].models`）共用检查请求的进程监管器。
    for (const method of profileCheck.methods) {
      registrar.register('control', method, profileCheck.control);
    }
    // 引擎来源额度（清单 `sessionEngines[].quota`）：看用户运行时里的活动会话，所以挂在用户作用域。
    const engineQuota = createExternalEngineQuotaControl(lifecycle.controlRuntimeFor);
    for (const method of EXTERNAL_ENGINE_QUOTA_METHODS) {
      registrar.register('control', method, engineQuota);
    }
    // 「插件」页卡片的就绪自报（只读落盘的检查结论，不起子进程）。
    registrar.register('control', EXTERNAL_READINESS_METHOD, externalReadinessControl);
  },
});

export default plugin;
