import type { CluphyClient, CluphyConfig } from './api.ts';
import { Cluphy } from './index.ts';

/** `data-flush-at="10"` as `{ flushAt: 10 }`. */
export function toConfig(data: DOMStringMap): CluphyConfig {
  const values = Object.entries(data).map(([name, text]) => [name, toValue(text ?? '')]);
  return { ...Object.fromEntries(values), writeKey: data.writeKey ?? '', serverUrl: data.serverUrl ?? '' };
}

function toValue(text: string): string | number | boolean {
  if (text === '' || text === 'true') {
    return true;
  }
  if (text === 'false') {
    return false;
  }
  return Number.isFinite(Number(text)) ? Number(text) : text;
}

/** The file of the `<script>` tag. With `data-write-key` it starts on its own. */
export function run(page: Window & { Cluphy?: CluphyClient }, client: CluphyClient): void {
  if (page.Cluphy) {
    return;
  }
  page.Cluphy = client;
  const script = page.document.currentScript;
  if (script?.dataset.writeKey) {
    client.initialize(toConfig(script.dataset));
  }
}

if (typeof window !== 'undefined') {
  run(window, Cluphy);
}
