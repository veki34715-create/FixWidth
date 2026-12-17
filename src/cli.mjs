#!/usr/bin/env node
import { lstat, readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const defaultWidths = [320, 375, 430, 768, 1024, 1440];
const help = [
  'FixWidth · Find and preview fixes for horizontal page overflow.',
  '',
  'Usage: fixwidth <local-url> [--widths px,px] [--out new-directory] [--json]',
  'Example: fixwidth http://127.0.0.1:4176/ --widths 320,375,768',
  '',
  '  --widths   1–8 distinct widths from 240 to 2560. Default: ' + defaultWidths.join(','),
  '  --out      New output directory. Default: ./fixwidth-report',
  '  --json     Print the JSON report instead of the terminal summary.',
  '  --help     Show this help.',
  '  --version  Print the installed version.',
  '',
  'Only use a trusted local app with disposable test data. The page runs JavaScript.',
  'Use a direct localhost, 127.0.0.1 or [::1] URL with no query or fragment.',
  'Exit 0: fits. 1: original page overflows, even if a preview fits. 2: error.',
].join('\n');

class InputError extends Error {}

function options(args) {
  const [url, ...flags] = args;
  const opts = { url, json: false, widths: defaultWidths, out: 'fixwidth-report' };
  const seen = new Set();
  while (flags.length) {
    const flag = flags.shift();
    if (seen.has(flag)) throw new InputError('Duplicate option. See --help.');
    seen.add(flag);
    if (flag === '--json') opts.json = true;
    else if (flag === '--widths' || flag === '--out') {
      const value = flags.shift();
      if (!value || value.startsWith('--')) throw new InputError('Missing value for ' + flag + '.');
      if (flag === '--out') opts.out = value;
      else {
        const parts = value.split(',');
        if (parts.length > 8 || new Set(parts).size !== parts.length ||
            parts.some(p => !/^[1-9]\d{2,3}$/.test(p) || +p < 240 || +p > 2560)) {
          throw new InputError('Provide 1–8 distinct widths from 240 to 2560, separated by commas.');
        }
        opts.widths = parts.map(Number);
      }
    } else throw new InputError('Unknown option. See --help.');
  }
  opts.out = resolve(opts.out);
  return opts;
}

function summary(report, out) {
  const lines = ['FixWidth · Original page → CSS preview', ''];
  for (const point of report.results) {
    const px = point.width.toString().padStart(4) + 'px';
    const original = point.before.overflow ? '+' + point.before.overflow + 'px overflow' : 'fits';
    lines.push('  ' + px + '   ' + original + (point.after ? ' → fits' : ''));
    for (const issue of point.before.culprits.slice(0, 3)) {
      lines.push('           ' + (issue.selector || '(inspect manually)') + '  +' + issue.excess + 'px');
    }
  }
  lines.push('');
  if (report.status === 'fixed') {
    lines.push('Preview fits all tested widths. Review fix.css before applying it.', '', report.css);
  } else if (report.status === 'unresolved') {
    lines.push('No verified CSS fix.', ...report.notes.slice(0, 3));
  } else lines.push('No horizontal page overflow at the tested widths.');
  if (report.blockedRequests) lines.push('Blocked requests: ' + report.blockedRequests + '. The page may look different.');
  lines.push('Report: ' + join(out, 'index.html'));
  return lines.join('\n').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '');
}

async function main(args) {
  if (!args.length || (args.length === 1 && args[0] === '--help')) {
    console.log(help);
    return 0;
  }
  if (args.length === 1 && args[0] === '--version') {
    const file = new URL('../package.json', import.meta.url);
    console.log(JSON.parse(await readFile(file, 'utf8')).version);
    return 0;
  }
  const opts = options(args);
  const existing = await lstat(opts.out).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) throw new InputError('Output already exists. Use --out with a new directory.');

  const { audit, AuditError } = await import('./audit.mjs');
  const { render } = await import('./report.mjs');
  const { report, images } = await audit(opts.url, opts.widths).catch(error => {
    if (error instanceof AuditError) throw new InputError(error.message);
    throw error;
  });

  // Exclusive creation avoids replacing an existing report or its files.
  await mkdir(opts.out, { mode: 0o700 });
  const put = (name, data) => writeFile(join(opts.out, name), data, { mode: 0o600, flag: 'wx' });
  for (const [name, data] of images) await put(name, data);
  if (report.css) await put('fix.css', report.css);
  const json = JSON.stringify(report, null, 2);
  await put('report.json', json + '\n');
  await put('index.html', render(report));
  console.log(opts.json ? json : summary(report, opts.out));
  return report.status === 'pass' ? 0 : 1;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  let message = 'Audit failed. Check your local server, browser and output directory.';
  if (error instanceof InputError) message = error.message;
  else if (error.code === 'ERR_MODULE_NOT_FOUND') message = 'Install dependencies with npm ci first.';
  else if (['EACCES', 'ENOENT', 'EEXIST', 'ENOTDIR'].includes(error.code)) {
    message = 'Use --out with a new directory under a writable, existing parent.';
  }
  console.error('FixWidth: ' + message);
  process.exitCode = 2;
}
