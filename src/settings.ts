import type { CluphyConfig } from './api.ts';

/** The configuration with its defaults and limits applied. */
export type Settings = Required<Omit<CluphyConfig, 'cookieDomain'>> & Pick<CluphyConfig, 'cookieDomain'>;

export function toSettings(config: CluphyConfig): Settings {
  return {
    writeKey: String(config.writeKey ?? '').trim(),
    serverUrl: String(config.serverUrl ?? '')
      .trim()
      .replace(/\/+$/, ''),
    trackPageviews: config.trackPageviews ?? true,
    pagePath: config.pagePath ?? ((url) => url.pathname),
    captureQueryParams: config.captureQueryParams ?? false,
    cookieDomain: config.cookieDomain,
    flushIntervalSeconds: between(5, config.flushIntervalSeconds, 30),
    flushAt: between(1, config.flushAt, 20, 100),
    maxQueueSize: between(100, config.maxQueueSize, 1000),
    sessionTimeoutSeconds: between(60, config.sessionTimeoutSeconds, 1800),
    optOutByDefault: config.optOutByDefault ?? false,
    debug: config.debug ?? false,
  };
}

/** Why the SDK can't run with these settings, or null when it can. */
export function problemOf({ writeKey, serverUrl, debug }: Settings): string | null {
  if (!writeKey.startsWith('clu_pk_')) {
    return 'writeKey must be a project write key (clu_pk_…)';
  }
  if (!serverUrl.startsWith('https://') && !(debug && serverUrl.startsWith('http://'))) {
    return 'serverUrl must start with https:// (http:// is only allowed with debug)';
  }
  return null;
}

function between(min: number, value: number | undefined, byDefault: number, max = Infinity): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value!)) : byDefault;
}
