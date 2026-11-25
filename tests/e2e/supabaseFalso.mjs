// Supabase simulado para las pruebas de punta a punta: habla el mismo protocolo (auth, RPC, storage) pero con
// PostgreSQL real en memoria (PGlite) y el esquema generado. Solo para pruebas.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const ESQUEMA = readFileSync(new URL('../../supabase/01-esquema.sql', import.meta.url), 'utf8');
const TIPOS = { p_desde: 'bigint', p_epoca: 'bigint', p_email: 'text', p_rol: 'text' };

export async function iniciarSupabaseFalso({ puerto = 54321, usuarios = {} } = {}) {
  const db = new PGlite();
  await db.exec(`create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('email', (select email from auth.users where id = auth.uid())) $$;`);
  await db.exec(ESQUEMA);
  const cuentas = new Map(); // email -> { id, password }
  let n = 0;
  const crearUsuario = async (email, password) => {
    const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
    cuentas.set(email, { id, password });
    await db.query('insert into auth.users values ($1, $2)', [id, email]);
  };
  for (const [e, p] of Object.entries(usuarios)) await crearUsuario(e, p);
  const blobs = new Map();
  let cola = Promise.resolve();
  const serializar = (fn) => { const p = cola.then(fn, fn); cola = p.catch(() => {}); return p; };
  const solicitudes = [];

  const leer = (req) => new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });
  const enviar = (res, estado, cuerpo, tipo = 'application/json') => {
    res.writeHead(estado, { 'Content-Type': tipo, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' });
    res.end(cuerpo === undefined ? undefined : (Buffer.isBuffer(cuerpo) || typeof cuerpo === 'string') ? cuerpo : JSON.stringify(cuerpo));
  };
  const uidDe = (req) => { const m = /^Bearer tok-(.+)$/.exec(req.headers.authorization || ''); return m ? m[1] : null; };

  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'OPTIONS') return enviar(res, 204);
    const cuerpo = await leer(req);
    solicitudes.push(`${req.method} ${url.pathname}`);
    try {
      if (url.pathname === '/auth/v1/token') {
        const j = JSON.parse(cuerpo.toString() || '{}');
        if (url.searchParams.get('grant_type') === 'refresh_token') {
          const dueno = [...cuentas.entries()].find(([, c]) => `ref-${c.id}` === j.refresh_token);
          if (!dueno) return enviar(res, 400, { error_code: 'refresh_token_not_found', msg: 'no' });
          return enviar(res, 200, { access_token: `tok-${dueno[1].id}`, refresh_token: j.refresh_token, expires_in: 3600, user: { email: dueno[0] } });
        }
        const c = cuentas.get(String(j.email).toLowerCase());
        if (!c || c.password !== j.password) return enviar(res, 400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        return enviar(res, 200, { access_token: `tok-${c.id}`, refresh_token: `ref-${c.id}`, expires_in: 3600, user: { email: j.email } });
      }
      if (url.pathname === '/auth/v1/logout') return enviar(res, 204);
      const uid = uidDe(req);
      if (!uid) return enviar(res, 401, { message: 'JWT inválido' });
      const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname);
      if (rpc) {
        const args = JSON.parse(cuerpo.toString() || '{}'); const claves = Object.keys(args);
        return await serializar(async () => {
          await db.query("select set_config('test.uid', $1, false)", [uid]);
          try {
            const r = await db.query(`select public.${rpc[1]}(${claves.map((k, i) => `$${i + 1}::${TIPOS[k] || 'jsonb'}`).join(', ')}) as r`, claves.map((k) => (TIPOS[k] || args[k] === null ? args[k] : JSON.stringify(args[k]))));
            enviar(res, 200, r.rows[0].r === null ? 'null' : r.rows[0].r);
          } catch (e) { enviar(res, 400, { code: 'P0001', message: e.message }); }
        });
      }
      const obj = /^\/storage\/v1\/object\/(?:authenticated\/)?imagenes\/([\w-]+)$/.exec(url.pathname);
      if (obj) {
        if (req.method === 'POST') { blobs.set(obj[1], { cuerpo, tipo: req.headers['content-type'] }); return enviar(res, 200, { Key: obj[1] }); }
        if (req.method === 'GET') { const b = blobs.get(obj[1]); return b ? enviar(res, 200, b.cuerpo, b.tipo) : enviar(res, 404, { error: 'not_found' }); }
        if (req.method === 'DELETE') { blobs.delete(obj[1]); return enviar(res, 200, {}); }
      }
      if (url.pathname === '/storage/v1/object/list/imagenes') return enviar(res, 200, [...blobs.keys()].map((name) => ({ name })));
      enviar(res, 404, { message: 'no existe' });
    } catch (e) { enviar(res, 500, { message: String(e.message) }); }
  });
  await new Promise((ok) => servidor.listen(puerto, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${puerto}`, db, crearUsuario, blobs, solicitudes, cerrar: () => new Promise((ok) => { servidor.close(ok); servidor.closeAllConnections?.(); }) };
}
