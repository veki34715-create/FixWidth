import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const example = new URL('../examples/index.html', import.meta.url);

async function invoke(cwd, ...args) {
  try {
    return { code: 0, ...await exec(process.execPath, [cli, ...args], { cwd, timeout: 60_000 }) };
  } catch (error) {
    if (error.killed || !Number.isInteger(error.code)) throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'fixwidth-test-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

async function serve(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  });
  return 'http://127.0.0.1:' + server.address().port + '/';
}

async function page(t, body) {
  return serve(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(body);
  });
}

async function scan(t, url, widths, expectedCode = 1) {
  const dir = await workspace(t);
  const out = join(dir, 'audit results');
  const run = await invoke(dir, url, '--out', out, '--widths', widths, '--json');
  assert.equal(run.code, expectedCode, run.stderr || run.stdout);
  const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
  assert.deepEqual(JSON.parse(run.stdout), report);
  assert.deepEqual(report.widths, widths.split(',').map(Number));
  assert.deepEqual(report.results.map(point => point.width), report.widths);
  assert.deepEqual(await readdir(dir), ['audit results']);
  return { out, report };
}

async function checkPng(out, filename, width) {
  const data = await readFile(join(out, filename));
  assert.deepEqual([...data.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(data.readUInt32BE(16), width);
  assert.ok(data.readUInt32BE(20) > 0);
}

test('help and version work without a running site', async t => {
  const dir = await workspace(t);
  for (const args of [[], ['--help']]) {
    const help = await invoke(dir, ...args);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /--widths/);
    assert.match(help.stdout, /--out/);
  }
  const version = await invoke(dir, '--version');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(version.code, 0);
  assert.ok(version.stdout.includes(pkg.version));
  assert.deepEqual(await readdir(dir), []);
});

test('rejects invalid destinations, widths and unknown flags before creating a report', async t => {
  const dir = await workspace(t);
  const local = 'http://127.0.0.1:4176/';
  for (const args of [
    ['https://example.invalid/'], ['file:///index.html'], ['http://name@localhost/'],
    [local + '?test=1'], [local + '#demo'], [local, '--bogus'],
    [local, '--widths', '239'], [local, '--widths', '2561'],
    [local, '--widths', '375,nope'], [local, '--widths', '375,375'],
    [local, '--widths', '320,330,340,350,360,370,380,390,400'],
  ]) {
    const run = await invoke(dir, ...args);
    assert.equal(run.code, 2, args.join(' '));
    assert.ok(run.stderr.trim().length > 0);
  }
  assert.deepEqual(await readdir(dir), []);
});

test('never overwrites an existing output directory', async t => {
  const dir = await workspace(t);
  const file = join(dir, 'index.html');
  await writeFile(file, 'Existing content');
  const url = await page(t, '<!doctype html><p>Clean</p>');
  const run = await invoke(dir, url, '--out', dir);
  assert.equal(run.code, 2);
  assert.deepEqual(await readdir(dir), ['index.html']);
  assert.equal(await readFile(file, 'utf8'), 'Existing content');
});

test('the demo ticket fails on phones; the CSS preview fits phones and desktop', async t => {
  const source = await readFile(example, 'utf8');
  let served = source;
  const url = await serve(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(served);
  });
  const { out, report } = await scan(t, url, '320,375,768');
  assert.equal(report.status, 'fixed');
  assert.equal(report.url, url);
  assert.deepEqual(report.results.map(r => r.before.overflow), [280, 225, 0]);
  assert.ok(report.results[1].before.culprits.some(c => c.selector.includes('pass')));
  assert.match(report.css, /pass/);
  assert.doesNotMatch(report.css, /overflow(?:-x)?\s*:\s*(?:hidden|clip)|display\s*:\s*none/i);
  assert.equal((await readFile(join(out, 'fix.css'), 'utf8')).trim(), report.css.trim());
  const html = await readFile(join(out, 'index.html'), 'utf8');
  for (const point of report.results) {
    assert.equal(point.after.overflow, 0);
    for (const image of [point.beforeImage, point.afterImage]) {
      assert.ok(html.includes(image), image);
      await checkPng(out, image, point.width);
    }
  }
  assert.equal(await readFile(example, 'utf8'), source);
  // Only after the operator applies the suggestion should the CLI exit 0.
  served = source.replace('</head>', '<style>' + report.css + '</style></head>');
  const rerun = await scan(t, url, '320,375,768', 0);
  assert.equal(rerun.report.status, 'pass');
  assert.ok(rerun.report.results.every(point => point.before.overflow === 0));
});

test('intentional scrolling inside a container is not page-level overflow', async t => {
  const url = await page(t, `<!doctype html><style>
    body { margin: 0 }
    .rail { overflow-x: auto }
    .item { width: 900px; height: 40px }
  </style><div class="rail"><div class="item">Wide table</div></div>`);
  const { out, report } = await scan(t, url, '375', 0);
  assert.equal(report.status, 'pass');
  assert.equal(report.results[0].before.overflow, 0);
  assert.equal(report.results[0].after, null);
  assert.ok(!report.css);
  assert.ok(!(await readdir(out)).includes('fix.css'));
  await checkPng(out, report.results[0].beforeImage, 375);
});

