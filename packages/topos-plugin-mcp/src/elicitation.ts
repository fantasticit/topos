import type { ElicitRequest, ElicitResult } from '@modelcontextprotocol/client';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/client/validators/ajv';
import type { InputChoice, InputRequest } from '@topos/core/protocol';
import type { InputResponder } from '@topos/core';

type ElicitParams = ElicitRequest['params'];
type UrlParams = Extract<ElicitParams, { readonly mode: 'url' }>;
type FormParams = Exclude<ElicitParams, UrlParams>;
type FormValue = string | number | boolean | string[];
type Collected =
  | { readonly kind: 'value'; readonly value: FormValue }
  | { readonly kind: 'omit' }
  | { readonly kind: 'stop'; readonly action: 'cancel' | 'decline' };

const validator = new AjvJsonSchemaValidator();
const MAX_FIELD_ATTEMPTS = 3;
const OMIT_CHOICE_PREFIX = '__topos_omit__';
const EMPTY_STRING_CHOICE_PREFIX = '__topos_empty_string__';
type ValidatorSchema = Parameters<AjvJsonSchemaValidator['getValidator']>[0];

export function createMcpElicitationHandler(
  responder: InputResponder | undefined,
  signal: AbortSignal | undefined,
): (request: ElicitRequest) => Promise<ElicitResult> {
  const answer = responder ?? unavailableResponder;
  return async (request) => {
    if (request.params.mode === 'url') {
      return handleUrl(request.params, answer, signal);
    }
    return handleForm(request.params, answer, signal);
  };
}

async function handleUrl(
  params: UrlParams,
  responder: InputResponder,
  signal: AbortSignal | undefined,
): Promise<ElicitResult> {
  const reply = await responder(
    { type: 'input', prompt: params.message, url: params.url },
    { signal },
  );
  if (signal?.aborted === true || reply.outcome === 'unavailable') {
    return { action: 'decline' };
  }
  return { action: reply.outcome === 'cancelled' ? 'cancel' : 'accept' };
}

async function handleForm(
  params: FormParams,
  responder: InputResponder,
  signal: AbortSignal | undefined,
): Promise<ElicitResult> {
  const content: Record<string, FormValue> = {};
  const required = new Set(stringList(params.requestedSchema.required));
  for (const [name, schema] of Object.entries(params.requestedSchema.properties)) {
    const collected = await collectField(
      params.message,
      name,
      schema as Record<string, unknown>,
      required.has(name),
      responder,
      signal,
    );
    if (collected.kind === 'stop') {
      return { action: collected.action };
    }
    if (collected.kind === 'value') {
      content[name] = collected.value;
    }
  }
  const checked = validator.getValidator(params.requestedSchema as ValidatorSchema)(content);
  return checked.valid ? { action: 'accept', content } : { action: 'decline' };
}

async function collectField(
  message: string,
  name: string,
  schema: Record<string, unknown>,
  required: boolean,
  responder: InputResponder,
  signal: AbortSignal | undefined,
): Promise<Collected> {
  let validationError = '';
  for (let attempt = 0; attempt < MAX_FIELD_ATTEMPTS; attempt += 1) {
    const request = inputRequestOf(message, name, schema, required, validationError);
    const reply = await responder(request, { signal });
    if (signal?.aborted === true || reply.outcome === 'unavailable') {
      return { kind: 'stop', action: 'decline' };
    }
    if (reply.outcome === 'cancelled') {
      return { kind: 'stop', action: 'cancel' };
    }
    if (!required && omitted(reply, schema)) {
      return { kind: 'omit' };
    }
    const value = convertedValue(schema, reply);
    const checked = validator.getValidator(schema as ValidatorSchema)(value);
    if (checked.valid) {
      return { kind: 'value', value };
    }
    validationError = checked.errorMessage ?? '输入不符合字段约束。';
  }
  return { kind: 'stop', action: 'decline' };
}

function inputRequestOf(
  message: string,
  name: string,
  schema: Record<string, unknown>,
  required: boolean,
  validationError = '',
): InputRequest {
  const choices = requestChoicesOf(schema, required);
  const multiple = schema.type === 'array';
  const allowCustom =
    !required &&
    choicesOf(schema).length === 0 &&
    (schema.type === 'string' || schema.type === 'number' || schema.type === 'integer');
  return {
    type: 'input',
    prompt: `${message}\n${labelOf(name, schema)}${
      validationError === '' ? '' : `\n输入不符合要求：${validationError}`
    }`,
    ...(choices.length === 0 ? {} : { choices }),
    ...(allowCustom ? { allowCustom: true } : {}),
    ...(multiple ? { multiple: true } : {}),
    ...defaultValueOf(schema),
  };
}

