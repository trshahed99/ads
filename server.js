'use strict';
// Zero-dependency server. Run: BOT_TOKEN=123:ABC node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN || '';            // from BotFather. Never put it in client files.
const ADMIN_ID = Number(process.env.ADMIN_ID || 8853172010);
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*'; // set to your page URL if the page is hosted elsewhere
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'ad-config.json');

const DEFAULTS = { monetag: true, monetag_pop: true, giga: true, monetag_inapp: false };
const FILES = {
  '/': 'index.html', '/index.html': 'index.html',
  '/style.css': 'style.css', '/script.js': 'script.js'
};
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

let config = { ...DEFAULTS };
try {
  config = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) };
} catch (e) { /* first run */ }

function verifyInitData(initData) {
  if (!initData || !BOT_TOKEN) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => k + '=' + v)
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const calc = crypto.createHmac('sha256', secret).update(check).digest('hex');
  const a = Buffer.from(calc, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const age = Date.now() / 1000 - Number(params.get('auth_date'));
  if (!(age >= 0 && age < 86400)) return null;
  try { return JSON.parse(params.get('user')); } catch (e) { return null; }
}

function send(res, status, body, type) {
  res.writeHead(status, {
    'Content-Type': type || 'application/json',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Headers': 'Content-Type, X-Telegram-Init-Data',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 10000) { reject(new Error('too-big')); req.destroy(); }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');

  if (req.method === 'OPTIONS') return send(res, 204, '');

  if (pathname === '/api/config') {
    if (req.method === 'GET') return send(res, 200, { ads: config });

    if (req.method === 'POST') {
      const user = verifyInitData(req.headers['x-telegram-init-data']);
      if (!user) return send(res, 401, { error: 'unverified' });
      if (Number(user.id) !== ADMIN_ID) return send(res, 403, { error: 'not-admin' });
      try {
        const incoming = JSON.parse(await readBody(req)).ads || {};
        Object.keys(DEFAULTS).forEach((k) => {
          if (typeof incoming[k] === 'boolean') config[k] = incoming[k];
        });
        fs.writeFileSync(DATA_FILE, JSON.stringify(config));
        return send(res, 200, { ads: config });
      } catch (e) {
        return send(res, 400, { error: 'bad-request' });
      }
    }
  }

  const file = FILES[pathname];
  if (file && req.method === 'GET') {
    return fs.readFile(path.join(__dirname, file), (err, buf) => {
      if (err) return send(res, 500, 'Server error', 'text/plain');
      send(res, 200, buf, TYPES[path.extname(file)] + '; charset=utf-8');
    });
  }
  send(res, 404, 'Not found', 'text/plain');
}).listen(PORT, () => console.log('Running on port ' + PORT + (BOT_TOKEN ? '' : ' (BOT_TOKEN missing: admin saving will fail)')));