test('unresolved generated content does not export a misleading fix', async t => {
  const url = await page(t, `<!doctype html><style>
    article::after { content: ""; display: block; width: 1000px; height: 15px }
  </style><article>Generated content</article>`);
  const { out, report } = await scan(t, url, '375');
  assert.equal(report.status, 'unresolved');
  assert.ok(report.results[0].before.overflow > 0);
  assert.ok(!report.css);
  assert.ok(!(await readdir(out)).includes('fix.css'));
});

test('a different loopback port and same-origin writes never reach the servers', async t => {
  const hits = [];
  const other = await serve(t, (req, res) => {
    hits.push('other port: ' + req.method);
    res.writeHead(204).end();
  });
  const url = await serve(t, (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') hits.push(req.method);
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<!doctype html><img alt="offline" src="${other}picture.png">
      <script>fetch('/submit', { method: 'POST' }).catch(() => {})</script>`);
  });
  const { report } = await scan(t, url, '375', 0);
  assert.deepEqual(hits, []);
  assert.ok(report.blockedRequests >= 1);
});

test('long text and oversized media get separate rules and a shared retest', async t => {
  const url = await page(t, `<!doctype html>
    <p id="slug">${'x'.repeat(115)}</p>
    <canvas class="chart" width="640" height="180"></canvas>`);
  const { report } = await scan(t, url, '375,1280');
  assert.equal(report.status, 'fixed');
  const issues = report.results[0].before.culprits;
  assert.ok(issues.some(c => c.kind === 'text' && c.selector === '#slug'));
  assert.ok(issues.some(c => c.kind === 'media' && c.selector === '.chart'));
  assert.match(report.css, /overflow-wrap:\s*anywhere/);
  assert.match(report.css, /height:\s*auto/);
  assert.ok(report.results.every(r => r.after.overflow === 0));
});

test('refuses to trade page overflow for newly clipped content', async t => {
  const url = await page(t, `<!doctype html><style>
    .card { width: 680px; overflow: hidden }
    .content { width: 590px; height: 50px }
  </style><div class="card"><div class="content">Keep me visible.</div></div>`);
  const { out, report } = await scan(t, url, '375');
  assert.equal(report.status, 'unresolved');
  assert.match(report.notes.join(' '), /clipped/i);
  assert.ok(!report.css);
  assert.ok(!(await readdir(out)).includes('fix.css'));
});

test('an RTL page identifies the overflowing left edge', async t => {
  const url = await page(t, `<!doctype html><html dir="rtl">
    <style>body { margin: 0 } #banner { width: 625px }</style>
    <div id="banner">مرحبا</div></html>`);
  const { report } = await scan(t, url, '375');
  assert.equal(report.status, 'fixed');
  const [point] = report.results;
  assert.equal(point.before.overflow, 250);
  assert.equal(point.before.culprits[0].selector, '#banner');
  assert.equal(point.after.overflow, 0);
});

test('a same-origin redirect cannot substitute an unrelated page', async t => {
  const visits = [];
  const url = await serve(t, (req, res) => {
    visits.push(req.url);
    if (req.url === '/') res.writeHead(302, { Location: '/login' }).end();
    else res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>Not the requested route</p>');
  });
  const dir = await workspace(t);
  const run = await invoke(dir, url, '--widths', '375');
  assert.equal(run.code, 2);
  assert.ok(visits.includes('/'));
  assert.ok(!visits.includes('/login'));
});

test('same-origin stylesheets are loaded and their rules are measured', async t => {
  let stylesLoaded = 0;
  const url = await serve(t, (req, res) => {
    if (req.url === '/app.css') {
      stylesLoaded++;
      res.writeHead(200, { 'Content-Type': 'text/css' });
      res.end('body { margin: 0 } .billing { width: 700px }');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><link rel="stylesheet" href="/app.css"><div class="billing">Billing</div>');
  });
  const { report } = await scan(t, url, '375');
  assert.ok(stylesLoaded > 0);
  assert.equal(report.status, 'fixed');
  assert.equal(report.results[0].before.overflow, 325);
  assert.equal(report.results[0].after.overflow, 0);
});

test('server errors and non-HTML responses never pass as clean pages', async t => {
  const dir = await workspace(t);
  const url = await serve(t, (req, res) => {
    if (req.url === '/data') res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
    else res.writeHead(404, { 'Content-Type': 'text/html' }).end('<p>Missing page</p>');
  });
  for (const suffix of ['data', 'missing']) {
    const run = await invoke(dir, url + suffix, '--widths', '375', '--out', suffix);
    assert.equal(run.code, 2);
    assert.ok(run.stderr.trim().length > 0);
  }
});

test('a crowded flex row can wrap without hiding its buttons', async t => {
  const url = await page(t, `<!doctype html><style>
    body { margin: 0 }
    .tools { display: flex }
    .tools button { flex: 0 0 180px; height: 44px }
  </style><nav class="tools"><button>One</button><button>Two</button><button>Three</button></nav>`);
  const { report } = await scan(t, url, '375,768');
  assert.equal(report.status, 'fixed');
  assert.match(report.css, /\.tools\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.ok(report.results.every(r => r.after.overflow === 0));
});

test('the element inspection limit prevents an automatic fix', async t => {
  const url = await page(t, `<!doctype html>
    <div class="offer" style="width: 800px">An obvious issue</div>
    ${'<span hidden></span>'.repeat(5000)}`);
  const { report } = await scan(t, url, '375');
  assert.equal(report.status, 'unresolved');
  assert.equal(report.results[0].before.limited, true);
  assert.match(report.notes.join(' '), /5,000/);
  assert.ok(!report.css);
});
