// Arma "dist/": la página de la iglesia en "/" y la plataforma Red de Vida en "/red-de-vida/".
const fs = require('fs');
fs.rmSync('dist', { recursive: true, force: true });
fs.cpSync('portada', 'dist', { recursive: true });
fs.cpSync('plataforma', 'dist/red-de-vida', { recursive: true });
// service-worker.js desinstala el de la app anterior en los dispositivos que lo tengan
for (const item of ['manifest.json', 'service-worker.js', 'icons']) {
  fs.cpSync(item, `dist/red-de-vida/${item}`, { recursive: true });
}
