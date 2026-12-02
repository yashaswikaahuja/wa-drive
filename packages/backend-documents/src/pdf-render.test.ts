import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { renderPdfPages } from './pdf-render.js';

// A fake pdftoppm (run with node) so the test does not need poppler. It receives the same args
// as the real one: -jpeg -r <dpi> -f 1 -l <n> <in.pdf> <outPrefix>. MODE picks the behaviour.
const FAKE = `
const args = process.argv.slice(2);
const out = args[args.length - 1];
const fs = require('fs');
const mode = process.env.FAKE_MODE;
if (mode === 'hang') setTimeout(() => {}, 60000);
else if (mode === 'fail') { process.stderr.write('Syntax Error: Couldn\\'t read xref table\\n'); process.exit(1); }
else {
  fs.writeFileSync(out + '-10.jpg', 'p10');
  fs.writeFileSync(out + '-2.jpg', 'p2');
  fs.writeFileSync(out + '-1.jpg', 'p1');
  fs.writeFileSync(out + '-3.jpg', 'p3');
  fs.writeFileSync(require('path').join(require('path').dirname(out), 'args.json'), JSON.stringify(args));
  if (mode === 'slow') { const t = Date.now(); while (Date.now() - t < 400) {} }
}
`;

async function fakeCommand(mode: string) {
  const dir = await mkdtemp(join(tmpdir(), 'fake-pdftoppm-'));
  const script = join(dir, 'fake.cjs');
  await writeFile(script, FAKE);
  process.env.FAKE_MODE = mode;
  return { bin: process.execPath, prefixArgs: [script] };
}

test('pages come back in page order, capped at maxPages, and temp files are removed', async () => {
  const command = await fakeCommand('ok');
  const pages = await renderPdfPages(Buffer.from('%PDF-1.4'), { dpi: 300, maxPages: 3, command });
  assert.deepEqual(pages.map(String), ['p1', 'p2', 'p3']);
  const left = (await readdir(tmpdir())).filter((f) => f.startsWith('cc-pdf-'));
  assert.equal(left.length, 0, `temp dirs left behind: ${left.join(', ')}`);
});

test('a failing conversion throws with the first stderr line', async () => {
  const command = await fakeCommand('fail');
  await assert.rejects(renderPdfPages(Buffer.from('%PDF'), { command }), /pdftoppm failed: Syntax Error/);
});

test('a hung conversion is killed after the timeout', async () => {
  const command = await fakeCommand('hang');
  const t = Date.now();
  await assert.rejects(renderPdfPages(Buffer.from('%PDF'), { command, timeoutMs: 500 }), /timed out/);
  assert.ok(Date.now() - t < 5000);
});

test('the event loop keeps running while a PDF converts', async () => {
  const command = await fakeCommand('slow');
  let ticks = 0;
  const timer = setInterval(() => ticks++, 20);
  await renderPdfPages(Buffer.from('%PDF'), { command });
  clearInterval(timer);
  // execSync would have blocked every tick for the ~400 ms the fake renderer spins.
  assert.ok(ticks >= 5, `only ${ticks} timer ticks during conversion`);
});

test('pdftoppm gets the dpi and page range as separate arguments (no shell)', async () => {
  // A renderer that records its argv outside the temp dir (which is removed afterwards).
  const keep = await mkdtemp(join(tmpdir(), 'keep-'));
  const wrapper = join(keep, 'wrap.cjs');
  await writeFile(wrapper, `require('fs').writeFileSync(${JSON.stringify(join(keep, 'args.json'))}, JSON.stringify(process.argv.slice(2)));`);
  const pages = await renderPdfPages(Buffer.from('%PDF'), { dpi: 150, maxPages: 2, command: { bin: process.execPath, prefixArgs: [wrapper] } });
  assert.deepEqual(pages, []); // the wrapper writes no pages; extraction then falls back to the PDF itself
  const seen: string[] = JSON.parse(await readFile(join(keep, 'args.json'), 'utf8'));
  assert.deepEqual(seen.slice(0, 7), ['-jpeg', '-r', '150', '-f', '1', '-l', '2']);
  assert.match(seen[7], /in\.pdf$/);
  assert.equal(dirname(seen[7]), dirname(seen[8]));
});
