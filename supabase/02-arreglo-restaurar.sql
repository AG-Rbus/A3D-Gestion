-- Arreglo puntual: vuelve a crear SOLO la función que restaura respaldos (reemplazar_todo).
-- Pegalo en Supabase › SQL Editor y ejecutalo. Es seguro repetirlo.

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

-- Verificación: debe devolver una fila con 'ok' (la función ya usa "where true").
select case when prosrc like '%delete from public.docs where true%' then 'ok' else 'VIEJA' end as estado from pg_proc where proname = 'reemplazar_todo';
