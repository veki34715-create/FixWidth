import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const html = await readFile(new URL('./index.html', import.meta.url));
const port = 4176;
const host = '127.0.0.1';
const server = createServer((req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (!['/', '/index.html'].includes(req.url)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    'Cache-Control': 'no-store',
  });
  res.end(req.method === 'HEAD' ? undefined : html);
});

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE'
    ? 'Port 4176 is in use. Stop the other process or run FixWidth against your own local app.'
    : 'Could not start the local example server.');
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log(`Sample ticket: http://${host}:${port}/`);
  console.log('In another terminal, run: node src/cli.mjs http://127.0.0.1:4176/');
  console.log('The ticket intentionally overflows at phone widths. Press Ctrl+C to stop.');
});
