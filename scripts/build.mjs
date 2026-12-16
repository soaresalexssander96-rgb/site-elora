// Compila o site: src/app.jsx → app.js, src/estilo.css → app.css, src/index.template.html + src/intro.js → index.html
// Uso (na pasta do projeto): node scripts/build.mjs
// Na primeira vez ele instala esbuild e Tailwind numa pasta temporária (precisa de internet).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ferramentas = join(tmpdir(), 'elora-build-tools');
const bin = (n) => join(ferramentas, 'node_modules', '.bin', process.platform === 'win32' ? `${n}.cmd` : n);
const rodar = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32', ...opts });

if (!existsSync(bin('esbuild')) || !existsSync(bin('tailwindcss'))) {
  mkdirSync(ferramentas, { recursive: true });
  if (!existsSync(join(ferramentas, 'package.json'))) writeFileSync(join(ferramentas, 'package.json'), '{"private":true}');
  console.log('Instalando esbuild e Tailwind (só na primeira vez)...');
  rodar('npm', ['i', '--no-audit', '--no-fund', 'esbuild@0.28.2', 'tailwindcss@4.3.3', '@tailwindcss/cli@4.3.3'], { cwd: ferramentas });
}

// CSS: só as classes usadas em src/app.jsx
const css = readFileSync(join(raiz, 'src/estilo.css'), 'utf8')
  .replace('@import "tailwindcss";', `@import "tailwindcss" source(none);\n@source "${join(raiz, 'src/app.jsx').replace(/\\/g, '/')}";\n@source "${join(raiz, 'src/index.template.html').replace(/\\/g, '/')}";\n@source inline("table");`);
writeFileSync(join(ferramentas, 'estilo.css'), css);
rodar(bin('tailwindcss'), ['-i', join(ferramentas, 'estilo.css'), '-o', join(raiz, 'app.css'), '--minify'], { cwd: ferramentas });

// JS do site e da abertura
rodar(bin('esbuild'), [join(raiz, 'src/app.jsx'), '--loader:.jsx=jsx', '--minify', '--format=iife', '--target=es2020', `--outfile=${join(raiz, 'app.js')}`, '--log-level=warning']);
const intro = execFileSync(bin('esbuild'), [join(raiz, 'src/intro.js'), '--minify', '--target=es2020', '--log-level=warning'], { shell: process.platform === 'win32' }).toString().trim();

const md5 = (f) => createHash('md5').update(readFileSync(join(raiz, f))).digest('hex').slice(0, 8);
const html = readFileSync(join(raiz, 'src/index.template.html'), 'utf8')
  .replace('{{CSS_V}}', md5('app.css'))
  .replace('{{JS_V}}', md5('app.js'))
  .replace('{{INTRO}}', () => intro);
writeFileSync(join(raiz, 'index.html'), html);
console.log('Pronto: app.js, app.css e index.html atualizados.');
