// Puts the page into one file that opens with a double click.
//   node build.mjs [--out DIR] [--bench]
// index.html is the app, bench.html its test page.
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { APP_NAME } from './web/name.js';

const { values: { out, bench } } = parseArgs({ options: { out: { type: 'string', default: 'dist' }, bench: { type: 'boolean' } } });

async function page(name, script) {
  const { outputFiles } = await build({
    entryPoints: [script], outdir: 'dist', bundle: true, minify: true, write: false,
    format: 'iife', target: 'es2022', loader: { '.woff2': 'dataurl', '.woff': 'empty' },
  });
  const text = (ext) => outputFiles.find((f) => f.path.endsWith(ext)).text;
  const html = (await readFile('web/index.html', 'utf8'))
    .replace('<!--NAME-->', APP_NAME)
    .replace('/*STYLE*/', () => text('.css'))
    .replace('/*SCRIPT*/', () => text('.js').replaceAll('</script', '<\\/script'));
  await writeFile(join(out, name), html);
  console.log(`${join(out, name)} ${Math.round(html.length / 1024)} KB`);
}

await mkdir(out, { recursive: true });
await page('index.html', 'web/main.js');
if (bench) await page('bench.html', 'web/bench.js');
