import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const hash = value => createHash('sha256').update(value).digest('hex');
const lifeline = 86400;
const staticFiles = new Map([
  ['/', ['index.html', 'text/html']],
  ['/client.js', ['client.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);
class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const reject = (status, message) => { throw new RequestError(status, message); };
const invalid = message => reject(400, message);
function label(value, max, optional = false) {
  if (typeof value !== 'string' || value.trim().length > max || (!optional && !value.trim())) {
    invalid('Проверьте длину текстовых полей.');
  }
  return value.trim();
}
function integer(value, low = 1, high = 100_000_000_000) {
  if (!Number.isSafeInteger(value) || value < low || value > high) invalid('Проверьте сумму или идентификатор.');
  return value;
}
function kind(value) {
  if (!['income', 'expense'].includes(value)) invalid('Выберите тип операции.');
  return value;
}
function date(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) invalid('Укажите корректную дату.');
  const result = new Date(value);
  if (!Number.isFinite(+result) || result.toISOString().slice(0, 10) !== value) invalid('Укажите корректную дату.');
  return value;
}
async function body(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    reject(415, 'Ожидается JSON.');
  }
  const chunks = [];
  let length = 0;
  let oversized = false;
  for await (const chunk of req) {
    length += chunk.length;
    oversized ||= length > 16384;
    if (!oversized) chunks.push(chunk);
  }
  if (oversized) reject(413, 'Запрос слишком большой.');
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { invalid('Некорректный JSON.'); }
  if (!value || Array.isArray(value) || typeof value !== 'object') invalid('Ожидается объект JSON.');
  return value;
}
const send = (res, status, value) => {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(value === undefined ? undefined : JSON.stringify(value));
};

export function createApp(filename, { secureCookie = false } = {}) {
  if (filename !== ':memory:') mkdirSync(dirname(resolve(filename)), {recursive: true});
  const db = new DatabaseSync(filename);
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const cookie = (token, age) => 'ft=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age +
    (secureCookie ? '; Secure' : '');
  const now = () => Math.floor(Date.now() / 1000);

  function overview(owner, q) {
    const where = ['o.owner=?'];
    const args = [owner];
    const add = (clause, value) => { where.push(clause); args.push(value); };
    const from = q.get('from');
    const to = q.get('to');
    if (from) add('o.day>=?', date(from));
    if (to) add('o.day<=?', date(to));
    if (from && to && from > to) invalid('Дата начала позже даты окончания.');
    if (q.get('account')) add('o.account=?', integer(Number(q.get('account'))));
    if (q.get('category')) add('o.category=?', integer(Number(q.get('category'))));
    if (q.get('kind')) add('o.kind=?', kind(q.get('kind')));
    const filter = where.join(' AND ');
    const rows = all('SELECT o.*, a.name AS accountName, c.name AS categoryName FROM operations o ' +
      'JOIN accounts a ON a.id=o.account JOIN categories c ON c.id=o.category WHERE ' +
      filter + ' ORDER BY o.day DESC, o.id DESC', ...args);
    const accounts = all("SELECT a.id,a.name,a.initial,a.initial+COALESCE(SUM(CASE o.kind WHEN 'income' THEN o.amount ELSE -o.amount END),0) AS balance FROM accounts a LEFT JOIN operations o ON o.owner=a.owner AND o.account=a.id WHERE a.owner=? GROUP BY a.id ORDER BY a.id", owner);
    const categories = all('SELECT id,name,kind FROM categories WHERE owner=? ORDER BY name,id', owner);
    const totals = {income: 0, expense: 0};
    const breakdown = new Map();
    for (const row of rows) {
      totals[row.kind] += row.amount;
      if (row.kind === 'expense') {
        breakdown.set(row.categoryName, (breakdown.get(row.categoryName) ?? 0) + row.amount);
      }
    }
    const month = q.get('month') || new Date().toISOString().slice(0, 7);
    date(month + '-01');
    const budgets = all("SELECT b.category,b.amount,c.name,COALESCE(SUM(o.amount),0) AS spent " +
      "FROM budgets b JOIN categories c ON c.id=b.category LEFT JOIN operations o ON o.owner=b.owner " +
      "AND o.category=b.category AND o.kind='expense' AND o.day LIKE b.month||'-%' " +
      "WHERE b.owner=? AND b.month=? GROUP BY b.category ORDER BY c.name", owner, month);
    return {rows, accounts, categories, totals, budgets, month,
      balance: accounts.reduce((sum, a) => sum + a.balance, 0),
      breakdown: [...breakdown].sort((a,b) => b[1] - a[1])};
  }

  async function route(req, res, url) {
    const {pathname: path, searchParams} = url;
    const method = req.method;
    const token = /(?:^|;\s*)ft=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
    if (method === 'POST' && ['/api/register', '/api/login'].includes(path)) {
      const input = await body(req);
      const email = label(input.email, 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('Укажите корректный email.');
      if (typeof input.password !== 'string' || input.password.length < 8 || input.password.length > 128) {
        invalid('Пароль должен содержать от 8 до 128 символов.');
      }
      let user = get('SELECT * FROM users WHERE email=?', email);
      const register = path === '/api/register';
      if (register && user) reject(409, 'Такой email уже зарегистрирован.');
      const salt = user?.salt ?? randomBytes(16).toString('hex');
      const derived = await derive(input.password, salt, 64);
      if (register) {
        db.exec('BEGIN');
        try {
          const id = run('INSERT INTO users(email,salt,password_hash) VALUES(?,?,?)', email, salt, derived.toString('hex')).lastInsertRowid;
          run('INSERT INTO accounts(owner,name,initial) VALUES(?,?,0)', id, 'Основной счёт');
          for (const [name, type] of [['Зарплата','income'],['Продукты','expense'],['Транспорт','expense'],['Жильё','expense']]) {
            run('INSERT INTO categories(owner,name,kind) VALUES(?,?,?)', id, name, type);
          }
          db.exec('COMMIT');
          user = {id, email};
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      } else if (!user || !timingSafeEqual(derived, Buffer.from(user.password_hash, 'hex'))) {
        reject(401, 'Неверный email или пароль.');
      }
      run('DELETE FROM sessions WHERE expires<=? OR token_hash=?', now(), token ? hash(token) : '');
      const next = randomBytes(32).toString('hex');
      run('INSERT INTO sessions VALUES(?,?,?)', hash(next), user.id, now() + lifeline);
      res.setHeader('Set-Cookie', cookie(next, lifeline));
      return send(res, register ? 201 : 200, {email});
    }
    const user = token && get('SELECT u.id,u.email FROM sessions s JOIN users u ON u.id=s.owner WHERE s.token_hash=? AND s.expires>?', hash(token), now());
    if (!user) reject(401, 'Войдите в аккаунт.');
    const owner = user.id;
    if (path === '/api/logout' && method === 'POST') {
      await body(req);
      run('DELETE FROM sessions WHERE token_hash=?', hash(token));
      res.setHeader('Set-Cookie', cookie('', 0));
      return send(res, 204);
    }
    if (path === '/api/me' && method === 'GET') return send(res, 200, {email: user.email});
    if (path === '/api/overview' && method === 'GET') return send(res, 200, overview(owner, searchParams));

    const match = /^\/api\/(accounts|categories|operations)(?:\/([1-9]\d*))?$/.exec(path);
    if (match) {
      const [, table, key] = match;
      const id = key ? integer(Number(key)) : null;
      if (id && ['PUT', 'DELETE'].includes(method) && !get('SELECT 1 FROM ' + table + ' WHERE owner=? AND id=?', owner, id)) {
        reject(404, 'Запись не найдена.');
      }
      if (id && method === 'DELETE') {
        run('DELETE FROM ' + table + ' WHERE owner=? AND id=?', owner, id);
        return send(res, 204);
      }
      if ((!id && method === 'POST') || (id && method === 'PUT')) {
        const input = await body(req);
        let columns;
        let values;
        if (table === 'accounts') {
          columns = ['name','initial'];
          values = [label(input.name, 60), integer(input.initial, -100_000_000_000)];
        } else if (table === 'categories') {
          columns = ['name','kind'];
          values = [label(input.name, 60), kind(input.kind)];
        } else {
          columns = ['account','category','kind','amount','day','note'];
          values = [integer(input.account),integer(input.category),kind(input.kind),integer(input.amount),date(input.day),label(input.note ?? '', 240, true)];
          if (!get('SELECT 1 FROM accounts WHERE owner=? AND id=?', owner, values[0]) ||
              !get('SELECT 1 FROM categories WHERE owner=? AND id=? AND kind=?', owner, values[1], values[2])) {
            invalid('Выберите свой счёт и категорию нужного типа.');
          }
        }
        if (id) {
          run('UPDATE ' + table + ' SET ' + columns.map(c => c + '=?').join(',') + ' WHERE owner=? AND id=?', ...values, owner, id);
          return send(res, 200, {id});
        }
        const result = run('INSERT INTO ' + table + '(owner,' + columns.join(',') + ') VALUES(' +
          Array(columns.length + 1).fill('?').join(',') + ')', owner, ...values);
        return send(res, 201, {id: result.lastInsertRowid});
      }
    }
    if (path === '/api/budgets' && ['PUT','DELETE'].includes(method)) {
      const input = await body(req);
      const month = date(String(input.month) + '-01').slice(0, 7);
      const category = integer(input.category);
      if (method === 'DELETE') {
        if (!run('DELETE FROM budgets WHERE owner=? AND month=? AND category=?', owner, month, category).changes) reject(404,'Бюджет не найден.');
        return send(res, 204);
      }
      if (!get("SELECT 1 FROM categories WHERE owner=? AND id=? AND kind='expense'",owner,category)) invalid('Выберите свою категорию расходов.');
      const amount = integer(input.amount);
      run('INSERT INTO budgets(owner,month,category,amount) VALUES(?,?,?,?) ON CONFLICT(owner,month,category) DO UPDATE SET amount=excluded.amount', owner,month,category,amount);
      return send(res, 200, {category,month,amount});
    }
    reject(404, 'Маршрут не найден.');
  }

  const server = createServer({requestTimeout: 15000}, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        if (req.headers['sec-fetch-site'] === 'cross-site' ||
            (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) reject(403, 'Запрос от другого сайта.');
        await route(req, res, url);
      } else {
        const file = staticFiles.get(url.pathname);
        if (!file || req.method !== 'GET') reject(404,'Страница не найдена.');
        res.writeHead(200, {'Content-Type': file[1] + '; charset=utf-8'});
        res.end(readFileSync(new URL('./public/' + file[0], import.meta.url)));
      }
    } catch (error) {
      if (error instanceof RequestError) send(res, error.status, {error: error.message});
      else if (error.errcode === 2067) send(res, 409, {error:'Такая запись уже существует.'});
      else if ([787,1811].includes(error.errcode)) send(res, 409, {error:'Запись используется в операциях или бюджетах.'});
      else { console.error(error); send(res, 500, {error:'Внутренняя ошибка сервера.'}); }
    }
  });
  server.on('close', () => db.close());
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '127.0.0.1';
  createApp(process.env.DB_FILE ?? './data/fintrack.db', {secureCookie: process.env.SECURE_COOKIE === '1'})
    .listen(port, host, () => console.log('FinTrack: http://' + host + ':' + port));
}
