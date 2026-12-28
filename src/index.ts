import type { UxTrackerClient } from './api.ts';
import { createClient } from './client.ts';

export type { Properties, UxTrackerClient, UxTrackerConfig } from './api.ts';

export const UxTracker: UxTrackerClient = createClient(typeof window === 'undefined' ? undefined : window);
