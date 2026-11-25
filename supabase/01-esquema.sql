-- Mi Taller 3D · Gestión — esquema de base de datos (Supabase / PostgreSQL).
-- ARCHIVO GENERADO por build/generar-sql.mjs: no se edita a mano.
-- Ejecutalo UNA vez en Supabase › SQL Editor.

-- Cada registro de la aplicación es un documento JSON; "seq" ordena los cambios y permite sincronizar de forma incremental.
create sequence if not exists public.docs_seq;

create table if not exists public.docs (
  col  text   not null,
  id   text   not null,
  data jsonb  not null,
  seq  bigint not null,
  primary key (col, id)
);
create index if not exists docs_seq_idx on public.docs (seq);

-- Metadatos del servidor (época: cambia al restaurar un respaldo completo para que los dispositivos recarguen todo).
create table if not exists public.servidor_meta (clave text primary key, valor bigint not null);
insert into public.servidor_meta (clave, valor) values ('epoca', 1) on conflict do nothing;

-- Quién puede entrar y con qué permiso: dueno (todo, incluye usuarios y restaurar), colaborador (carga y edita), lectura (solo consulta).
create table if not exists public.perfiles (
  user_id uuid primary key,
  email   text not null,
  rol     text not null check (rol in ('dueno', 'colaborador', 'lectura')),
  creado  timestamptz not null default now()
);

create or replace function public.mi_rol() returns text language sql stable security definer set search_path = public as
$$ select rol from public.perfiles where user_id = auth.uid() $$;

create or replace function public.exigir_rol(variadic p_roles text[]) returns void language plpgsql stable security definer set search_path = public as $$
declare r text := public.mi_rol();
begin
  if r is null then raise exception 'SIN_ACCESO' using errcode = 'P0001'; end if;
  if not (r = any (p_roles)) then raise exception 'SIN_PERMISO' using errcode = 'P0001'; end if;
end $$;

create or replace function public.colecciones_validas() returns text[] language sql immutable as
$$ select array['settings', 'settingsSnapshots', 'priceTierSets', 'counters', 'paymentMethods', 'products', 'productVariants', 'productImages', 'recipes', 'recipeVersions', 'recipeLines', 'materials', 'spools', 'supplies', 'finishedStock', 'stockMovements', 'reservations', 'machines', 'maintenanceLogs', 'productionJobs', 'jobConsumptions', 'customers', 'quotes', 'quoteItems', 'orders', 'orderItems', 'orderStatusHistory', 'payments', 'deliveries', 'savedCatalogs', 'importLogs', 'auditLog', 'operationKeys'] $$;

create or replace function public.colecciones_inmutables() returns text[] language sql immutable as
$$ select array['stockMovements', 'orderStatusHistory', 'payments', 'deliveries', 'maintenanceLogs', 'importLogs', 'auditLog', 'settingsSnapshots'] $$;

-- Cambios desde "p_desde" (o todo, si la época cambió o es la primera carga).
create or replace function public.docs_desde(p_desde bigint, p_epoca bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ep bigint; completo boolean; filas jsonb; maxseq bigint;
begin
  perform public.exigir_rol('dueno', 'colaborador', 'lectura');
  select valor into ep from public.servidor_meta where clave = 'epoca';
  completo := (p_epoca is distinct from ep) or p_desde is null;
  select coalesce(jsonb_agg(jsonb_build_object('col', col, 'id', id, 'data', data, 'seq', seq)), '[]'::jsonb), coalesce(max(seq), 0)
    into filas, maxseq
    from public.docs where completo or seq > p_desde;
  return jsonb_build_object('epoca', ep, 'completo', completo, 'docs', filas,
    'hasta', greatest(maxseq, case when completo then 0 else p_desde end));
end $$;

-- Confirma una transacción de la aplicación de forma atómica.
--   p_lecturas : [{col, id, seq}]  documentos leídos y su versión (0 = no existía)
--   p_cols     : [{col, seq}]      colecciones leídas completas y hasta qué versión se vieron
--   p_escrituras: [{op:'add'|'put', col, id, data}]
-- Si algo cambió desde que el dispositivo leyó, lanza CONFLICT y el dispositivo reintenta con datos frescos.
create or replace function public.confirmar_tx(p_lecturas jsonb, p_cols jsonb, p_escrituras jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; actual bigint; existe boolean; nuevo bigint; res jsonb := '[]'::jsonb;
begin
  perform public.exigir_rol('dueno', 'colaborador');
  perform pg_advisory_xact_lock(730101);
  for r in select * from jsonb_array_elements(coalesce(p_lecturas, '[]'::jsonb)) loop
    select seq into actual from public.docs where col = r->>'col' and id = r->>'id';
    if coalesce(actual, 0) <> (r->>'seq')::bigint then raise exception 'CONFLICT' using errcode = 'P0001'; end if;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p_cols, '[]'::jsonb)) loop
    if exists (select 1 from public.docs where col = r->>'col' and seq > (r->>'seq')::bigint) then raise exception 'CONFLICT' using errcode = 'P0001'; end if;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p_escrituras, '[]'::jsonb)) loop
    if not ((r->>'col') = any (public.colecciones_validas())) then raise exception 'COLECCION:%', r->>'col' using errcode = 'P0001'; end if;
    select exists (select 1 from public.docs where col = r->>'col' and id = r->>'id') into existe;
    if existe and r->>'op' = 'add' then raise exception 'EXISTE:%/%', r->>'col', r->>'id' using errcode = 'P0001'; end if;
    if existe and (r->>'col') = any (public.colecciones_inmutables()) then raise exception 'INMUTABLE:%', r->>'col' using errcode = 'P0001'; end if;
    nuevo := nextval('public.docs_seq');
    insert into public.docs (col, id, data, seq) values (r->>'col', r->>'id', r->'data', nuevo)
      on conflict (col, id) do update set data = excluded.data, seq = excluded.seq;
    res := res || jsonb_build_array(jsonb_build_object('col', r->>'col', 'id', r->>'id', 'seq', nuevo));
  end loop;
  return res;