function choicesOf(schema: Record<string, unknown>): readonly InputChoice[] {
  if (schema.type === 'boolean') {
    return [
      { id: 'true', label: '是' },
      { id: 'false', label: '否' },
    ];
  }
  const direct = stringList(schema.enum);
  if (direct.length > 0) {
    const names = stringList(schema.enumNames);
    return direct.map((id, index) => ({ id, label: names[index] ?? id }));
  }
  const itemSchema = recordOf(schema.items);
  if (schema.type === 'array' && itemSchema !== undefined) {
    const nested = stringList(itemSchema.enum);
    if (nested.length > 0) {
      return nested.map((id) => ({ id, label: id }));
    }
    return constChoices(itemSchema.anyOf);
  }
  return constChoices(schema.oneOf ?? schema.anyOf);
}

function constChoices(raw: unknown): readonly InputChoice[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.flatMap((item) => {
    const option = recordOf(item);
    return typeof option?.const === 'string'
      ? [
          {
            id: option.const,
            label: typeof option.title === 'string' ? option.title : option.const,
          },
        ]
      : [];
  });
}

function convertedValue(
  schema: Record<string, unknown>,
  reply: Awaited<ReturnType<InputResponder>>,
): FormValue {
  if (schema.type === 'array') {
    return [...(reply.choiceIds ?? [])];
  }
  if (
    schema.type === 'string' &&
    choicesOf(schema).length === 0 &&
    reply.choiceId === emptyStringChoiceIdOf(schema)
  ) {
    return '';
  }
  const raw = reply.choiceId ?? reply.value ?? '';
  if (schema.type === 'number' || schema.type === 'integer') {
    const value = Number(raw);
    return Number.isFinite(value) ? value : Number.NaN;
  }
  if (schema.type === 'boolean') {
    return raw === 'true';
  }
  return raw;
}

function omitted(
  reply: Awaited<ReturnType<InputResponder>>,
  schema: Record<string, unknown>,
): boolean {
  const omitChoiceId = omitChoiceIdOf(schema);
  if (schema.type === 'array') {
    return reply.choiceIds?.includes(omitChoiceId) === true;
  }
  return reply.choiceId === omitChoiceId;
}

function requestChoicesOf(
  schema: Record<string, unknown>,
  required: boolean,
): readonly InputChoice[] {
  const direct = choicesOf(schema);
  if (required) {
    return direct;
  }
  const choices = [...choicesBeforeOmit(schema)];
  choices.push({ id: specialChoiceIdOf(OMIT_CHOICE_PREFIX, choices), label: '不提供此项' });
  return choices;
}

function choicesBeforeOmit(schema: Record<string, unknown>): readonly InputChoice[] {
  const direct = [...choicesOf(schema)];
  if (schema.type === 'string' && direct.length === 0) {
    direct.push({
      id: specialChoiceIdOf(EMPTY_STRING_CHOICE_PREFIX, direct),
      label: '提交空字符串',
    });
  }
  return direct;
}

function emptyStringChoiceIdOf(schema: Record<string, unknown>): string {
  return specialChoiceIdOf(EMPTY_STRING_CHOICE_PREFIX, choicesOf(schema));
}

function omitChoiceIdOf(schema: Record<string, unknown>): string {
  const choices = choicesBeforeOmit(schema);
  return specialChoiceIdOf(OMIT_CHOICE_PREFIX, choices);
}

function specialChoiceIdOf(prefix: string, choices: readonly InputChoice[]): string {
  const occupied = new Set(choices.map((choice) => choice.id));
  let candidate = prefix;
  while (occupied.has(candidate)) {
    candidate = `${candidate}_`;
  }
  return candidate;
}

function defaultValueOf(schema: Record<string, unknown>): Pick<InputRequest, 'defaultValue'> {
  if (schema.default === undefined) {
    return {};
  }
  return {
    defaultValue: Array.isArray(schema.default) ? schema.default.join(',') : String(schema.default),
  };
}

function labelOf(name: string, schema: Record<string, unknown>): string {
  const title = typeof schema.title === 'string' ? schema.title : name;
  return typeof schema.description === 'string' ? `${title}：${schema.description}` : title;
}

function recordOf(raw: unknown): Record<string, unknown> | undefined {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : undefined;
}

function stringList(raw: unknown): readonly string[] {
  return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : [];
}

const unavailableResponder: InputResponder = async () => ({ outcome: 'unavailable' });
