# Guía: usar Mi Taller 3D desde el celular (modo nube)

Con el modo nube los datos viven en una base de datos online (Supabase) y el sistema se abre desde una dirección web, en la PC y en el celular, con usuario y contraseña. **No hace falta OneDrive.** Si no completás esta guía, el sistema sigue funcionando como hasta ahora (solo en tu PC).

Tiempo estimado: 30 a 40 minutos, una sola vez. Costo: los planes gratuitos de Supabase y Netlify alcanzan para un taller. Un plan gratuito de Supabase se pausa si pasa una semana sin uso: abrilo de vez en cuando o pasá al plan pago cuando quieras tenerlo siempre activo.

## Paso 1 · Crear el proyecto en Supabase
1. Entrá a **supabase.com**, creá una cuenta y elegí **New project**.
2. Poné un nombre (por ejemplo *taller3d*), una contraseña de base de datos (guardala) y la región más cercana (São Paulo).
3. Esperá un par de minutos a que termine de crearse.

## Paso 2 · Cargar la estructura
1. En Supabase abrí **SQL Editor › New query**.
2. Abrí el archivo `supabase/01-esquema.sql` de este paquete, copiá **todo** su contenido, pegalo y apretá **Run**. Debe decir *Success*.

## Paso 3 · Crear los usuarios
1. En **Authentication › Users › Add user › Create new user**: poné correo y contraseña de **vos** (tildá *Auto confirm user*).
2. Repetí por cada persona que va a usar el sistema.
3. En **Authentication › Sign In / Providers › Email**, apagá **Allow new users to sign up** para que nadie más pueda registrarse.

## Paso 4 · Conectar el sistema
1. En Supabase hacé clic en el botón **Connect** (arriba, en el panel del proyecto): ahí aparecen la **Project URL** y la **Publishable key** (empieza con `sb_publishable_…`). Las claves también están en **Settings › API Keys**. *(Si tu panel todavía muestra la clave "anon public", sirve igual.)*
2. Abrí `dist/config.js` con el Bloc de notas y pegalos:
```
window.CONFIG_3DG = {
  supabaseUrl: 'https://TU-PROYECTO.supabase.co',
  supabaseAnonKey: 'TU-PUBLISHABLE-KEY'
};
```
(La *Publishable key* es pública por diseño. **Nunca** pegues acá la clave *secret* (`sb_secret_…`) ni la *service_role*.)

## Paso 5 · Publicar para abrirlo desde el celular
El celular no puede abrir archivos de tu PC, hay que ponerlo en una dirección web:
1. Entrá a **app.netlify.com/drop** (cuenta gratuita).
2. Arrastrá la carpeta **dist** completa. Te da una dirección tipo `https://algo.netlify.app`.
3. Abrí esa dirección en el celular y en la PC. En el celular, menú de Chrome › **Instalar app** / *Agregar a la pantalla de inicio*.

Cada vez que recibas una versión nueva del sistema, reemplazá la carpeta `dist` (conservando tu `config.js`) y volvé a arrastrarla.

## Paso 6 · Primer ingreso y migración de tus datos
1. Entrá con tu usuario. **El primer usuario que ingresa pasa a ser el dueño.** (Hacelo vos primero.)
2. Si tenés datos en el sistema local: en la versión local andá a **Importar y exportar › Exportar respaldo**. Guardá el archivo `.3dgestion`.
3. En la versión nube andá a **Importar y exportar › Restaurar** y elegí ese archivo. Se suben datos, configuración y fotos.
4. En **Configuración › Usuarios y permisos** dale acceso al resto de las personas (con el mismo correo del paso 3):
   - **Dueño:** todo, incluye usuarios y restaurar respaldos.
   - **Colaborador:** carga y edita.
   - **Solo lectura:** consulta.

## Cosas a tener en cuenta
- **Se necesita internet.** Sin conexión el sistema avisa y no guarda cambios.
- Si dos personas editan lo mismo a la vez, el sistema lo detecta y reintenta; si no puede, avisa.
- Cuando otra persona cambia datos, tu pantalla se actualiza sola (salvo que estés escribiendo algo).
- Bajá un **respaldo** de vez en cuando (Importar y exportar): es tu copia propia fuera del servidor.
- Los cambios quedan registrados a nombre de cada usuario.
- Si olvidás una contraseña: Supabase › Authentication › Users.

## Si recibís una versión nueva
A veces la versión nueva trae cambios en `supabase/01-esquema.sql`. Es seguro volver a pegarlo y ejecutarlo completo en **SQL Editor** (no borra tus datos). Después reemplazá la carpeta `dist` en Netlify conservando tu `config.js`.
