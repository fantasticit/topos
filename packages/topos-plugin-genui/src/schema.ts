import type { GenUiDocument, GenUiNode } from './types.js';
import { array, label, nodeFields, object, oneOf } from './schema-fields.js';
import { cloneBoundedJson } from './schema-json.js';
import { validNodeInvariants } from './schema-invariants.js';
export { walkGenUiNodes } from './schema-invariants.js';

export class GenUiValidationError extends Error {
  constructor(reason: string) {
    super(`无法生成交互界面：${reason}。请调整界面描述后重试。`);
    this.name = 'GenUiValidationError';
  }
}

export function parseGenUiDocument(input: unknown): GenUiDocument {
  try {
    if (typeof input === 'string' && input.length > 65_536) {
      throw new Error('JSON 超出限制');
    }
    const document = cloneBoundedJson(typeof input === 'string' ? JSON.parse(input) : input);
    let count = 0;
    const inputIds = new Set<string>();
    const node = (value: unknown, depth = 1): boolean => {
      count += 1;
      if (count > 200 || depth > 8) {
        return false;
      }
      if (typeof value !== 'object' || value === null) {
        return false;
      }
      const type = (value as { type?: unknown }).type;
      const fields = nodeFields((child) => node(child, depth + 1));
      const shapeValid =
        typeof type === 'string' && Object.hasOwn(fields, type) && fields[type]!(value);
      return shapeValid && validNodeInvariants(value as GenUiNode, inputIds);
    };
    if (
      !object(
        { items: array((value) => node(value)) },
        { title: label, version: oneOf(1) },
      )(document)
    ) {
      throw new GenUiValidationError('界面字段或组件类型不受支持');
    }
    return document as GenUiDocument;
  } catch (error) {
    if (error instanceof GenUiValidationError) {
      throw error;
    }
    throw new GenUiValidationError('界面描述不是有效的 JSON');
  }
}
