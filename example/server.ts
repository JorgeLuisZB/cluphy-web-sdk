import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

/** The page with the checks, and a server of events in another port, because a site and UxTracker never share address. */
const PAGE_PORT = 4500;
const EVENTS_PORT = 4501;
/** `npm run example -- 0.0.0.0` lets the phones of the same network open the page, with the address of this computer. */
const host = process.argv[2] ?? '127.0.0.1';

interface Run {
  events: { event_id: string; name?: string; type: string }[];
  /** The events that arrived more than once. */
  repeated: string[];
  /** How many times the browser asked for permission before sending, which the SDK avoids. */
  preflights: number;
  isDown: boolean;
  /** Whether the checks are over, and what arrives is what a person does by hand. */
  isFinished: boolean;
}

const runs = new Map<string, Run>();

function runOf(key: string): Run {
  const run = runs.get(key) ?? { events: [], repeated: [], preflights: 0, isDown: false, isFinished: key.endsWith('by_hand') };
  runs.set(key, run);
  return run;
}

const files: Record<string, [path: string, type: string]> = {
  '/uxtracker.min.js': ['../dist/uxtracker.min.js', 'text/javascript'],
  '/checks.js': ['checks.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};

createServer(async (request, response) => {
  const url = new URL(request.url!, 'http://page');
  const run = runOf(url.searchParams.get('key') ?? '');
  if (url.pathname === '/api/events') {
    answer(response, 200, run);
  } else if (url.pathname === '/api/connection') {
    run.isDown = url.searchParams.get('is') === 'down';
    answer(response, 200, {});
  } else if (url.pathname === '/api/results') {
    print(request, await textOf(request));
    run.isFinished = true;
    answer(response, 200, {});
  } else {
    const [path, type] = files[url.pathname] ?? ['index.html', 'text/html'];
    // Not `no-store`, or the browsers wouldn't keep the page to go back to it.
    response.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-cache' });
    response.end(readFileSync(new URL(path, import.meta.url)));
  }
}).listen(PAGE_PORT, host);

createServer(async (request, response) => {
  const key = new URL(request.url!, 'http://events').searchParams.get('key') ?? '';
  const run = runOf(key);
  if (request.method === 'OPTIONS') {
    run.preflights++;
  }
  if (run.isDown) {
    request.socket.destroy();
    return;
  }
  if (request.method !== 'POST') {
    answer(response, 405, {});
    return;
  }
  const { events } = JSON.parse(await textOf(request)) as Run;
  for (const event of events) {
    if (run.events.some(({ event_id }) => event_id === event.event_id)) {
      run.repeated.push(event.name ?? event.type);
      continue;
    }
    run.events.push(event);
    if (run.isFinished) {
      print(request, `${event.type} ${event.name ?? ''}`);
    }
  }
  answer(response, 200, { accepted: events.length, rejected: [] });
}).listen(EVENTS_PORT, host);

function answer(response: ServerResponse, status: number, body: object): void {
  response.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  response.end(JSON.stringify(body));
}

async function textOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function print(request: IncomingMessage, text: string): void {
  const agent = request.headers['user-agent'] ?? '';
  // In this order, because most browsers also say that they are the ones that come after them.
  const device = ['iPhone', 'iPad', 'Android', 'Macintosh', 'Windows', 'Linux'].find((name) => agent.includes(name));
  const browser = ['Edg', 'Firefox', 'FxiOS', 'CriOS', 'Chrome', 'Safari'].find((name) => agent.includes(name));
  console.log(`${new Date().toLocaleTimeString()}  ${device}, ${browser}  ${text}`);
}

console.log(`Open http://localhost:${PAGE_PORT}, or http://localhost:${PAGE_PORT}/?run to start the checks at once.`);
