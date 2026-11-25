// Servidor de pruebas: PostgreSQL real en memoria (PGlite) con el esquema generado + imágenes en memoria.
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { ApiStore } from '../src/repositories/remoto/apiStore.js';

const ESQUEMA = readFileSync(new URL('../supabase/01-esquema.sql', import.meta.url), 'utf8');
const TIPOS = { p_desde: 'bigint', p_epoca: 'bigint', p_email: 'text', p_rol: 'text' };

export async function nuevoServidor() {
  const db = new PGlite();
  // Lo que en Supabase ya existe (esquema "auth"); acá se simula con el usuario "test.uid".
  await db.exec(`create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('email', (select email from auth.users where id = auth.uid())) $$;`);
  await db.exec(ESQUEMA);
  await db.exec(`insert into auth.users values ('00000000-0000-0000-0000-000000000001', 'duena@taller.test');
    insert into public.perfiles (user_id, email, rol) values ('00000000-0000-0000-0000-000000000001', 'duena@taller.test', 'dueno');
    select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false);`);
  const iniciarSesion = async (email) => { const r = await db.query('select id from auth.users where email = $1', [email]); await db.query("select set_config('test.uid', $1, false)", [r.rows[0]?.id ?? '']); };
  const blobs = new Map();
  const rpc = async (nombre, args) => {
    const claves = Object.keys(args);
    const r = await db.query(`select public.${nombre}(${claves.map((k, i) => `$${i + 1}::${TIPOS[k] || 'jsonb'}`).join(', ')}) as r`,
      claves.map((k) => (TIPOS[k] || args[k] === null ? args[k] : JSON.stringify(args[k]))));
    return r.rows[0].r;
  };
  const transporte = {
    rpc,
    blobs: { put: async (h, b) => { blobs.set(h, b); }, get: async (h) => blobs.get(h), remove: async (h) => { blobs.delete(h); }, list: async () => [...blobs.keys()] }
  };
  return { db, transporte, iniciarSesion, dispositivo: () => new ApiStore(transporte, { intervaloMs: 0 }).init() };
}
