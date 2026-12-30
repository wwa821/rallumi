import http from 'node:http';
import { readFile } from 'node:fs/promises';

const token = (await readFile(process.env.RALLUMI_TOKEN_FILE, 'utf8')).trim();
const mode = process.env.RALLUMI_FIXTURE;
const server = http.createServer((req, res) => {
  if (mode === 'hung') return;
  if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end();
  if (req.method === 'GET' && req.url === '/api/health') {
    return res.writeHead(200).end(JSON.stringify({ app: 'rallumi-preview' }));
  }
  if (mode === 'stale' && req.method === 'POST' && req.url === '/api/shutdown') {
    res.writeHead(200).end('{}');
    server.close(() => process.exit(0));
    return;
  }
  res.writeHead(404).end();
});
server.listen(Number(process.env.ROOM_PORT), '127.0.0.1');
