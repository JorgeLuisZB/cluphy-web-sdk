import type { KeyValues } from './storage.ts';
import type { JsonObject } from './values.ts';

/** What is remembered of the visitor between subdomains. The rest stays in each one. */
export const SHARED_NAMES = ['anonymous_id', 'user_id', 'session_id', 'last_activity_at', 'campaign', 'opted_out'];

/**
 * Who the visitor is and their session. Always read from the storage and never kept in memory, because other tabs change
 * it too.
 */
export class State {
  private readonly shared: KeyValues;
  private readonly local: KeyValues;

  constructor(shared: KeyValues, local: KeyValues) {
    this.shared = shared;
    this.local = local;
  }

  get anonymousId(): string | null {
    return this.shared.get('anonymous_id');
  }
  set anonymousId(value: string) {
    this.shared.set('anonymous_id', value);
  }

  get userId(): string | null {
    return this.shared.get('user_id');
  }
  set userId(value: string | null) {
    this.shared.set('user_id', value);
  }

  get distinctId(): string | null {
    return this.userId ?? this.anonymousId;
  }

  get sessionId(): string | null {
    return this.shared.get('session_id');
  }
  set sessionId(value: string) {
    this.shared.set('session_id', value);
  }

  get lastActivityAt(): number {
    return Number(this.shared.get('last_activity_at'));
  }
  set lastActivityAt(value: number) {
    this.shared.set('last_activity_at', String(value));
  }

  /** The `utm_*` the visit arrived with. */
  get campaign(): JsonObject {
    return toObject(this.shared.get('campaign'));
  }
  set campaign(value: JsonObject) {
    this.shared.set('campaign', toText(value));
  }

  /** Null until the site or the person decides. */
  get optedOut(): boolean | null {
    const value = this.shared.get('opted_out');
    return value === null ? null : value === 'true';
  }
  set optedOut(value: boolean) {
    this.shared.set('opted_out', String(value));
  }

  get superProperties(): JsonObject {
    return toObject(this.local.get('super_properties'));
  }
  set superProperties(value: JsonObject) {
    this.local.set('super_properties', toText(value));
  }

  get groups(): JsonObject {
    return toObject(this.local.get('groups'));
  }
  set groups(value: JsonObject) {
    this.local.set('groups', toText(value));
  }
}

function toObject(text: string | null): JsonObject {
  try {
    return (text && JSON.parse(text)) || {};
  } catch {
    return {};
  }
}

function toText(value: JsonObject): string | null {
  return Object.keys(value).length ? JSON.stringify(value) : null;
}
