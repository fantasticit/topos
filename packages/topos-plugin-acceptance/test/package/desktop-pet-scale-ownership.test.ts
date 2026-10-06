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
    ownerImports: [],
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
    ownerImports: ['BUILTIN_KEYFRAME_FIXES', 'DesktopPetVideoProfile'],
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
    ],
    ownerCalls: ['petPhaseLabelOf', 'petTaskVisualStateOf', 'standalonePetContentSize'],
    ownsPhase: true,
    ownsScale: true,
    allowIdleVisualComparison: true,
  },
  'features/conversation/ui/composer/pet-clip-player.ts': {
    ownerImports: ['PetClipId'],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: false,
  },
  'features/conversation/ui/composer/pet-director-ports.ts': {
    ownerImports: [
      'PET_CLIPS',
      'petKeyframeSequence',
      'DesktopPetMotionProfile',
      'PetBounds',
      'PetClipId',
      'PetKeyframeFixes',
    ],
    ownerCalls: [],
    ownsPhase: false,
    ownsScale: true,
  },
  'features/conversation/ui/composer/StandaloneDesktopPet.tsx': {
    ownerImports: ['standalonePetContentSize', 'DesktopPetSnapshot'],
    ownerCalls: ['standalonePetContentSize'],
    ownsPhase: true,
    ownsScale: true,
  },
  'features/conversation/ui/composer/pet-director.ts': {
    ownerImports: [
      'PET_AMBIENT_ACTIONS',
      'PET_CLICK_REACTIONS',
      'PET_SQUASH_DEPTH',
      'petJumpApexFrame',
      'petPhaseFinaleClip',
      'petStatusClip',
      'petStrokeClip',
      'pickWeightedClip',
      'planPetRun',
      'rollPetAmbient',
      'PetClipId',
      'PetPhase',
      'PetStatusClip',
      'PetTouchRegion',
    ],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: false,
    phaseExceptions: [
      "class:PetDirector/method:start|ClassDeclaration[6]/MethodDeclaration[14]/Block[3]/ExpressionStatement[2]/CallExpression[0]/PropertyAccessExpression[0]/ParenthesizedExpression[0]/AsExpression[0]/ArrayLiteralExpression[0]/StringLiteral[0]|StringLiteral:'idle'@ArrayLiteralExpression:['idle','wave','jump']|#1",
      "class:PetDirector/method:ambient|ClassDeclaration[6]/MethodDeclaration[33]/Block[3]/IfStatement[1]/Block[1]/ExpressionStatement[0]/CallExpression[0]/StringLiteral[1]|StringLiteral:'idle'@CallExpression:this.play('idle',{})|#1",
      "class:PetDirector/method:ambient|ClassDeclaration[6]/MethodDeclaration[33]/Block[3]/IfStatement[4]/BinaryExpression[0]/StringLiteral[2]|StringLiteral:'idle'@BinaryExpression:kind==='idle'|#1",
      "class:PetDirector/method:ambient|ClassDeclaration[6]/MethodDeclaration[33]/Block[3]/IfStatement[4]/Block[1]/ExpressionStatement[0]/CallExpression[0]/StringLiteral[1]|StringLiteral:'idle'@CallExpression:this.play('idle',{onEnded:()=>this.resume()})|#1",
      "class:PetDirector/method:run|ClassDeclaration[6]/MethodDeclaration[34]/Block[4]/ExpressionStatement[7]/CallExpression[0]/ArrowFunction[1]/Block[2]/IfStatement[1]/Block[1]/ExpressionStatement[0]/CallExpression[0]/StringLiteral[1]|StringLiteral:'idle'@CallExpression:this.play('idle',{onEnded:()=>this.resume()})|#1",
      "class:PetDirector/method:holdClip|ClassDeclaration[6]/MethodDeclaration[37]/Block[3]/ReturnStatement[0]/ConditionalExpression[0]/StringLiteral[2]|StringLiteral:'idle'@ConditionalExpression:this.options.fixes?.fakeJump===true?'idle':'jump'|#1",
    ],
  },
  'features/conversation/ui/composer/pet-effects.ts': {
    ownerImports: ['PET_SQUASH_MS', 'petSquashScale'],
    ownerCalls: [],
    ownsPhase: false,
    ownsScale: true,
    scaleExceptions: [
      'function:squashOf/variable:run/variable:step|FunctionDeclaration[3]/Block[2]/FirstStatement[1]/VariableDeclarationList[0]/VariableDeclaration[0]/ArrowFunction[1]/Block[2]/FirstStatement[4]/VariableDeclarationList[0]/VariableDeclaration[0]/ArrowFunction[1]/Block[2]/ExpressionStatement[1]/BinaryExpression[0]/ConditionalExpression[2]/TemplateExpression[4]/TemplateSpan[1]/CallExpression[0]/FirstLiteralToken[1]|FirstLiteralToken:4@CallExpression:petSquashScale(progress,depth).toFixed(4)|#1',
      'function:hopOf/variable:run/variable:step|FunctionDeclaration[6]/Block[2]/FirstStatement[1]/VariableDeclarationList[0]/VariableDeclaration[0]/ArrowFunction[1]/Block[1]/FirstStatement[5]/VariableDeclarationList[0]/VariableDeclaration[0]/ArrowFunction[1]/Block[2]/IfStatement[3]/IfStatement[2]/Block[1]/ExpressionStatement[1]/BinaryExpression[0]/BinaryExpression[2]/BinaryExpression[0]/BinaryExpression[0]/FirstLiteralToken[0]|FirstLiteralToken:4@BinaryExpression:4*air|#1',
      'function:hopOf/variable:run/variable:step|FunctionDeclaration[6]/Block[2]/FirstStatement[1]/VariableDeclarationList[0]/VariableDeclaration[0]/ArrowFunction[1]/Block[1]/FirstStatement[5]/VariableDeclarationList[0]/VariableDeclaration[0]/ArrowFunction[1]/Block[2]/ExpressionStatement[5]/BinaryExpression[0]/ConditionalExpression[2]/TemplateExpression[4]/TemplateSpan[1]/CallExpression[0]/FirstLiteralToken[1]|FirstLiteralToken:4@CallExpression:scale.toFixed(4)|#1',
    ],
  },
  'features/conversation/ui/composer/pet-gestures.ts': {
    ownerImports: [
      'estimatePetReleaseVelocity',
      'PET_DRAG_THRESHOLD',
      'PET_STROKE_DISTANCE',
      'PET_STROKE_GAP_MS',
      'petLandingSquash',
      'petSpringStep',
      'petTouchRegion',
      'stepPetThrow',
      'trimPetTrail',
      'PetDragSample',
      'PetTouchRegion',
    ],
    ownerCalls: [],
    ownsPhase: false,
    ownsScale: true,
  },
  'features/conversation/ui/composer/pet-stage.ts': {
    ownerImports: ['PetBounds'],
    ownerCalls: [],
    ownsPhase: false,
    ownsScale: true,
  },
  'features/conversation/ui/composer/pet-video-director.ts': {
    ownerImports: [
      'PET_SQUASH_DEPTH',
      'petPhaseFinaleClip',
      'petVideoMoveProgress',
      'petVideoStatusOf',
      'pickPetVideoClip',
      'planPetVideoMove',
      'rollPetVideoAmbient',
      'DesktopPetVideoProfile',
      'PetFacing',
      'PetPhase',
      'PetTouchRegion',
      'PetVideoMovePlan',
      'PetVideoStatus',
    ],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: false,
  },
  'features/conversation/ui/composer/pet-video-player.ts': {
    ownerImports: ['DesktopPetVideoProfile', 'PetVideoClip'],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: false,
  },
  'features/conversation/ui/composer/use-pet-director.ts': {
    ownerImports: ['PetKeyframeFixes', 'DesktopPetMotionProfile', 'PetPhase'],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: false,
  },
  'features/conversation/ui/composer/use-pet-video-director.ts': {
    ownerImports: ['DesktopPetVideoProfile', 'PetPhase'],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: false,
  },
  'features/conversation/ui/composer/pet-webgl-surface.ts': {
    ownerImports: [],
    ownerCalls: [],
    ownsPhase: false,
    ownsScale: true,
    scaleExceptions: [
      'variable:TEXTURE_CACHE_LIMIT|FirstStatement[4]/VariableDeclarationList[0]/VariableDeclaration[0]/FirstLiteralToken[1]|FirstLiteralToken:4@VariableDeclaration:TEXTURE_CACHE_LIMIT=4|#1',
      'class:PetWebglSurface/variable:stride|ClassDeclaration[7]/Constructor[12]/Block[2]/FirstStatement[14]/VariableDeclarationList[0]/VariableDeclaration[0]/BinaryExpression[1]/FirstLiteralToken[0]|FirstLiteralToken:4@BinaryExpression:4*Float32Array.BYTES_PER_ELEMENT|#1',
      'class:PetWebglSurface/method:draw|ClassDeclaration[7]/MethodDeclaration[15]/Block[3]/ForOfStatement[8]/Block[2]/ExpressionStatement[11]/CallExpression[0]/FirstLiteralToken[3]|FirstLiteralToken:4@CallExpression:gl.drawArrays(gl.TRIANGLE_STRIP,0,4)|#1',
    ],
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
    ownerImports: [],
    ownerCalls: [],
    ownsPhase: true,
    ownsScale: true,
  },
  'platform/desktop/standalone-pet-window.ts': {
    ownerImports: [
      'DEFAULT_DESKTOP_PET_SNAPSHOT',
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
  it('每个登记消费者都显式拥有至少一个决策面且通用变量无法绕过', () => {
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
      const caughtDecision = violations.some((violation) => violation.startsWith('本地宠物'));
      return ownsDecision && caughtDecision ? [] : [file];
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
