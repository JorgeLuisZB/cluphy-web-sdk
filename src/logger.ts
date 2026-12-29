export interface Logger {
  debug(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export function createLogger(console: Console, debug: boolean): Logger {
  return {
    debug: (message) => debug && console.debug(`Cluphy: ${message}`),
    warn: (message) => console.warn(`Cluphy: ${message}`),
    error: (message) => console.error(`Cluphy: ${message}`),
  };
}
