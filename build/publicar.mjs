// Arma la versión para GitHub Pages en docs/ (Pages → «Deploy from a branch» → main /docs).
// Uso: npm run publicar   — genera dist/, lo copia a docs/ y pone la conexión a Supabase de config.nube.js.
import { execFileSync } from 'node:child_process';
import { cp, rm, copyFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
execFileSync(process.execPath, [path.join(raiz, 'build/build.mjs')], { stdio: 'inherit' });
const destino = path.join(raiz, 'docs');
await rm(destino, { recursive: true, force: true });
await cp(path.join(raiz, 'dist'), destino, { recursive: true });
await copyFile(path.join(raiz, 'config.nube.js'), path.join(destino, 'config.js'));
await rm(path.join(destino, 'prueba-carpeta.html'), { force: true });
await writeFile(path.join(destino, '.nojekyll'), ''); // que GitHub Pages sirva los archivos tal cual
console.log('Listo: docs/ tiene la app para GitHub Pages (con la conexión a Supabase).');
