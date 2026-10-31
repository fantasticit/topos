/** 档案改动与默认模型、模型槽绑定之间的兼容性判定。写操作共用同一套确认语义。 */
import {
  MAIN_MODEL_REQUIREMENTS,
  isModelCompatible,
  type ModelBindingSlot,
  type ModelProfile,
  type ModelProfileDoc,
} from '@topos/core';

import { HostError } from './errors.js';

export function incompatibleReferences(
  doc: ModelProfileDoc,
  profile: ModelProfile,
  slots: readonly ModelBindingSlot[],
): readonly string[] {
  const references: string[] = [];
  if (doc.currentId === profile.id && !isModelCompatible(profile, MAIN_MODEL_REQUIREMENTS)) {
    references.push('默认对话模型');
  }
  for (const slot of slots) {
    if (doc.bindings[slot.key] === profile.id && !isModelCompatible(profile, slot.requirements)) {
      references.push(slot.label);
    }
  }
  return references;
}

export function sameReferences(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length && left.every((reference, index) => reference === right[index])
  );
}

export function incompatibleReferenceError(references: readonly string[]): HostError {
  return new HostError(
    'MODEL_REFERENCES_INCOMPATIBLE',
    `新的模型分类与以下引用不兼容：${references.join('、')}。请确认解除这些引用后再保存。`,
    { details: { references } },
  );
}

export function clearIncompatible(
  doc: ModelProfileDoc,
  profile: ModelProfile,
  slots: readonly ModelBindingSlot[],
): ModelProfileDoc {
  const nextBindings = { ...doc.bindings };
  for (const slot of slots) {
    if (nextBindings[slot.key] === profile.id && !isModelCompatible(profile, slot.requirements)) {
      delete nextBindings[slot.key];
    }
  }
  return {
    ...doc,
    currentId:
      doc.currentId === profile.id && !isModelCompatible(profile, MAIN_MODEL_REQUIREMENTS)
        ? null
        : doc.currentId,
    bindings: nextBindings,
  };
}
