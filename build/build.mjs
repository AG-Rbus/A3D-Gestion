// Empaquetado: genera dist/ (index.html + app.js + styles.css) para abrir con doble clic, sin servidor.
// Chrome bloquea los módulos ES desde file://, por eso se empaqueta todo en un único script clásico.
// Uso: npm run build

import { build } from 'esbuild';
import { copyFile, mkdir, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(raiz, 'dist');
await mkdir(dist, { recursive: true });

await build({
  entryPoints: [path.join(raiz, 'src/ui/main.js')],
  outfile: path.join(dist, 'app.js'),
  bundle: true,
  format: 'iife',
  target: ['chrome110'],
  minify: false,      // legible y depurable; el peso no es un problema en uso local
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info'
});

await copyFile(path.join(raiz, 'src/ui/index.html'), path.join(dist, 'index.html'));
await copyFile(path.join(raiz, 'src/ui/styles.css'), path.join(dist, 'styles.css'));
for (const f of ['manifest.webmanifest', 'sw.js', 'icono-192.png', 'icono-512.png']) await copyFile(path.join(raiz, 'src/ui', f), path.join(dist, f));
// config.js lleva los datos de conexión del usuario: nunca se pisa si ya existe.
await access(path.join(dist, 'config.js')).catch(() => copyFile(path.join(raiz, 'src/ui/config.js'), path.join(dist, 'config.js')));
// dist/prueba-carpeta.html se mantiene tal cual (prueba de viabilidad de la carpeta de OneDrive).
console.log('Listo: abrí dist/index.html con doble clic en Chrome.');
