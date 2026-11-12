// Tiny local preview server for dist/ (mirrors the CloudFront index.html rewrite).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
const dist = new URL('../dist/', import.meta.url).pathname, port = process.env.PORT || 8080;
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.csv': 'text/csv; charset=utf-8' };
createServer(async (req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (p.endsWith('/')) p += 'index.html'; else if (!extname(p)) p += '/index.html';
  try { res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); res.end(await readFile(join(dist, p))); }
  catch { res.writeHead(404, { 'content-type': types['.html'] }); res.end(await readFile(join(dist, '404.html'))); }
}).listen(port, () => console.log(`http://localhost:${port}`));
