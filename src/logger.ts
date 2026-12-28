export interface Logger {
  debug(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export function createLogger(console: Console, debug: boolean): Logger {
  return {
    debug: (message) => debug && console.debug(`UxTracker: ${message}`),
    warn: (message) => console.warn(`UxTracker: ${message}`),
    error: (message) => console.error(`UxTracker: ${message}`),
  };
}
