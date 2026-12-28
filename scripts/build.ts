import { type BuildOptions, build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** The content of each file of `dist`. */
export async function buildFiles(): Promise<Record<string, string>> {
  return {
    // For apps that have their own build, readable.
    'uxtracker.js': await bundle('src/index.ts', { format: 'esm' }),
    // For the <script> tag.
    'uxtracker.min.js': await bundle('src/tag.ts', { format: 'iife', minify: true }),
    'uxtracker.d.ts': `${withoutCr(readFileSync(root('src/api.ts'), 'utf8'))}\nexport declare const UxTracker: UxTrackerClient;\n`,
  };
}

async function bundle(entry: string, options: BuildOptions): Promise<string> {
  const { outputFiles } = await build({
    ...options,
    absWorkingDir: root(''),
    entryPoints: [entry],
    bundle: true,
    write: false,
    target: ['chrome80', 'edge80', 'firefox78', 'safari14.1'],
    charset: 'utf8',
  });
  return withoutCr(outputFiles![0]!.text);
}

/** The same result in every system. */
function withoutCr(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = await buildFiles();
  mkdirSync(root('dist'), { recursive: true });
  Object.entries(files).forEach(([name, content]) => writeFileSync(root(`dist/${name}`), content));
}
