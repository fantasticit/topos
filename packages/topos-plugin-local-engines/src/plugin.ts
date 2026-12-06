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
import { createUsageLimitControl, USAGE_LIMIT_METHOD } from './quota/usage-limit-control.js';
import {
  DEFAULT_PERMISSION_METHOD,
  defaultPermissionControl,
  LOCAL_ENGINES_CATALOG_METHOD,
  localEnginesCatalogControl,
} from './catalog-control.js';
import { createExtraDirsControl, EXTRA_DIRS_METHODS } from './node/extra-dirs-control.js';
import { createTaskTopic, LOCAL_ENGINES_TASKS_TOPIC } from './task-topic.js';
import { SURFACE_IDS } from './surface/ids.js';
import { localEnginesInputTransform } from './input-transform.js';

/** 交给本机程序之前收掉成员引用记号（与清单 `declares.inputTransforms` 一致）。 */
export const LOCAL_ENGINES_INPUT_TRANSFORM = 'local-engines-mention';

/** 用户作用域运行时的生命周期标识，与清单 `declares.lifecycles` 一致。 */
export const LOCAL_ENGINES_LIFECYCLE = 'local-engines-runtime';

/**
 * 清单里每一块界面对应的构建产物：设置页是与平台同文档的嵌入式入口，输入框底部的恢复行是一张
 * 隔离页面（`vite.surface.config.ts` 的入口名）。
 */
const SURFACE_ENTRIES = [
  [SURFACE_IDS.settings, 'dist/surface-app/embedded.js', 'mountPluginSurface'],
  [SURFACE_IDS.grantRow, 'dist/surface-app/grant.html', undefined],
  // 输入框工具条「附加目录」（E8）：与平台同文档的嵌入式入口，弹层由插件自己画。
  [SURFACE_IDS.extraDirs, 'dist/surface-app/embedded.js', 'mountExtraDirs'],
] as const;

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
      'input-transform',
      LOCAL_ENGINES_INPUT_TRANSFORM,
      localEnginesInputTransform,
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
    // 上一轮撞了账号用量上限的登记（恢复行读），同样在用户运行时里。
    registrar.register(
      'control',
      USAGE_LIMIT_METHOD,
      createUsageLimitControl(lifecycle.controlRuntimeFor),
    );
    // 「插件」页卡片的就绪自报（只读落盘的检查结论，不起子进程）。
    registrar.register('control', EXTERNAL_READINESS_METHOD, externalReadinessControl);
    // 设置页与恢复行读的目录，以及任务变化主题。
    registrar.register('control', LOCAL_ENGINES_CATALOG_METHOD, localEnginesCatalogControl);
    // 设置页「新任务的默认权限」（E9）的写入口。
    registrar.register('control', DEFAULT_PERMISSION_METHOD, defaultPermissionControl);
    // 输入框「附加目录」（E8）的读写：与会话绑定同一份用户层存储。
    const extraDirs = createExtraDirsControl(
      (userId) => lifecycle.sessionInputsFor(userId)?.extraDirsAccess,
    );
    for (const method of EXTRA_DIRS_METHODS) {
      registrar.register('control', method, extraDirs);
    }
    registrar.register(
      'topic',
      LOCAL_ENGINES_TASKS_TOPIC,
      createTaskTopic(lifecycle.controlRuntimeFor),
    );
    for (const [id, entry, exported] of SURFACE_ENTRIES) {
      registrar.register(
        'surface',
        id,
        exported === undefined
          ? Object.freeze({ entry })
          : Object.freeze({ entry, export: exported }),
      );
    }
  },
});

export default plugin;
