// Arma "dist/": la página de la iglesia en "/" y la app Red de Vida en "/red-de-vida/".
const fs = require('fs');
fs.rmSync('dist', { recursive: true, force: true });
fs.cpSync('portada', 'dist', { recursive: true });
for (const item of ['index.html', 'manifest.json', 'service-worker.js', 'css', 'js', 'icons']) {
  fs.cpSync(item, `dist/red-de-vida/${item}`, { recursive: true });
}
