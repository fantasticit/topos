import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  discoverDesktopPetConsumer,
  scanDesktopPetConsumer,
  scanDesktopPetPlatformSource,
  scanDesktopPetStandaloneCss,
  type DesktopPetConsumerPolicy,
} from './support/desktop-pet-ownership-scanner.js';

const workspaceRoot = path.resolve(process.cwd(), '../..');
const appSource = path.join(workspaceRoot, 'packages/topos-app/src');
const coreSource = path.join(workspaceRoot, 'packages/topos-core/src');
const hostSource = path.join(workspaceRoot, 'packages/topos-host/src');

const consumerPolicies: Readonly<Record<string, DesktopPetConsumerPolicy>> = {
  'app/bootstrap/first-paint.ts': {
    ownerImports: ['isDesktopPetScale'],
    ownerCalls: ['isDesktopPetScale'],
    ownsScale: true,
    ownsPhase: false,
  },
  'app/composition/app-state.ts': {
    ownerImports: ['clampDesktopPetScale'],
    ownerCalls: ['clampDesktopPetScale'],
    ownsScale: true,
    ownsPhase: false,
  },
  'app/composition/use-current-session.ts': {
    ownerImports: ['DESKTOP_PET_STANDALONE_CHANNEL'],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: true,
  },
  'app/composition/use-workspace-appearance.ts': {
    ownerImports: [],
    ownerCalls: [],
    ownsScale: true,
    ownsPhase: false,
  },
  'features/conversation/application/index.ts': {
    ownerImports: [],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: true,
  },
  'features/conversation/application/use-standalone-pet-sync.ts': {
    ownerImports: [],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: true,
  },
  'features/conversation/index.ts': {
    ownerImports: [],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: true,
  },
  'features/conversation/ui/composer/DesktopPet.tsx': {
    ownerImports: ['BUILTIN_KEYFRAME_FIXES', 'DesktopPetVideoProfile', 'PetWindowPort'],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: true,
  },
  'features/conversation/ui/composer/desktop-pet-particles.ts': {
    ownerImports: [],
    ownerCalls: [],
    ownsPhase: false,
    ownsScale: true,
    scaleExceptions: [
      'variable:TASK_PARTICLES|FirstStatement[0]/VariableDeclarationList[1]/VariableDeclaration[0]/AsExpression[1]/ArrayLiteralExpression[0]/ObjectLiteralExpression[0]/PropertyAssignment[3]/FirstLiteralToken[1]|FirstLiteralToken:4@PropertyAssignment:size:4|#1',
      'variable:TASK_PARTICLES|FirstStatement[0]/VariableDeclarationList[1]/VariableDeclaration[0]/AsExpression[1]/ArrayLiteralExpression[0]/ObjectLiteralExpression[7]/PropertyAssignment[3]/FirstLiteralToken[1]|FirstLiteralToken:4@PropertyAssignment:size:4|#1',
      'variable:TASK_PARTICLES|FirstStatement[0]/VariableDeclarationList[1]/VariableDeclaration[0]/AsExpression[1]/ArrayLiteralExpression[0]/ObjectLiteralExpression[8]/PropertyAssignment[4]/FirstLiteralToken[1]|FirstLiteralToken:4@PropertyAssignment:drift:4|#1',
    ],
  },
  'features/conversation/ui/composer/PetShell.tsx': {
    ownerImports: [
      'petPhaseLabelOf',
      'petTaskVisualStateOf',
      'standalonePetContentSize',
      'PetPhase',
      'PetPoint',
    ],
    ownerCalls: ['petPhaseLabelOf', 'petTaskVisualStateOf', 'standalonePetContentSize'],
    ownsPhase: true,
    ownsScale: true,
    allowIdleVisualComparison: true,
  },
  'features/conversation/ui/composer/StandaloneDesktopPet.tsx': {
    ownerImports: [
      'PET_SIDE_ALLOWANCE',
      'standalonePetContentSize',
      'DesktopPetSnapshot',
      'PetWindowPort',
    ],
    ownerCalls: ['standalonePetContentSize'],
    ownsPhase: true,
    ownsScale: true,
  },
  'features/conversation/ui/composer/use-pet-director.ts': {
    ownerImports: [
      'browserPetClock',
      'createPetStage',
      'PetClipPlayer',
      'PetDirector',
      'PetDomSurface',
      'petEffectsOf',
      'PetWebglSurface',
      'DesktopPetMotionProfile',
      'PetAtlas',
      'PetClipRequest',
      'PetKeyframeFixes',
      'PetPhase',
      'PetPoint',
      'PetSurface',
      'PetWindowPort',
    ],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: false,
  },
  'features/conversation/ui/composer/use-pet-video-director.ts': {
    ownerImports: [
      'browserPetClock',
      'canPlayHevcAlpha',
      'createPetStage',
      'petEffectsOf',
      'PetVideoDirector',
      'PetVideoPlayer',
      'DesktopPetVideoProfile',
      'PetPhase',
      'PetPoint',
      'PetVideoRequest',
      'PetWindowPort',
    ],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: false,
  },
  'features/preferences/application/use-appearance-sync.ts': {
    ownerImports: [],
    ownerCalls: [],
    ownsScale: true,
    ownsPhase: false,
  },
  'features/preferences/data/appearance-sync.ts': {
    ownerImports: ['desktopPetChoiceOf', 'isDesktopPetScale', 'InstalledDesktopPet'],
    ownerCalls: ['desktopPetChoiceOf', 'isDesktopPetScale'],
    ownsScale: true,
    ownsPhase: false,
  },
  'features/preferences/data/desktop-pet-control.ts': {
    ownerImports: ['DESKTOP_PET_LIST_CONTROL_METHOD'],
    ownerCalls: [],
    ownsPhase: false,
    ownsScale: false,
  },
  'features/preferences/model/preferences-state.ts': {
    ownerImports: ['InstalledDesktopPet'],
    ownerCalls: [],
    ownsScale: true,
    ownsPhase: false,
  },
  'features/preferences/model/index.ts': {
    ownerImports: [],
    ownerCalls: [],
    ownerReExports: [
      'BUILT_IN_ANIMATED_PETS',
      'DEFAULT_DESKTOP_PET',
      'DESKTOP_PETS',
      'desktopPetById',
      'desktopPetChoices',
      'isInstalledDesktopPet',
      'AnimatedDesktopPet',
      'DesktopPetAura',
      'DesktopPetChoice',
      'InstalledDesktopPet',
      'DesktopPetMotionAction',
      'DesktopPetMotionProfile',
    ],
    ownsPhase: false,
    ownsScale: true,
  },
  'main.tsx': {
    ownerImports: ['DESKTOP_PET_STANDALONE_CHANNEL'],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: true,
  },
  'platform/desktop/standalone-pet-window.ts': {
    ownerImports: [
      'DEFAULT_DESKTOP_PET_SNAPSHOT',
      'DESKTOP_PET_STANDALONE_STORAGE_KEY',
      'DESKTOP_PET_VISIBILITY_REQUEST_EVENT',
      'desktopPetSnapshotOf',
      'AnimatedDesktopPet',
      'DesktopPetSnapshot',
    ],
    ownerCalls: ['desktopPetSnapshotOf'],
    ownsPhase: true,
    ownsScale: true,
  },
};