end $$;

-- Reemplaza TODO el contenido (restaurar respaldo / migrar). Sube la época para que todos los dispositivos recarguen.
create or replace function public.reemplazar_todo(p_datos jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text; n bigint := 0; k bigint;
begin
  perform public.exigir_rol('dueno');
  perform pg_advisory_xact_lock(730101);
  delete from public.docs where true; -- el "where true" es necesario: Supabase bloquea DELETE sin WHERE
  for c in select jsonb_object_keys(p_datos) loop
    if not (c = any (public.colecciones_validas())) then continue; end if;
    -- Inserción en bloque: mucho más rápida que registro por registro (los respaldos grandes no vencen el tiempo máximo).
    insert into public.docs (col, id, data, seq)
      select c, d->>'id', d, nextval('public.docs_seq') from jsonb_array_elements(p_datos->c) as d;
    get diagnostics k = row_count; n := n + k;
  end loop;
  update public.servidor_meta set valor = valor + 1 where clave = 'epoca';
  return jsonb_build_object('registros', n);
end $$;

-- ---------- Usuarios y permisos ----------
create or replace function public.mi_perfil() returns jsonb language sql stable security definer set search_path = public as
$$ select to_jsonb(p) - 'user_id' - 'creado' from public.perfiles p where user_id = auth.uid() $$;

-- El primer usuario que entra (cuando todavía no hay ninguno) pasa a ser el dueño.
create or replace function public.reclamar_dueno() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'SIN_ACCESO' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(730102);
  if exists (select 1 from public.perfiles) then raise exception 'YA_HAY_DUENO' using errcode = 'P0001'; end if;
  insert into public.perfiles (user_id, email, rol) values (auth.uid(), coalesce(auth.jwt() ->> 'email', ''), 'dueno');
  return public.mi_perfil();
end $$;

create or replace function public.listar_usuarios() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.exigir_rol('dueno');
  return (select coalesce(jsonb_agg(jsonb_build_object('email', email, 'rol', rol) order by creado), '[]'::jsonb) from public.perfiles);
end $$;

-- El usuario debe existir antes en Supabase › Authentication › Users (así nadie se registra solo).
create or replace function public.asignar_rol(p_email text, p_rol text) returns void language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  perform public.exigir_rol('dueno');
  if p_rol not in ('dueno', 'colaborador', 'lectura') then raise exception 'ROL_INVALIDO' using errcode = 'P0001'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then raise exception 'USUARIO_INEXISTENTE' using errcode = 'P0001'; end if;
  if p_rol <> 'dueno' and exists (select 1 from public.perfiles where user_id = uid and rol = 'dueno')
     and (select count(*) from public.perfiles where rol = 'dueno') = 1 then raise exception 'ULTIMO_DUENO' using errcode = 'P0001'; end if;
  insert into public.perfiles (user_id, email, rol) values (uid, lower(trim(p_email)), p_rol)
    on conflict (user_id) do update set rol = excluded.rol;
end $$;

create or replace function public.quitar_usuario(p_email text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.exigir_rol('dueno');
  if exists (select 1 from public.perfiles where lower(email) = lower(trim(p_email)) and rol = 'dueno') and (select count(*) from public.perfiles where rol = 'dueno') = 1
    then raise exception 'ULTIMO_DUENO' using errcode = 'P0001'; end if;
  delete from public.perfiles where lower(email) = lower(trim(p_email));
end $$;

-- ---------- Permisos de la base: nadie toca las tablas directamente; todo pasa por las funciones de arriba ----------
alter table public.docs enable row level security;
alter table public.perfiles enable row level security;
alter table public.servidor_meta enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.docs, public.perfiles, public.servidor_meta from anon, authenticated;
    revoke execute on all functions in schema public from public, anon;
    grant execute on function public.docs_desde(bigint, bigint), public.confirmar_tx(jsonb, jsonb, jsonb), public.reemplazar_todo(jsonb),
      public.mi_perfil(), public.reclamar_dueno(), public.listar_usuarios(), public.asignar_rol(text, text), public.quitar_usuario(text) to authenticated;
    grant usage on sequence public.docs_seq to authenticated;
  end if;
end $$;

-- ---------- Fotos: un depósito privado "imagenes", accesible solo para quienes tienen perfil ----------
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public) values ('imagenes', 'imagenes', false) on conflict (id) do nothing;
    drop policy if exists imagenes_leer on storage.objects;
    drop policy if exists imagenes_subir on storage.objects;
    drop policy if exists imagenes_actualizar on storage.objects;
    drop policy if exists imagenes_borrar on storage.objects;
    create policy imagenes_leer on storage.objects for select to authenticated using (bucket_id = 'imagenes' and public.mi_rol() is not null);
    create policy imagenes_subir on storage.objects for insert to authenticated with check (bucket_id = 'imagenes' and public.mi_rol() in ('dueno', 'colaborador'));
    create policy imagenes_actualizar on storage.objects for update to authenticated using (bucket_id = 'imagenes' and public.mi_rol() in ('dueno', 'colaborador'));
    create policy imagenes_borrar on storage.objects for delete to authenticated using (bucket_id = 'imagenes' and public.mi_rol() in ('dueno', 'colaborador'));
  end if;
end $$;
