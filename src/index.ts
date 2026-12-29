import type { CluphyClient } from './api.ts';
import { createClient } from './client.ts';

export type { Properties, CluphyClient, CluphyConfig } from './api.ts';

export const Cluphy: CluphyClient = createClient(typeof window === 'undefined' ? undefined : window);