function sourceFilesIn(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return sourceFilesIn(target);
    }
    return entry.isFile() && /\.tsx?$/u.test(entry.name) ? [target] : [];
  });
}

function cssFilesIn(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return cssFilesIn(target);
    }
    return entry.isFile() && entry.name.endsWith('.css') ? [target] : [];
  });
}

describe('桌面宠物所有权结构门禁', () => {
  it('每个登记消费者都显式审计 owner 边或决策面且通用变量无法绕过', () => {
    const source = `
      const bounds = [7 / 10, 2 + 2, 12 * 16];
      const states = ['idle', 'queued', 'running', 'needs-input', 'error'];
      consume(bounds, states);
    `;
    const unsafe = Object.entries(consumerPolicies).flatMap(([file, policy]) => {
      const violations = scanDesktopPetConsumer(source, file, {
        ...policy,
        ownerImports: [],
        ownerCalls: [],
      });
      const ownsDecision = policy.ownsPhase || policy.ownsScale;
      const auditsOwnerBoundary =
        policy.ownerImports.length > 0 || (policy.ownerReExports?.length ?? 0) > 0;
      const caughtDecision = violations.some((violation) => violation.startsWith('本地宠物'));
      return (ownsDecision && caughtDecision) || (!ownsDecision && auditsOwnerBoundary)
        ? []
        : [file];
    });

    expect(unsafe).toEqual([]);
  });

  it('Core 与 Host 整棵源码树不复制桌面宠物 owner 决策', () => {
    const leaks = [coreSource, hostSource].flatMap((root) =>
      sourceFilesIn(root).flatMap((file) =>
        scanDesktopPetPlatformSource(readFileSync(file, 'utf8'), file).map((violation) => ({
          file: path.relative(workspaceRoot, file),
          violation,
        })),
      ),
    );

    expect(leaks).toEqual([]);
  });

  it('App 新增敏感 owner API 或桌宠 phase/scale/standalone 消费时必须登记 policy', () => {
    const missing = sourceFilesIn(appSource).flatMap((file) => {
      const relative = path.relative(appSource, file);
      const reasons = discoverDesktopPetConsumer(readFileSync(file, 'utf8'), file);
      return reasons.length > 0 && consumerPolicies[relative] === undefined
        ? [{ file: path.relative(workspaceRoot, file), reasons }]
        : [];
    });

    expect(missing).toEqual([]);
  });

  it('已知 App 消费文件只导入并调用各自获准的 owner API', () => {
    const leaks = Object.entries(consumerPolicies).flatMap(([relative, policy]) => {
      const file = path.join(appSource, relative);
      return scanDesktopPetConsumer(readFileSync(file, 'utf8'), file, policy).map((violation) => ({
        file: path.relative(workspaceRoot, file),
        violation,
      }));
    });

    expect(leaks).toEqual([]);
    expect(existsSync(path.join(appSource, 'shared/lib/desktop-pet-scale.ts'))).toBe(false);
  });

  it('App 的 standalone CSS selector 不声明任何 width', () => {
    const leaks = cssFilesIn(appSource).flatMap((file) =>
      scanDesktopPetStandaloneCss(readFileSync(file, 'utf8')).map((violation) => ({
        file: path.relative(workspaceRoot, file),
        violation,
      })),
    );

    expect(leaks).toEqual([]);
  });
});
