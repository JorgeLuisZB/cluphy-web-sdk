import type { Properties } from './api.ts';
import type { Logger } from './logger.ts';

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = Record<string, Json>;

const MAX_PROPERTIES = 255;
const MAX_KEY_LENGTH = 255;
export const MAX_STRING_LENGTH = 8192;
const MAX_DEPTH = 3;
const RESERVED_KEYS = ['$screen_name', '$url', '$path', '$referrer', '$title'];

/**
 * What the server accepts of these values, instead of letting it refuse the event.
 * The rest is dropped with a warning, and long texts are cut.
 */
export function toProperties(values: Properties | undefined, where: string, logger: Logger): JsonObject {
  const result: JsonObject = {};
  let count = 0;
  for (const [key, value] of Object.entries(values ?? {})) {
    if (count === MAX_PROPERTIES) {
      logger.warn(`${where} has more than ${MAX_PROPERTIES} keys; dropping the rest`);
      break;
    }
    if (key.startsWith('$') && !RESERVED_KEYS.includes(key)) {
      logger.warn(`${where}.${key} dropped: keys starting with $ are reserved`);
      continue;
    }
    if (put(result, key, value, 1, where, logger)) {
      count++;
    }
  }
  return result;
}

/** Cut to `length`, never through the middle of a character such as an emoji. */
export function cut(text: string, length = MAX_STRING_LENGTH): string {
  return text.length > length ? text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '') : text;
}

/** The database can't store the null character, which can come in texts copied from other programs. */
export function toText(event: JsonObject): string {
  return JSON.stringify(event, (_, value) => (typeof value === 'string' ? value.replace(/\0/g, '') : value));
}

function put(object: JsonObject, key: string, value: unknown, depth: number, where: string, logger: Logger): boolean {
  if (!key || key.length > MAX_KEY_LENGTH || key.includes('\0')) {
    logger.warn(`A key in ${where} was dropped: keys must be 1..${MAX_KEY_LENGTH} characters, none of them null`);
    return false;
  }
  const json = convert(value, depth, `${where}.${key}`, logger);
  if (json === undefined) {
    return false;
  }
  // Defined and not assigned, because assigning `__proto__` would change the object.
  Object.defineProperty(object, key, { value: json, enumerable: true, configurable: true, writable: true });
  return true;
}

/** Undefined when it can't be sent. */
function convert(value: unknown, depth: number, path: string, logger: Logger): Json | undefined {
  switch (typeof value) {
    case 'string':
      return cut(value);
    case 'boolean':
      return value;
    case 'number':
      return Number.isFinite(value) ? value : drop("NaN and infinity can't be sent");
    case 'undefined':
      return undefined;
  }
  if (value === null) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? drop('it is not a valid date') : value.toISOString();
  }
  if (value instanceof URL) {
    return cut(value.href);
  }
  const isList = Array.isArray(value);
  if (!isList && !isPlainObject(value)) {
    return drop("it can't be sent; use strings, numbers, booleans, dates, lists or objects");
  }
  if (depth > MAX_DEPTH) {
    return drop(`objects and lists can nest at most ${MAX_DEPTH} levels`);
  }
  if (isList) {
    return value
      .map((item, index) => convert(item, depth + 1, `${path}[${index}]`, logger))
      .filter((item) => item !== undefined);
  }
  const result: JsonObject = {};
  Object.entries(value as object).forEach(([key, child]) => put(result, key, child, depth + 1, path, logger));
  return result;

  function drop(reason: string): undefined {
    logger.warn(`${path} dropped: ${reason}`);
  }
}

/** Also those of another frame, whose `Object` isn't ours. */
function isPlainObject(value: unknown): boolean {
  if (typeof value !== 'object') {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}
