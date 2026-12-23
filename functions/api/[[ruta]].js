// API de Red de Vida (Cloudflare Pages Functions + D1). Todos los permisos se deciden aquí.
import { enviar, enviarRecuperacion, revisar, faltanDatos, BUZON } from '../_avisos.js';

const ROLES = ['admin', 'pastor', 'encargado', 'gestor', 'guia'];
const VEN_TODO = ['admin', 'pastor', 'gestor'];
const SESION_DIAS = 7;
// Al cambiar esta fecha, todos vuelven a leer y aceptar los términos
const TERMINOS = '2026-12-11';
// La tabla de aceptaciones se crea sola la primera vez, así publicar no depende de la consola de la base
let conTabla = false;
const prepararTabla = async (db) => {
  if (conTabla) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS aceptaciones (usuario_id TEXT NOT NULL, version TEXT NOT NULL, fecha INTEGER NOT NULL, PRIMARY KEY (usuario_id, version))').run();
  await db.prepare('CREATE TABLE IF NOT EXISTS actividades_ocultas (actividad_id TEXT PRIMARY KEY)').run();
  await db.prepare('CREATE TABLE IF NOT EXISTS solicitudes (id TEXT PRIMARY KEY, nombre TEXT NOT NULL, telefono TEXT NOT NULL, barrio TEXT, interes TEXT, mensaje TEXT, creado INTEGER NOT NULL, atendida INTEGER NOT NULL DEFAULT 0)').run();
  await db.prepare('CREATE TABLE IF NOT EXISTS censo (id TEXT PRIMARY KEY, nombre TEXT NOT NULL, telefono TEXT, sexo TEXT NOT NULL, edad TEXT, codigo TEXT, codigo_por TEXT, revisado INTEGER NOT NULL DEFAULT 0, creado INTEGER NOT NULL)').run();
  await db.prepare('CREATE TABLE IF NOT EXISTS mensajes (id TEXT PRIMARY KEY, de_id TEXT NOT NULL, para_id TEXT NOT NULL, asunto TEXT NOT NULL, texto TEXT NOT NULL, creado INTEGER NOT NULL, leido INTEGER NOT NULL DEFAULT 0, oculto_de INTEGER NOT NULL DEFAULT 0, oculto_para INTEGER NOT NULL DEFAULT 0)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS mensajes_para ON mensajes (para_id, creado)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS mensajes_de ON mensajes (de_id, creado)').run();
  await db.prepare('CREATE TABLE IF NOT EXISTS avisos_generales (id TEXT PRIMARY KEY, autor_id TEXT NOT NULL, titulo TEXT NOT NULL, texto TEXT NOT NULL, creado INTEGER NOT NULL, vence INTEGER, activo INTEGER NOT NULL DEFAULT 1)').run();
  await db.prepare('CREATE TABLE IF NOT EXISTS avisos_vistos (aviso_id TEXT NOT NULL, usuario_id TEXT NOT NULL, fecha INTEGER NOT NULL, PRIMARY KEY (aviso_id, usuario_id))').run();
  // Si la columna ya existe, D1 responde con error y se sigue
  for (const columna of ['reportes ADD COLUMN meta INTEGER', 'integrantes ADD COLUMN sexo TEXT', 'integrantes ADD COLUMN edad TEXT', 'integrantes ADD COLUMN codigo TEXT',
    'integrantes ADD COLUMN codigo_por TEXT', 'censo ADD COLUMN edad TEXT', 'censo ADD COLUMN codigo TEXT', 'censo ADD COLUMN codigo_por TEXT',
    'mensajes ADD COLUMN formato INTEGER NOT NULL DEFAULT 0', 'avisos_generales ADD COLUMN formato INTEGER NOT NULL DEFAULT 0']) {
    await db.prepare('ALTER TABLE ' + columna).run().catch((e) => { if (!/duplicate column/i.test(String(e))) throw e; });
  }
  // Ya no se guarda el año de nacimiento, solo un rango de edad aproximada: lo que se había anotado se convierte y se borra
  const anio = Number(hoyCR().slice(0, 4));
  for (const tabla of ['integrantes', 'censo']) {
    const columnas = (await db.prepare(`PRAGMA table_info(${tabla})`).all()).results.map((c) => c.name);
    if (!columnas.includes('nacimiento')) continue;
    await db.prepare(`UPDATE ${tabla} SET edad = CASE WHEN ?1 - nacimiento <= 5 THEN '0-5' WHEN ?1 - nacimiento <= 11 THEN '6-11' WHEN ?1 - nacimiento <= 17 THEN '12-17'
      WHEN ?1 - nacimiento <= 25 THEN '18-25' WHEN ?1 - nacimiento <= 59 THEN '26-59' ELSE '60+' END WHERE edad IS NULL AND nacimiento > 0`).bind(anio).run();
    await db.prepare(`ALTER TABLE ${tabla} DROP COLUMN nacimiento`).run().catch((e) => console.error('No se pudo quitar nacimiento de ' + tabla, e));
  }
  conTabla = true;
};
// La sesión vence sin actividad: 10 minutos en pantalla, con 1 de margen para el aviso de actividad
const INACTIVIDAD = 11 * 6e4;

class Fallo extends Error { constructor(estado, mensaje) { super(mensaje); this.estado = estado; } }
const exigir = (condicion, mensaje, estado = 400) => { if (!condicion) throw new Fallo(estado, mensaje); };
const texto = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const esFecha = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const uid = () => crypto.randomUUID();
// Para comparar nombres sin importar tildes, mayúsculas ni espacios de más
const nombrePlano = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// Censo: sexo, edad aproximada (por rangos) y código de asistencia que pone la Secretaría o el guía
const EDADES = ['0-5', '6-11', '12-17', '18-25', '26-59', '60+'];
const CODIGOS = ['R', 'M', '4', 'A', 'P', 'O'];
const CARGO = { admin: 'administrador', pastor: 'pastor', gestor: 'secretaría', encargado: 'encargado', guia: 'guía' };
const sexoValido = (v) => { exigir(['F', 'M'].includes(v), 'Indique si es mujer u hombre.'); return v; };
const edadValida = (v) => { exigir(EDADES.includes(v), 'Elija la edad aproximada.'); return v; };
const codigoValido = (v) => { const c = texto(v, 2); exigir(!c || CODIGOS.includes(c), 'Código no válido.'); return c || null; };
const datosCenso = (x) => ({ sexo: sexoValido(x?.sexo), edad: edadValida(x?.edad) });
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

// ---------- Texto con formato (mensajes y avisos) ----------
// El HTML recibido nunca se guarda tal cual: se lee pieza por pieza y se vuelve a escribir desde cero solo con lo
// permitido. Todo texto y atributo sale escapado, así que lo que no se reconozca queda como letra, nunca como código.
const HTML_MAX = 20000, HTML_RECIBIDO_MAX = 200000, NIVELES_MAX = 20;
const EN_LINEA = new Set(['span', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'a']);
const DE_BLOQUE = new Set(['p', 'div', 'ul', 'ol', 'li', 'h2', 'h3', 'blockquote']);
const CON_ESTILO = new Set(['p', 'div', 'span', 'li', 'h2', 'h3', 'blockquote']);
// Se eliminan con su contenido. En las primeras el navegador no lee etiquetas por dentro: terminan en su propio cierre
const SOLO_TEXTO = new Set(['script', 'style', 'iframe', 'textarea', 'title', 'xmp', 'noembed', 'noframes', 'noscript', 'plaintext']);
const CON_CONTENIDO = new Set(['svg', 'math', 'object', 'applet', 'form', 'select', 'button', 'template', 'audio', 'video', 'canvas', 'frameset', 'dialog', 'map']);
const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', Tab: '\t', NewLine: '\n', colon: ':', sol: '/', lpar: '(', rpar: ')', commat: '@', num: '#',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', Uuml: 'Ü',
  iexcl: '¡', iquest: '¿', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', ndash: '–', mdash: '—', hellip: '…', bull: '•', middot: '·', deg: '°', copy: '©', reg: '®', euro: '€' };
const sinControles = (v) => v.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ufffe\uffff]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');
const decodificar = (v, enAtributo) => sinControles(v.replace(/&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z]+));?/g, (todo, hexa, dec, nombre, pos) => {
  if (nombre) {
    if (todo.endsWith(';')) return Object.hasOwn(ENTIDADES, nombre) ? ENTIDADES[nombre] : todo;
    // Sin punto y coma solo valen las antiguas; en un enlace, "&lt=2" es un parámetro
    const corta = nombre.match(/^(?:amp|lt|gt|quot|nbsp)/)?.[0];
    if (!corta || (enAtributo && (corta !== nombre || v[pos + todo.length] === '=' || /\d/.test(v[pos + todo.length] || '')))) return todo;
    return ENTIDADES[corta] + nombre.slice(corta.length);
  }
  const n = parseInt(hexa || dec, hexa ? 16 : 10);
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\ufffd';
}));
const escapar = (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const colorHex = (v) => {
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(v)) return v;
  // Los navegadores reescriben #rrggbb como rgb(r, g, b): se convierte de vuelta
  const p = v.match(/^rgb\( ?(\d{1,3}) ?, ?(\d{1,3}) ?, ?(\d{1,3}) ?\)$/)?.slice(1).map(Number);
  return p && p.every((n) => n <= 255) ? '#' + p.map((n) => n.toString(16).padStart(2, '0')).join('') : null;
};
const unoDe = (...lista) => (v) => (lista.includes(v) ? v : null);
const ESTILOS = {
  'text-align': unoDe('left', 'center', 'right', 'justify'),
  'font-size': unoDe('12px', '14px', '16px', '18px', '20px', '24px', '28px', '32px', '36px'),
  color: colorHex,
  'font-weight': unoDe('bold', 'normal'),
  'font-style': unoDe('italic', 'normal'),
  'text-decoration': unoDe('underline', 'line-through', 'none', 'underline line-through', 'line-through underline')
};
const estiloLimpio = (v) => {
  const listo = {};
  for (const parte of v.split(';')) {
    const corte = parte.indexOf(':');
    if (corte < 0) continue;
    const dado = parte.slice(0, corte).trim().toLowerCase(), nombre = dado === 'text-decoration-line' ? 'text-decoration' : dado;
    const valor = Object.hasOwn(ESTILOS, nombre) && ESTILOS[nombre](parte.slice(corte + 1).trim().toLowerCase().replace(/\s+/g, ' '));
    if (valor) listo[nombre] = valor;
  }
  return Object.keys(ESTILOS).filter((k) => listo[k]).map((k) => k + ':' + listo[k]).join(';');
};
const enlaceLimpio = (v) => {
  const dir = v.replace(/[\t\n]/g, '').trim();
  if (dir.length > 2000 || !/^(?:https?|mailto|tel):/i.test(dir)) return null;
  try {
    const url = new URL(dir);
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) && url.href.length <= 2000 ? url.href : null;
  } catch { return null; }
};
// Lee una etiqueta que empieza en s[i] === '<' (ya se sabe que sigue una letra o "/letra"). null si nunca termina
const leerEtiqueta = (s, i) => {
  const cierre = s[i + 1] === '/', espacio = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\f';
  let j = i + (cierre ? 2 : 1), ini = j;
  while (j < s.length && !espacio(s[j]) && s[j] !== '/' && s[j] !== '>') j++;
  const nombre = s.slice(ini, j).toLowerCase(), atributos = new Map();
  let vacia = false;
  while (j < s.length) {
    if (espacio(s[j])) { j++; continue; }
    if (s[j] === '>') return { nombre, cierre, atributos, vacia, fin: j + 1 };
    if (s[j] === '/') { vacia = s[j + 1] === '>'; j++; continue; }
    ini = j++; // un "=" al inicio forma parte del nombre, como en el navegador
    while (j < s.length && !espacio(s[j]) && s[j] !== '/' && s[j] !== '>' && s[j] !== '=') j++;
    const atributo = s.slice(ini, j).toLowerCase();
    let valor = '';
    while (j < s.length && espacio(s[j])) j++;
    if (s[j] === '=') {
      j++;
      while (j < s.length && espacio(s[j])) j++;
      if (s[j] === '"' || s[j] === "'") {
        const fin = s.indexOf(s[j], j + 1);
        if (fin < 0) return null;
        valor = s.slice(j + 1, fin); j = fin + 1;
      } else {
        ini = j;
        while (j < s.length && !espacio(s[j]) && s[j] !== '>') j++;
        valor = s.slice(ini, j);
      }
    }
    if (!atributos.has(atributo)) atributos.set(atributo, valor);
  }
  return null;
};
// Devuelve { html, visible, excede }. Limpiar dos veces da el mismo resultado.
export function sanearHtml(entrada) {
  const s = sinControles(String(entrada ?? '').slice(0, HTML_RECIBIDO_MAX).replace(/\r\n?/g, '\n').replace(/\f/g, ' '));
  const pila = []; // { nombre, abre, escrita }; abre === '' es una etiqueta sin efecto (span sin estilo, enlace no permitido)
  const sobrantes = {}; // etiquetas que pasaron del tope de niveles, para emparejar sus cierres
  let html = '', visible = '', i = 0;
  // Las etiquetas en línea se escriben hasta que tienen contenido: así no quedan vacías
  const escribirPila = () => { for (const e of pila) if (!e.escrita) { html += e.abre; e.escrita = true; } };
  const cerrarDesde = (n) => {
    const quitadas = pila.splice(n);
    for (const e of [...quitadas].reverse()) if (e.escrita && e.abre) html += '</' + e.nombre + '>';
    // Negrita, color, etc. siguen vigentes después de cerrar lo que las contenía
    for (const e of quitadas.slice(1)) if (EN_LINEA.has(e.nombre)) pila.push({ ...e, escrita: false });
  };
  // Posición de la más cercana con ese nombre; se detiene en la primera que cumpla "tope"
  const buscar = (nombres, tope = () => false) => {
    for (let k = pila.length - 1; k >= 0; k--) {
      if (nombres.includes(pila[k].nombre)) return k;
      if (tope(pila[k].nombre)) return -1;
    }
    return -1;
  };
  const esBloque = (n) => DE_BLOQUE.has(n);
  const cerrarSi = (k) => { if (k >= 0) cerrarDesde(k); };
  const agregar = (t) => {
    if (!t) return;
    escribirPila(); html += escapar(t); visible += t;
  };
  while (i < s.length && html.length <= HTML_MAX) {
    const menor = s.indexOf('<', i);
    if (menor !== i) {
      agregar(decodificar(s.slice(i, menor < 0 ? s.length : menor)));
      if (menor < 0) break;
      i = menor;
    }
    if (s.startsWith('<!--', i)) {
      // "<!-->" y "<!--->" son comentarios completos
      const corto = s.startsWith('>', i + 4) ? i + 5 : s.startsWith('->', i + 4) ? i + 6 : 0;
      if (corto) { i = corto; continue; }
      const fin = /--!?>/g; fin.lastIndex = i + 4;
      if (!fin.exec(s)) break;
      i = fin.lastIndex; continue;
    }
    if (s.startsWith('<![CDATA[', i)) {
      const fin = s.indexOf(']]>', i);
      if (fin < 0) break;
      i = fin + 3; continue;
    }
    if (!/[a-zA-Z]/.test(s[s[i + 1] === '/' ? i + 2 : i + 1] || '')) {
      if (!['!', '?', '/'].includes(s[i + 1])) { agregar('<'); i++; continue; }
      const fin = s.indexOf('>', i); // doctype, <?xml ...>, </ >
      if (fin < 0) break;
      i = fin + 1; continue;
    }
    const e = leerEtiqueta(s, i);
    if (!e) break;
    i = e.fin;
    const { nombre } = e;
    if (!e.cierre && SOLO_TEXTO.has(nombre)) {
      const fin = new RegExp('</' + nombre + '(?=[\\s/>])', 'gi'); fin.lastIndex = i;
      const hallado = nombre !== 'plaintext' && fin.exec(s), cierre = hallado && leerEtiqueta(s, hallado.index);
      if (!cierre) break;
      i = cierre.fin; continue;
    }
    if (!e.cierre && CON_CONTENIDO.has(nombre)) {
      let nivel = e.vacia && (nombre === 'svg' || nombre === 'math') ? 0 : 1;
      const otra = new RegExp('</?' + nombre + '(?=[\\s/>])', 'gi');
      while (nivel) {
        otra.lastIndex = i;
        const hallada = otra.exec(s), dentro = hallada && leerEtiqueta(s, hallada.index);
        if (!dentro) break;
        nivel += dentro.cierre ? -1 : 1; i = dentro.fin;
      }
      if (nivel) break;
      continue;
    }
    if (nombre === 'br') { escribirPila(); html += '<br>'; continue; }
    const enLinea = EN_LINEA.has(nombre);
    if (!enLinea && !esBloque(nombre)) continue;
    if (e.cierre) {
      if (sobrantes[nombre]) { sobrantes[nombre]--; continue; }
      cerrarSi(buscar([nombre], enLinea ? esBloque : undefined));
      continue;
    }
    // Lo que el navegador cerraría solo se cierra aquí, para que lea exactamente lo que se guardó
    if (!enLinea) cerrarSi(buscar(['p']));
    if (nombre === 'a') cerrarSi(buscar(['a']));
    if (nombre === 'li') cerrarSi(buscar(['li'], (n) => n === 'ul' || n === 'ol'));
    if (nombre === 'h2' || nombre === 'h3') cerrarSi(buscar(['h2', 'h3'], esBloque));
    let abre = '<' + nombre + '>';
    if (nombre === 'a') {
      const href = enlaceLimpio(decodificar(e.atributos.get('href') || '', true));
      abre = href ? '<a href="' + escapar(href) + '" target="_blank" rel="noopener noreferrer">' : '';
    } else if (CON_ESTILO.has(nombre)) {
      const estilo = estiloLimpio(decodificar(e.atributos.get('style') || '', true));
      if (estilo) abre = '<' + nombre + ' style="' + escapar(estilo) + '">';
      else if (nombre === 'span') abre = '';
    }
    if (pila.length >= 100 || (abre && pila.filter((x) => x.abre).length >= NIVELES_MAX)) { sobrantes[nombre] = (sobrantes[nombre] || 0) + 1; continue; }
    pila.push({ nombre, abre, escrita: false });
    if (!enLinea) escribirPila();
  }
  while (pila.length) { const e = pila.pop(); if (e.escrita && e.abre) html += '</' + e.nombre + '>'; }
  html = html.trim();
  return { html, visible: visible.trim(), excede: html.length > HTML_MAX };
}
// Texto de un mensaje o aviso: { texto, formato, letras, excede }. "letras" es 0 si no hay nada que leer.
const cuerpoRecibido = (b) => {
  if (b.html !== true) { const t = String(b.texto ?? '').trim(); return { texto: t, formato: 0, letras: t.length, excede: false }; }
  const crudo = typeof b.texto === 'string' ? b.texto : '';
  exigir(crudo.length <= HTML_RECIBIDO_MAX, 'El texto es demasiado largo o tiene demasiado formato.');
  const { html, visible, excede } = sanearHtml(crudo);
  return { texto: html, formato: 1, letras: /[^\s\p{Cf}\p{Cc}\u115f\u1160\u2800\u3164\uffa0]/u.test(visible) ? visible.length : 0, excede };
};

async function derivar(clave, sal) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(sal), iterations: 100000 }, base, 256));
}
async function nuevaClave(clave) {
  exigir(typeof clave === 'string' && clave.length >= 8 && clave.length <= 100, 'La contraseña debe tener al menos 8 caracteres.');
  const sal = uid();
  return { sal, hash: await derivar(clave, sal) };
}

const cookie = (token, segundos) => `sesion=${token}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${segundos}`;
const json = (datos, estado = 200, extra = {}) => new Response(JSON.stringify(datos), {
  status: estado, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra }
});
const publico = (u) => ({ id: u.id, nombre: u.nombre, correo: u.correo, rol: u.rol, debeCambiar: !!u.debe_cambiar, terminos: !!u.acepto });

async function abrirSesion(db, usuario) {
  const token = uid() + uid();
  await db.prepare('INSERT INTO sesiones VALUES (?,?,?)')
    .bind(await sha(token), usuario.id, Date.now() + INACTIVIDAD).run();
  const acepto = await db.prepare('SELECT 1 FROM aceptaciones WHERE usuario_id = ? AND version = ?').bind(usuario.id, TERMINOS).first();
  return json({ usuario: publico({ ...usuario, acepto }) }, 200, { 'set-cookie': cookie(token, SESION_DIAS * 86400) });
}

// ---------- Alcance según el rol ----------
// El reporte semanal lo envían los guías de la casa; el pastor y el administrador, el de cualquiera
const puedeReportar = (u, c) => u.rol === 'pastor' || u.rol === 'admin' || u.id === c.guia_id || u.id === c.guia2_id;
async function casasDe(db, u) {
  const filtro = VEN_TODO.includes(u.rol) ? '' : u.rol === 'encargado' ? 'WHERE c.encargado_id = ?1 OR c.guia_id = ?1 OR c.guia2_id = ?1' : 'WHERE c.guia_id = ?1 OR c.guia2_id = ?1';
  const q = db.prepare(`SELECT c.*, NULLIF(CONCAT_WS(' y ', g.nombre, g2.nombre), '') AS guia, e.nombre AS encargado,
      (SELECT COUNT(*) FROM integrantes i WHERE i.casa_id = c.id AND i.activo = 1) AS total,
      (SELECT GROUP_CONCAT(i.nombre, '|') FROM integrantes i WHERE i.casa_id = c.id AND i.activo = 1) AS miembros
    FROM casas c LEFT JOIN usuarios g ON g.id = c.guia_id LEFT JOIN usuarios g2 ON g2.id = c.guia2_id LEFT JOIN usuarios e ON e.id = c.encargado_id
    ${filtro} ORDER BY c.nombre`);
  return (await (filtro ? q.bind(u.id) : q).all()).results.map((c) => ({ ...c, reporta: puedeReportar(u, c) }));
}
async function exigirCasa(db, u, casaId) {
  const casa = (await casasDe(db, u)).find((c) => c.id === casaId);
  exigir(casa, 'No tiene acceso a esa casa.', 403);
  return casa;
}
// Integrantes activos que faltaron en las últimas 3 reuniones reportadas (o más) en que se les marcó
const FALTAS = 3;
async function sinLlegar(db, casaIds) {
  const filas = (await db.prepare(`SELECT i.id, i.nombre, i.telefono, i.casa_id, c.nombre AS casa, r.fecha, a.estado
    FROM asistencias a JOIN reportes r ON r.id = a.reporte_id JOIN integrantes i ON i.id = a.integrante_id AND i.casa_id = r.casa_id
    JOIN casas c ON c.id = i.casa_id WHERE i.activo = 1 AND c.activa = 1 AND i.casa_id IN (SELECT value FROM json_each(?))
    ORDER BY i.id, r.fecha DESC`).bind(JSON.stringify(casaIds)).all()).results;
  const rachas = new Map();
  for (const { fecha, estado, ...i } of filas) {
    const x = rachas.get(i.id) || { ...i, faltas: 0, justificadas: 0, desde: '', cortada: false };
    rachas.set(i.id, x);
    if (x.cortada || estado === 'presente') { x.cortada = true; continue; }
    x.faltas++;
    if (estado === 'justificado') x.justificadas++;
    x.desde = fecha;
  }
  return [...rachas.values()].filter((x) => x.faltas >= FALTAS).map(({ cortada, ...x }) => x).sort((a, b) => b.faltas - a.faltas);
}
async function personasDe(db, u) {
  const filtro = VEN_TODO.includes(u.rol) ? ''
    : u.rol === 'encargado' ? 'WHERE ?1 IN (p.guia_id, p.guia2_id) OR EXISTS (SELECT 1 FROM casas c WHERE c.encargado_id = ?1 AND (p.guia_id IN (c.guia_id, c.guia2_id) OR p.guia2_id IN (c.guia_id, c.guia2_id)))'
    : 'WHERE p.guia_id = ?1 OR p.guia2_id = ?1';
  const q = db.prepare(`SELECT p.*, g.nombre AS guia, g2.nombre AS guia2,
      (SELECT COUNT(*) FROM seguimientos s WHERE s.persona_id = p.id) AS notas
    FROM personas p LEFT JOIN usuarios g ON g.id = p.guia_id LEFT JOIN usuarios g2 ON g2.id = p.guia2_id ${filtro} ORDER BY p.fecha_limite`);
  return (await (filtro ? q.bind(u.id) : q).all()).results;
}
async function exigirPersona(db, u, id) {
  const p = (await personasDe(db, u)).find((x) => x.id === id);
  exigir(p, 'No tiene acceso a esa persona.', 403);
  return p;
}
// Fecha y cuatrimestre en hora de Costa Rica (UTC-6)
const hoyCR = (dias = 0) => new Date(Date.now() - 6 * 36e5 + dias * 864e5).toISOString().slice(0, 10);
const periodoActual = () => Number(hoyCR().slice(0, 4)) * 3 + Math.floor((Number(hoyCR().slice(5, 7)) - 1) / 4);

// Quien se suma a una casa con el registro del cuatrimestre ya entregado entra como persona nueva
async function altaAMitad(db, env, u, casa, gente, avisar) {
  const guia = casa.guia_id || casa.guia2_id;
  const guia2 = casa.guia_id && casa.guia2_id !== casa.guia_id ? casa.guia2_id : null;
  const limite = hoyCR(30);
  const nuevas = [];
  for (const p of gente) {
    // Si ya está en seguimiento con estos guías, no se repite
    const ya = await db.prepare("SELECT 1 FROM personas WHERE lower(nombre) = lower(?) AND estado = 'seguimiento' AND guia_id IS ?").bind(p.nombre, guia).first();
    if (ya) continue;
    await db.prepare('INSERT INTO personas (id,nombre,telefono,direccion,actividad,fecha_ingreso,guia_id,guia2_id,fecha_limite,estado,creado,numero) VALUES (?,?,?,?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(numero), 0) + 1 FROM personas))')
      .bind(uid(), p.nombre, p.telefono, '', `Se sumó a ${casa.nombre}`, hoyCR(), guia, guia2, limite, 'seguimiento', Date.now()).run();
    nuevas.push(p.nombre);
  }
  if (!nuevas.length) return;
  avisar({ usuarios: [casa.guia_id, casa.guia2_id, casa.encargado_id].filter((x) => x !== u.id), direcciones: [env.CORREO_AVISOS || BUZON], vista: 'personas',
    asunto: `Persona nueva en ${casa.nombre}`,
    lineas: [`${u.nombre} agregó a ${nuevas.join(', ')} a mitad de cuatrimestre.`, 'La primera visita o llamada debe hacerse en las próximas 48 horas.', `Reporte de seguimiento antes del ${limite}.`] });
}

async function usuarioActivo(db, id) {
  if (!id) return null;
  const u = await db.prepare('SELECT id FROM usuarios WHERE id = ? AND activo = 1').bind(id).first();
  exigir(u, 'El usuario asignado no existe.');
  return id;
}

export async function onRequest({ request, env, waitUntil }) {
  // El correo se envía después de responder, para no hacer esperar al usuario
  const avisar = (...mensajes) => waitUntil(enviar(env, mensajes).catch((e) => console.error(e)));
  try {
    return await atender(request, env, avisar);
  } catch (e) {
    if (e instanceof Fallo) return json({ error: e.message }, e.estado);
    console.error(e);
    return json({ error: 'Ocurrió un error en el servidor.' }, 500);
  }
}

async function atender(request, env, avisar) {
  const db = env.DB;
  exigir(db, 'La base de datos todavía no está conectada.', 503);
  const url = new URL(request.url);
  const [recurso, id, sub] = url.pathname.replace(/^\/api\//, '').split('/');
  const m = request.method;
  // El encabezado propio impide que otro sitio envíe cambios usando la sesión
  exigir(m === 'GET' || request.headers.get('x-app') === '1', 'Solicitud no permitida.', 403);
  const b = m === 'GET' ? {} : await request.json().catch(() => ({}));
  await prepararTabla(db);
  const token = (request.headers.get('cookie') || '').match(/(?:^|; )sesion=([^;]+)/)?.[1];

  // ---------- Sin sesión ----------
  // Formulario "Únase a un grupo" de la página principal
  if (recurso === 'unirse' && m === 'POST') {
    // El campo "sitio" está oculto: si viene lleno es un programa y no se guarda nada
    if (b.sitio) return json({ ok: true });
    const nombre = texto(b.nombre, 80), telefono = texto(b.telefono, 20);
    exigir(nombre.length >= 3 && !/https?:|www\.|[<>]/i.test(nombre), 'Escriba su nombre completo.');
    exigir(/^[\d\s()+-]+$/.test(telefono) && telefono.replace(/\D/g, '').length >= 8, 'Escriba un número de teléfono válido.');
    exigir(b.acepto === 'on', 'Debe autorizar el uso de sus datos para que podamos contactarle.');
    // Topes contra el abuso: 3 por hora desde un mismo origen y 30 al día en total
    const hora = new Date().toISOString().slice(0, 13), origen = `unirse:${request.headers.get('cf-connecting-ip') || 'local'}:`;
    const propios = await db.prepare('SELECT COUNT(*) AS n FROM envios WHERE substr(clave, 1, ?) = ? AND fecha = ?').bind(origen.length, origen, hora).first();
    const dia = await db.prepare('SELECT COUNT(*) AS n FROM solicitudes WHERE creado > ?').bind(Date.now() - 864e5).first();
    exigir(propios.n < 3 && dia.n < 30, 'Recibimos muchas solicitudes. Intente más tarde.', 429);
    // Quien envía dos veces el mismo teléfono no genera otra solicitud
    if (!(await db.prepare('SELECT 1 FROM solicitudes WHERE telefono = ? AND atendida = 0').bind(telefono).first())) {
      await db.batch([
        db.prepare('INSERT INTO envios VALUES (?,?)').bind(origen + uid(), hora),
        db.prepare('INSERT INTO solicitudes (id,nombre,telefono,barrio,interes,mensaje,creado) VALUES (?,?,?,?,?,?,?)')
          .bind(uid(), nombre, telefono, texto(b.barrio, 120), texto(b.interes, 60), texto(b.mensaje, 500), Date.now())
      ]);
      const equipo = (await db.prepare("SELECT id FROM usuarios WHERE activo = 1 AND rol IN ('gestor', 'pastor', 'admin')").all()).results;
      avisar({ usuarios: equipo.map((x) => x.id), direcciones: [env.CORREO_AVISOS || BUZON], vista: 'personas', asunto: 'Alguien quiere integrarse a un grupo',
        lineas: [`${nombre} llenó el formulario de la página de la iglesia.`, 'Ingrese a Red de Vida, sección Nuevas, para ponerse en contacto.'] });
    }
    return json({ ok: true });
  }
  // Formulario público del censo: quienes asisten a la iglesia pero no a una Casa de Comunión
  if (recurso === 'censo' && m === 'POST' && !id) {
    if (b.sitio) return json({ ok: true });
    const gente = Array.isArray(b.personas) ? b.personas : [], telefono = texto(b.telefono, 20);
    exigir(gente.length >= 1 && gente.length <= 15, 'Anote de 1 a 15 personas por envío.');
    exigir(/^[\d\s()+-]+$/.test(telefono) && telefono.replace(/\D/g, '').length >= 8, 'Escriba un número de teléfono válido.');
    exigir(b.acepto === true, 'Debe autorizar el uso de sus datos para poder anotarles.');
    const filas = gente.map((x) => {
      const nombre = texto(x?.nombre, 80);
      exigir(nombre.length >= 3 && !/https?:|www\.|[<>]/i.test(nombre), 'Escriba el nombre completo de cada persona.');
      return { nombre, ...datosCenso(x) };
    });
    // Topes amplios: un domingo toda la iglesia envía desde el mismo wifi
    const hora = new Date().toISOString().slice(0, 13), origen = `censo:${request.headers.get('cf-connecting-ip') || 'local'}:`;
    const propios = await db.prepare('SELECT COUNT(*) AS n FROM envios WHERE substr(clave, 1, ?) = ? AND fecha = ?').bind(origen.length, origen, hora).first();
    const espera = await db.prepare('SELECT COUNT(*) AS n FROM censo WHERE revisado = 0').first();
    exigir(propios.n < 400 && espera.n + filas.length <= 3000, 'Recibimos muchos envíos. Intente más tarde.', 429);
    const nuevas = [];
    for (const x of filas) {
      // Enviar dos veces el mismo formulario no duplica a nadie
      if (!(await db.prepare('SELECT 1 FROM censo WHERE lower(nombre) = lower(?) AND edad = ? AND telefono = ?').bind(x.nombre, x.edad, telefono).first())) nuevas.push(x);
    }
    if (nuevas.length) {
      await db.batch([
        db.prepare('INSERT INTO envios VALUES (?,?)').bind(origen + uid(), hora),
        ...nuevas.map((x) => db.prepare('INSERT INTO censo (id,nombre,telefono,sexo,edad,creado) VALUES (?,?,?,?,?,?)').bind(uid(), x.nombre, telefono, x.sexo, x.edad, Date.now()))
      ]);
    }
    return json({ ok: true });
  }
  // Agenda de la página principal: solo actividades generales y abiertas; nunca las de una casa ni las reuniones internas
  if (recurso === 'agenda' && m === 'GET') {
    const filas = (await db.prepare(`SELECT titulo, tipo, fecha, hora, lugar FROM actividades
      WHERE casa_id IS NULL AND tipo NOT IN ('casa', 'guias', 'colaboradores', 'cumple') AND fecha BETWEEN ? AND ?
        AND id NOT IN (SELECT actividad_id FROM actividades_ocultas) ORDER BY fecha, hora LIMIT 12`).bind(hoyCR(), hoyCR(60)).all()).results;
    return json(filas);
  }
  // Cola de correos: la consulta el script de Google con la clave compartida
  if (recurso === 'cola' && m === 'POST') {
    // El límite es por origen: quien adivina queda frenado sin detener el correo de la iglesia
    const hora = new Date().toISOString().slice(0, 13);
    const origen = `fallo:${request.headers.get('cf-connecting-ip') || 'local'}:`;
    const { n } = await db.prepare('SELECT COUNT(*) AS n FROM envios WHERE substr(clave, 1, ?) = ? AND fecha = ?').bind(origen.length, origen, hora).first();
    exigir(n < 10, 'Demasiados intentos. Espere una hora.', 429);
    if (!env.CORREO_CLAVE || b.clave !== env.CORREO_CLAVE) {
      await db.prepare('INSERT INTO envios (clave, fecha) VALUES (?, ?)').bind(origen + uid(), hora).run();
      throw new Fallo(403, 'Clave incorrecta.');
    }
    const enviados = Array.isArray(b.enviados) ? b.enviados.slice(0, 100) : [];
    if (enviados.length) await db.batch(enviados.map((x) => db.prepare('DELETE FROM cola_correos WHERE id = ?').bind(String(x))));
    // Esta consulta llega cada 5 minutos, así que también sirve de reloj para los recordatorios
    await revisar(env).catch((e) => console.error(e));
    // Los avisos de más de tres días ya no se envían
    await db.prepare('DELETE FROM cola_correos WHERE creado < ?').bind(Date.now() - 3 * 864e5).run();
    return json({ correos: (await db.prepare('SELECT id, para, asunto, html FROM cola_correos ORDER BY creado LIMIT 40').all()).results });
  }
  if (recurso === 'recordatorios' && m === 'POST') return json({ enviados: await revisar(env) });
  if (recurso === 'estado') {
    const { n } = await db.prepare('SELECT COUNT(*) AS n FROM usuarios').first();
    return json({ sinUsuarios: n === 0 });
  }
  if (recurso === 'inicializar' && m === 'POST') {
    const { n } = await db.prepare('SELECT COUNT(*) AS n FROM usuarios').first();
    exigir(n === 0, 'La plataforma ya fue configurada.', 403);
    exigir(env.CODIGO_INICIAL && b.codigo === env.CODIGO_INICIAL, 'El código de instalación no es correcto.', 403);
    const nombre = texto(b.nombre), correo = texto(b.correo).toLowerCase();
    exigir(nombre && correo.includes('@'), 'Escriba el nombre y el correo.');
    const c = await nuevaClave(b.clave);
    const u = { id: uid(), nombre, correo, rol: 'admin' };
    await db.prepare('INSERT INTO usuarios (id,nombre,correo,rol,clave_hash,sal) VALUES (?,?,?,?,?,?)')
      .bind(u.id, nombre, correo, 'admin', c.hash, c.sal).run();
    return abrirSesion(db, u);
  }
  if (recurso === 'entrar' && m === 'POST') {
    const u = await db.prepare('SELECT * FROM usuarios WHERE correo = ?').bind(texto(b.correo).toLowerCase()).first();
    exigir(!u || u.bloqueado_hasta < Date.now(), 'Demasiados intentos. Espere 15 minutos.', 429);
    const ok = u && u.activo && (await derivar(String(b.clave ?? ''), u.sal)) === u.clave_hash;
    if (!ok && u) {
      const intentos = u.intentos + 1;
      await db.prepare('UPDATE usuarios SET intentos = ?, bloqueado_hasta = ? WHERE id = ?')
        .bind(intentos >= 5 ? 0 : intentos, intentos >= 5 ? Date.now() + 15 * 6e4 : 0, u.id).run();
    }
    exigir(ok, 'Correo o contraseña incorrectos.', 401);
    await db.prepare('UPDATE usuarios SET intentos = 0, bloqueado_hasta = 0 WHERE id = ?').bind(u.id).run();
    return abrirSesion(db, u);
  }

  // ---------- Recuperar la contraseña ----------
  if (recurso === 'recuperar' && m === 'POST') {
    const x = await db.prepare('SELECT id, nombre, correo FROM usuarios WHERE correo = ? AND activo = 1').bind(texto(b.correo).toLowerCase()).first();
    // Topes para que nadie agote el correo diario: uno cada 5 minutos y 5 al día por cuenta, 30 al día en total
    const usados = x && await db.prepare(`SELECT COUNT(*) AS total, SUM(usuario_id = ?1) AS cuenta, SUM(usuario_id = ?1 AND creado > ?2) AS recientes
      FROM recuperaciones WHERE creado > ?3`).bind(x.id, Date.now() - 5 * 6e4, Date.now() - 864e5).first();
    if (x && !usados.recientes && (usados.cuenta || 0) < 5 && usados.total < 30) {
      const token = uid() + uid();
      await db.batch([
        db.prepare('DELETE FROM recuperaciones WHERE creado < ?').bind(Date.now() - 864e5),
        db.prepare('INSERT INTO recuperaciones (token_hash, usuario_id, expira, creado) VALUES (?,?,?,?)').bind(await sha(token), x.id, Date.now() + 30 * 6e4, Date.now())
      ]);
      await enviarRecuperacion(env, x, token);
    }
    // La respuesta es igual exista o no la cuenta
    return json({ ok: true });
  }
  if (recurso === 'restablecer' && m === 'POST') {
    const c = await nuevaClave(b.clave);
    const t = await db.prepare('UPDATE recuperaciones SET expira = 0 WHERE token_hash = ? AND expira > ? RETURNING usuario_id').bind(await sha(String(b.token ?? '')), Date.now()).first();
    const x = t && await db.prepare('SELECT * FROM usuarios WHERE id = ? AND activo = 1').bind(t.usuario_id).first();
    exigir(x, 'El enlace ya se usó o venció. Pida uno nuevo.');
    await db.batch([
      db.prepare('UPDATE usuarios SET clave_hash = ?, sal = ?, debe_cambiar = 0, intentos = 0, bloqueado_hasta = 0 WHERE id = ?').bind(c.hash, c.sal, x.id),
      db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').bind(x.id),
      db.prepare('UPDATE recuperaciones SET expira = 0 WHERE usuario_id = ?').bind(x.id)
    ]);
    return abrirSesion(db, { ...x, debe_cambiar: 0 });
  }

  // ---------- Con sesión ----------
  const u = token && await db.prepare(`SELECT u.*, EXISTS (SELECT 1 FROM aceptaciones a WHERE a.usuario_id = u.id AND a.version = ?4) AS acepto FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
    WHERE s.token_hash = ?1 AND s.expira > ?2 AND s.expira <= ?3 AND u.activo = 1`).bind(await sha(token), Date.now(), Date.now() + INACTIVIDAD, TERMINOS).first();
  exigir(u, 'Inicie sesión.', 401);
  // La consulta automática de notificaciones no cuenta como actividad
  if (!(recurso === 'notificaciones' && m === 'GET')) {
    await db.prepare('UPDATE sesiones SET expira = ? WHERE token_hash = ?').bind(Date.now() + INACTIVIDAD, await sha(token)).run();
  }
  if (recurso === 'activo') return json({ ok: true });
  const todo = VEN_TODO.includes(u.rol);

  if (recurso === 'salir' && m === 'POST') {
    await db.prepare('DELETE FROM sesiones WHERE token_hash = ?').bind(await sha(token)).run();
    return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  }
  if (recurso === 'yo') return json({ usuario: publico(u) });
  if (recurso === 'aceptar' && m === 'POST') {
    await db.prepare('INSERT OR IGNORE INTO aceptaciones (usuario_id, version, fecha) VALUES (?,?,?)').bind(u.id, TERMINOS, Date.now()).run();
    return json({ usuario: publico({ ...u, acepto: 1 }) });
  }
  exigir(u.acepto || recurso === 'clave', 'Debe aceptar los términos y condiciones.', 403);
  if (recurso === 'notificaciones') {
    if (m === 'GET') {
      const filas = (await db.prepare('SELECT id, asunto, texto, vista, creado, leida FROM notificaciones WHERE usuario_id = ? ORDER BY creado DESC LIMIT 50').bind(u.id).all()).results;
      const { n } = await db.prepare('SELECT COUNT(*) AS n FROM notificaciones WHERE usuario_id = ? AND leida = 0').bind(u.id).first();
      return json({ notificaciones: filas, sinLeer: n });
    }
    // Sin id se marcan todas; siempre solo las propias
    if (id) await db.prepare('UPDATE notificaciones SET leida = 1 WHERE usuario_id = ? AND id = ?').bind(u.id, id).run();
    else await db.prepare('UPDATE notificaciones SET leida = 1 WHERE usuario_id = ?').bind(u.id).run();
    return json({ ok: true });
  }
  // Problemas de la aplicación: llegan al Administrador y al correo de la iglesia
  if (recurso === 'problema' && m === 'POST') {
    const detalle = texto(b.detalle, 1000);
    exigir(detalle && detalle.length >= 10, 'Cuente qué pasó (al menos 10 letras).');
    const hoy = hoyCR();
    const { n } = await db.prepare('SELECT COUNT(*) AS n FROM envios WHERE fecha = ? AND clave LIKE ?').bind(hoy, `problema:${u.id}:%`).first();
    exigir(n < 5, 'Ya envió 5 reportes hoy. Intente mañana.', 429);
    await db.prepare('INSERT INTO envios (clave, fecha) VALUES (?, ?)').bind(`problema:${u.id}:${uid()}`, hoy).run();
    const admins = (await db.prepare("SELECT id FROM usuarios WHERE activo = 1 AND rol = 'admin'").all()).results;
    avisar({ usuarios: admins.map((x) => x.id), soloDirectos: true, direcciones: [env.CORREO_AVISOS || BUZON], vista: 'inicio', asunto: `Problema en la app: ${u.nombre}`,
      lineas: [detalle, `Lo reporta ${u.nombre} (${u.correo}), rol ${u.rol}.`, `Pantalla: ${texto(b.pantalla, 40) || 'sin dato'}. Equipo: ${texto(request.headers.get('user-agent'), 160) || 'sin dato'}.`] });
    return json({ ok: true });
  }
  if (recurso === 'clave' && m === 'POST') {
    exigir((await derivar(String(b.actual ?? ''), u.sal)) === u.clave_hash, 'La contraseña actual no es correcta.');
    exigir(b.nueva !== b.actual, 'La nueva contraseña debe ser distinta.');
    const c = await nuevaClave(b.nueva);
    await db.batch([
      db.prepare('UPDATE usuarios SET clave_hash = ?, sal = ?, debe_cambiar = 0 WHERE id = ?').bind(c.hash, c.sal, u.id),
      db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').bind(u.id)
    ]);
    return abrirSesion(db, { ...u, debe_cambiar: 0 });
  }
  exigir(!u.debe_cambiar, 'Primero cambie su contraseña temporal.', 403);

  // ---------- Respaldo ----------
  // Sin contraseñas, sesiones ni enlaces de recuperación
  // Los mensajes entre usuarios se excluyen a propósito: son privados y nadie más debe leerlos
  if (recurso === 'respaldo' && m === 'GET') {
    exigir(['admin', 'pastor'].includes(u.rol), 'No tiene permiso.', 403);
    const hora = (c) => `datetime(${c} / 1000, 'unixepoch', '-6 hours')`;
    const hojas = {
      'Usuarios': `SELECT nombre, correo, rol, CASE activo WHEN 1 THEN 'sí' ELSE 'no' END AS activo FROM usuarios ORDER BY nombre`,
      'Casas': `SELECT c.nombre, c.sede, g.nombre AS guia, g2.nombre AS segundo_guia, e.nombre AS encargado, c.dia, c.hora, c.direccion,
        CASE c.activa WHEN 1 THEN 'sí' ELSE 'no' END AS activa FROM casas c LEFT JOIN usuarios g ON g.id = c.guia_id
        LEFT JOIN usuarios g2 ON g2.id = c.guia2_id LEFT JOIN usuarios e ON e.id = c.encargado_id ORDER BY c.nombre`,
      'Integrantes': `SELECT c.nombre AS casa, i.nombre, i.telefono, CASE i.sexo WHEN 'F' THEN 'mujer' WHEN 'M' THEN 'hombre' END AS sexo, i.edad, i.codigo,
        CASE i.activo WHEN 1 THEN 'sí' ELSE 'no' END AS activo FROM integrantes i JOIN casas c ON c.id = i.casa_id ORDER BY c.nombre, i.nombre`,
      'Solo asisten a la iglesia': `SELECT nombre, telefono, CASE sexo WHEN 'F' THEN 'mujer' WHEN 'M' THEN 'hombre' ELSE '' END AS sexo, edad, codigo,
        CASE revisado WHEN 1 THEN 'sí' ELSE 'no' END AS revisado FROM censo ORDER BY nombre`,
      'Reportes': `SELECT c.nombre AS casa, r.fecha, r.ofrenda, CASE r.meta WHEN 1 THEN 'Sí' WHEN 0 THEN 'No' END AS meta_corban, r.visitas, r.tema, r.observaciones, x.nombre AS enviado_por
        FROM reportes r JOIN casas c ON c.id = r.casa_id LEFT JOIN usuarios x ON x.id = r.creado_por ORDER BY r.fecha, c.nombre`,
      'Asistencias': `SELECT c.nombre AS casa, r.fecha, i.nombre AS integrante, a.estado, a.motivo FROM asistencias a
        JOIN reportes r ON r.id = a.reporte_id JOIN casas c ON c.id = r.casa_id JOIN integrantes i ON i.id = a.integrante_id ORDER BY r.fecha, c.nombre, i.nombre`,
      'Personas nuevas': `SELECT p.numero, p.nombre, p.telefono, p.direccion, p.actividad, p.fecha_ingreso, p.fecha_limite, p.estado, p.formacion AS escuela_de_formacion,
        g.nombre AS guia, g2.nombre AS segundo_guia FROM personas p LEFT JOIN usuarios g ON g.id = p.guia_id LEFT JOIN usuarios g2 ON g2.id = p.guia2_id ORDER BY p.numero`,
      'Seguimientos': `SELECT p.numero, p.nombre AS persona, s.fecha, s.tipo, s.nota, s.resultado, x.nombre AS realizado_por
        FROM seguimientos s JOIN personas p ON p.id = s.persona_id LEFT JOIN usuarios x ON x.id = s.usuario_id ORDER BY p.numero, s.fecha`,
      'Supervisiones': `SELECT c.nombre AS casa, s.fecha, x.nombre AS superviso, s.positivas, s.negativas, s.mejoras, y.nombre AS aprobada_por
        FROM supervisiones s JOIN casas c ON c.id = s.casa_id LEFT JOIN usuarios x ON x.id = s.usuario_id LEFT JOIN usuarios y ON y.id = s.aprobada_por ORDER BY s.fecha`,
      'Enterados': `SELECT c.nombre AS casa, s.fecha AS supervision, x.nombre, ${hora('e.fecha')} AS confirmado FROM enterados e
        JOIN supervisiones s ON s.id = e.supervision_id JOIN casas c ON c.id = s.casa_id JOIN usuarios x ON x.id = e.usuario_id ORDER BY s.fecha`,
      'Registros de casa': `SELECT c.nombre AS casa, r.anio, r.cuatri + 1 AS cuatrimestre, r.fecha_entrega, r.fecha_recibido, r.datos
        FROM registros r JOIN casas c ON c.id = r.casa_id ORDER BY r.anio, r.cuatri, c.nombre`,
      'Cronograma': `SELECT a.fecha, a.hora, a.titulo, a.tipo, COALESCE(c.nombre, 'General') AS para, a.lugar
        FROM actividades a LEFT JOIN casas c ON c.id = a.casa_id ORDER BY a.fecha, a.hora`,
      'Colaboradores': `SELECT nombre, telefono, ministerio, CASE activo WHEN 1 THEN 'sí' ELSE 'no' END AS activo FROM colaboradores ORDER BY nombre`,
      'Asistencia colaboradores': `SELECT e.fecha, e.hora, e.titulo AS evento, c.nombre AS colaborador, a.estado, a.motivo FROM asistencia_colaboradores a
        JOIN eventos e ON e.id = a.evento_id JOIN colaboradores c ON c.id = a.colaborador_id ORDER BY e.fecha, e.hora, c.nombre`
    };
    const nombres = Object.keys(hojas);
    const filas = await db.batch(nombres.map((n) => db.prepare(hojas[n])));
    return json(Object.fromEntries(nombres.map((n, i) => [n, filas[i].results])));
  }

  if (recurso === 'probar-correo' && m === 'POST') {
    exigir(u.rol === 'admin', 'Solo un administrador puede probar el correo.', 403);
    const ok = await enviar(env, [{ direcciones: [env.CORREO_AVISOS || BUZON], asunto: 'Prueba de avisos de Red de Vida',
      lineas: ['Los avisos de la plataforma ya funcionan.'] }]);
    exigir(ok, 'El correo no está configurado en Cloudflare.', 400);
    return json({ ok: true });
  }

  // ---------- Usuarios (solo administradores) ----------
  if (recurso === 'usuarios') {
    exigir(u.rol === 'admin', 'Solo un administrador puede gestionar usuarios.', 403);
    if (m === 'GET') {
      return json((await db.prepare('SELECT id,nombre,correo,rol,activo FROM usuarios ORDER BY nombre').all()).results);
    }
    const nombre = texto(b.nombre), correo = texto(b.correo).toLowerCase();
    exigir(nombre && correo.includes('@') && ROLES.includes(b.rol), 'Complete nombre, correo y rol.');
    const repetido = await db.prepare('SELECT id FROM usuarios WHERE correo = ?').bind(correo).first();
    exigir(!repetido || repetido.id === id, 'Ya existe un usuario con ese correo.');
    if (!id) {
      const c = await nuevaClave(b.clave);
      const nuevoId = uid();
      await db.prepare('INSERT INTO usuarios (id,nombre,correo,rol,clave_hash,sal,debe_cambiar) VALUES (?,?,?,?,?,?,1)')
        .bind(nuevoId, nombre, correo, b.rol, c.hash, c.sal).run();
      avisar({ usuarios: [nuevoId], vista: 'inicio', asunto: 'Su cuenta en Red de Vida', lineas: [
        `Se creó su cuenta. Ingrese con el correo ${correo}.`, 'La persona que la creó le entregará su contraseña temporal.'] });
    } else {
      const activo = b.activo ? 1 : 0;
      exigir(id !== u.id || (activo && b.rol === 'admin'), 'No puede quitarse su propio acceso.');
      await db.prepare('UPDATE usuarios SET nombre=?, correo=?, rol=?, activo=? WHERE id=?')
        .bind(nombre, correo, b.rol, activo, id).run();
      if (b.clave) {
        const c = await nuevaClave(b.clave);
        await db.prepare('UPDATE usuarios SET clave_hash=?, sal=?, debe_cambiar=1, intentos=0, bloqueado_hasta=0 WHERE id=?')
          .bind(c.hash, c.sal, id).run();
      }
      if (!activo || b.clave) await db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').bind(id).run();
    }
    return json({ ok: true });
  }
  if (recurso === 'equipo') {
    if (!todo) return json([{ id: u.id, nombre: u.nombre, rol: u.rol }]);
    return json((await db.prepare('SELECT id,nombre,rol FROM usuarios WHERE activo = 1 ORDER BY nombre').all()).results);
  }

  // ---------- Mensajes entre usuarios ----------
  // Cada quien ve solo los suyos. Al administrador no se le escribe; solo otro administrador puede hacerlo.
  if (recurso === 'mensajes') {
    const esAdmin = u.rol === 'admin';
    if (m === 'GET' && !id) {
      const lista = async (propio, otro, oculto) => (await db.prepare(`SELECT m.id, m.asunto, m.texto, m.formato, m.creado, m.leido, m.${otro} AS usuario_id, x.nombre, x.rol, x.activo
        FROM mensajes m LEFT JOIN usuarios x ON x.id = m.${otro} WHERE m.${propio} = ? AND m.${oculto} = 0 ORDER BY m.creado DESC LIMIT 100`).bind(u.id).all()).results
        .map(({ activo, ...x }) => ({ ...x, leido: !!x.leido, puedeEscribirle: !!activo && x.rol !== 'admin' }));
      const { n } = await db.prepare('SELECT COUNT(*) AS n FROM mensajes WHERE para_id = ? AND leido = 0 AND oculto_para = 0').bind(u.id).first();
      return json({ recibidos: await lista('para_id', 'de_id', 'oculto_para'), enviados: await lista('de_id', 'para_id', 'oculto_de'), sinLeer: n });
    }
    const destinatarios = async () => (await db.prepare(`SELECT id, nombre, rol FROM usuarios WHERE activo = 1 AND id <> ? AND rol <> 'admin' ORDER BY nombre`).bind(u.id).all()).results;
    if (m === 'GET' && id === 'destinatarios') return json(await destinatarios());
    if (m === 'POST' && !id) {
      const asunto = String(b.asunto ?? '').trim(), cuerpo = cuerpoRecibido(b);
      exigir(asunto && cuerpo.letras, 'Escriba el asunto y el mensaje.');
      exigir(asunto.length <= 120, 'El asunto puede tener hasta 120 letras.');
      exigir(cuerpo.letras <= 2000, 'El mensaje puede tener hasta 2000 letras.');
      exigir(!cuerpo.excede, 'El mensaje tiene demasiado formato. Quite algunos estilos o divídalo en dos.');
      let para;
      if (b.para === 'todos') {
        exigir(todo, 'Solo el Administrador, el Pastor o la Secretaría pueden escribir a todos.', 403);
        para = (await destinatarios()).map((x) => x.id);
        exigir(para.length, 'No hay otros usuarios activos.');
      } else {
        exigir(Array.isArray(b.para) && b.para.length && b.para.every((x) => typeof x === 'string'), 'Elija a quién le escribe.');
        para = [...new Set(b.para)];
        exigir(para.length <= 100, 'Puede elegir hasta 100 personas.');
        exigir(!para.includes(u.id), 'No puede enviarse un mensaje a usted mismo.');
        const elegidos = (await db.prepare('SELECT id, rol, activo FROM usuarios WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(para)).all()).results;
        exigir(!elegidos.some((x) => x.rol === 'admin'), 'No se pueden enviar mensajes al administrador.', 403);
        exigir(elegidos.length === para.length && elegidos.every((x) => x.activo), 'Una de las personas elegidas ya no está disponible.');
      }
      // Tope de 30 envíos por hora; un envío a varias personas cuenta como uno
      const hora = new Date().toISOString().slice(0, 13), origen = `mensaje:${u.id}:`;
      const { n } = await db.prepare('SELECT COUNT(*) AS n FROM envios WHERE substr(clave, 1, ?) = ? AND fecha = ?').bind(origen.length, origen, hora).first();
      exigir(n < 30, 'Ya envió 30 mensajes en esta hora. Intente más tarde.', 429);
      await db.batch([
        db.prepare('INSERT INTO envios (clave, fecha) VALUES (?, ?)').bind(origen + uid(), hora),
        db.prepare(`INSERT INTO mensajes (id, de_id, para_id, asunto, texto, formato, creado)
          SELECT json_extract(value, '$.id'), ?, json_extract(value, '$.para'), ?, ?, ?, ? FROM json_each(?)`)
          .bind(u.id, asunto, cuerpo.texto, cuerpo.formato, Date.now(), JSON.stringify(para.map((x) => ({ id: uid(), para: x }))))
      ]);
      // Ni el correo ni la notificación llevan el asunto o el texto: se leen dentro de la plataforma
      avisar(...para.map((x) => ({ usuarios: [x], vista: 'mensajes', asunto: `${u.nombre} le envió un mensaje`,
        lineas: [`Tiene un mensaje nuevo de ${u.nombre}.`, 'Léalo dentro de Red de Vida, en la sección Mensajes.'] })));
      return json({ ok: true, enviados: para.length });
    }
    if (m === 'POST' && sub === 'leer') {
      const r = await db.prepare('UPDATE mensajes SET leido = 1 WHERE id = ? AND para_id = ?').bind(id, u.id).run();
      exigir(r.meta.changes, 'No tiene acceso a ese mensaje.', 403);
      return json({ ok: true });
    }
    // Se oculta solo para quien lo borra; la otra persona lo conserva
    if (m === 'DELETE' && id && !sub) {
      const r = await db.prepare(`UPDATE mensajes SET oculto_de = CASE WHEN de_id = ?1 THEN 1 ELSE oculto_de END,
        oculto_para = CASE WHEN para_id = ?1 THEN 1 ELSE oculto_para END WHERE id = ?2 AND ?1 IN (de_id, para_id)`).bind(u.id, id).run();
      exigir(r.meta.changes, 'No tiene acceso a ese mensaje.', 403);
      return json({ ok: true });
    }
    throw new Fallo(404, 'No encontrado.');
  }

  // ---------- Avisos generales ----------
  // Aparecen al entrar hasta que cada persona presiona Enterado. No se envían por correo.
  if (recurso === 'avisos') {
    // Se guarda el instante en que termina el último día (hora de Costa Rica) y se muestra ese día
    const conFecha = (x) => ({ ...x, vence: x.vence ? new Date(x.vence - 6 * 36e5 - 1).toISOString().slice(0, 10) : null });
    if (m === 'GET' && !id) {
      // A quien lo escribió no se le muestra
      return json((await db.prepare(`SELECT a.id, a.titulo, a.texto, a.formato, a.creado, a.vence, x.nombre AS autor, x.rol AS autor_rol FROM avisos_generales a
        LEFT JOIN usuarios x ON x.id = a.autor_id WHERE a.activo = 1 AND (a.vence IS NULL OR a.vence > ?2) AND a.autor_id <> ?1
          AND NOT EXISTS (SELECT 1 FROM avisos_vistos v WHERE v.aviso_id = a.id AND v.usuario_id = ?1)
        ORDER BY a.creado DESC LIMIT 50`).bind(u.id, Date.now()).all()).results.map(conFecha));
    }
    if (m === 'GET' && id === 'gestion') {
      exigir(todo, 'Solo el Pastor, la Secretaría o el Administrador.', 403);
      return json((await db.prepare(`SELECT a.id, a.titulo, a.texto, a.formato, a.creado, a.vence, a.activo, x.nombre AS autor, x.rol AS autor_rol,
          (SELECT COUNT(*) FROM usuarios y WHERE y.activo = 1 AND y.id <> a.autor_id AND EXISTS (SELECT 1 FROM avisos_vistos v WHERE v.aviso_id = a.id AND v.usuario_id = y.id)) AS enterados,
          (SELECT COUNT(*) FROM usuarios y WHERE y.activo = 1 AND y.id <> a.autor_id AND NOT EXISTS (SELECT 1 FROM avisos_vistos v WHERE v.aviso_id = a.id AND v.usuario_id = y.id)) AS faltan
        FROM avisos_generales a LEFT JOIN usuarios x ON x.id = a.autor_id ORDER BY a.creado DESC LIMIT 50`).all()).results
        .map((x) => ({ ...conFecha(x), activo: !!x.activo, vencido: !!x.vence && x.vence <= Date.now() })));
    }
    if (m === 'POST' && !id) {
      exigir(todo, 'Solo el Pastor, la Secretaría o el Administrador pueden publicar avisos.', 403);
      const titulo = String(b.titulo ?? '').trim(), cuerpo = cuerpoRecibido(b);
      exigir(titulo && cuerpo.letras, 'Escriba el título y el aviso.');
      exigir(titulo.length <= 100, 'El título puede tener hasta 100 letras.');
      exigir(cuerpo.letras <= 1000, 'El aviso puede tener hasta 1000 letras.');
      exigir(!cuerpo.excede, 'El aviso tiene demasiado formato. Quite algunos estilos.');
      let vence = null;
      if (b.vence) {
        const dia = esFecha(b.vence) ? Date.parse(b.vence) : NaN;
        exigir(dia && new Date(dia).toISOString().slice(0, 10) === b.vence && b.vence >= hoyCR(), 'La fecha hasta la que se muestra no es válida o ya pasó.');
        vence = dia + 30 * 36e5; // medianoche siguiente en Costa Rica (UTC-6)
      }
      const nuevo = uid();
      await db.prepare('INSERT INTO avisos_generales (id, autor_id, titulo, texto, formato, creado, vence) VALUES (?,?,?,?,?,?,?)').bind(nuevo, u.id, titulo, cuerpo.texto, cuerpo.formato, Date.now(), vence).run();
      return json({ ok: true, id: nuevo });
    }
    const aviso = id && await db.prepare('SELECT autor_id FROM avisos_generales WHERE id = ?').bind(id).first();
    exigir(aviso, 'Ese aviso no existe.', 404);
    if (m === 'POST' && sub === 'enterado') {
      await db.prepare('INSERT OR IGNORE INTO avisos_vistos (aviso_id, usuario_id, fecha) VALUES (?,?,?)').bind(id, u.id, Date.now()).run();
      return json({ ok: true });
    }
    if (m === 'DELETE' && !sub) {
      exigir(todo || aviso.autor_id === u.id, 'No tiene permiso para quitar ese aviso.', 403);
      await db.prepare('UPDATE avisos_generales SET activo = 0 WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    throw new Fallo(404, 'No encontrado.');
  }

  // ---------- Asistencia de colaboradores de la iglesia (secretaría, pastor y administrador) ----------
  if (recurso === 'colaboradores') {
    exigir(todo, 'Solo la Secretaría, el Pastor o el Administrador.', 403);
    if (m === 'GET') {
      // Las cifras cuentan desde la fecha pedida
      const desde = esFecha(url.searchParams.get('desde')) ? url.searchParams.get('desde') : '';
      const cuenta = (estado) => `COALESCE(SUM(e.fecha >= ?1 AND a.estado = '${estado}'), 0)`;
      return json((await db.prepare(`SELECT c.*, ${cuenta('presente')} AS presentes, ${cuenta('tarde')} AS tardes,
          ${cuenta('ausente')} AS ausentes, ${cuenta('justificado')} AS justificados
        FROM colaboradores c LEFT JOIN asistencia_colaboradores a ON a.colaborador_id = c.id LEFT JOIN eventos e ON e.id = a.evento_id
        GROUP BY c.id ORDER BY c.nombre COLLATE NOCASE`).bind(desde).all()).results);
    }
    const datos = (x) => [texto(x.nombre), texto(x.telefono, 30), texto(x.ministerio)];
    if (m === 'DELETE' && id) {
      await db.batch([db.prepare('DELETE FROM asistencia_colaboradores WHERE colaborador_id = ?').bind(id), db.prepare('DELETE FROM colaboradores WHERE id = ?').bind(id)]);
      return json({ ok: true });
    }
    if (id) {
      exigir(texto(b.nombre), 'Escriba el nombre.');
      await db.prepare('UPDATE colaboradores SET nombre=?, telefono=?, ministerio=?, activo=? WHERE id=?')
        .bind(...datos(b), b.activo === false ? 0 : 1, id).run();
      return json({ ok: true });
    }
    // Uno o varios; quien ya está en el banco no se repite
    const lista = (Array.isArray(b.lista) ? b.lista : [b]).filter((x) => texto(x?.nombre));
    exigir(lista.length && lista.length <= 300, 'Escriba al menos un nombre (máximo 300 a la vez).');
    const vistos = new Set((await db.prepare('SELECT nombre FROM colaboradores').all()).results.map((x) => x.nombre.toLowerCase()));
    const nuevos = lista.filter((x) => { const n = texto(x.nombre).toLowerCase(); return !vistos.has(n) && vistos.add(n); });
    if (nuevos.length) await db.batch(nuevos.map((x) => db.prepare('INSERT INTO colaboradores (id,nombre,telefono,ministerio) VALUES (?,?,?,?)').bind(uid(), ...datos(x))));
    return json({ agregados: nuevos.length, repetidos: lista.length - nuevos.length });
  }
  if (recurso === 'eventos') {
    exigir(todo, 'Solo la Secretaría, el Pastor o el Administrador.', 403);
    if (m === 'GET' && !id) {
      return json((await db.prepare(`SELECT e.*, COALESCE(SUM(a.estado = 'presente'), 0) AS presentes, COALESCE(SUM(a.estado = 'tarde'), 0) AS tardes,
          COALESCE(SUM(a.estado = 'ausente'), 0) AS ausentes, COALESCE(SUM(a.estado = 'justificado'), 0) AS justificados
        FROM eventos e LEFT JOIN asistencia_colaboradores a ON a.evento_id = e.id
        GROUP BY e.id ORDER BY e.fecha DESC, e.hora DESC LIMIT 300`).all()).results);
    }
    if (!id) {
      const titulo = texto(b.titulo), hora = texto(b.hora, 10);
      exigir(titulo && esFecha(b.fecha), 'Complete el nombre del evento y la fecha.');
      const ya = await db.prepare('SELECT id FROM eventos WHERE titulo = ? AND fecha = ? AND hora = ?').bind(titulo, b.fecha, hora).first();
      if (ya) return json({ id: ya.id });
      const nuevo = uid();
      await db.prepare('INSERT INTO eventos (id,tipo,titulo,fecha,hora,creado_por) VALUES (?,?,?,?,?,?)').bind(nuevo, texto(b.tipo, 20), titulo, b.fecha, hora, u.id).run();
      return json({ id: nuevo });
    }
    const evento = await db.prepare('SELECT * FROM eventos WHERE id = ?').bind(id).first();
    exigir(evento, 'Ese evento no existe.', 404);
    if (m === 'GET') {
      return json({ evento, marcas: (await db.prepare('SELECT colaborador_id, estado, motivo FROM asistencia_colaboradores WHERE evento_id = ?').bind(id).all()).results });
    }
    if (m === 'DELETE') {
      await db.batch([db.prepare('DELETE FROM asistencia_colaboradores WHERE evento_id = ?').bind(id), db.prepare('DELETE FROM eventos WHERE id = ?').bind(id)]);
      return json({ ok: true });
    }
    // Quien no se marcó queda ausente
    if (sub === 'faltantes') {
      await db.prepare(`INSERT OR IGNORE INTO asistencia_colaboradores (evento_id, colaborador_id, estado, motivo)
        SELECT ?, id, 'ausente', '' FROM colaboradores WHERE activo = 1`).bind(id).run();
      return json({ ok: true });
    }
    // Cada marca se guarda al tocarla; sin estado se borra
    exigir(await db.prepare('SELECT 1 FROM colaboradores WHERE id = ?').bind(String(b.colaborador_id ?? '')).first(), 'Esa persona no está en el banco.');
    if (!b.estado) {
      await db.prepare('DELETE FROM asistencia_colaboradores WHERE evento_id = ? AND colaborador_id = ?').bind(id, b.colaborador_id).run();
    } else {
      exigir(['presente', 'tarde', 'ausente', 'justificado'].includes(b.estado), 'Estado no válido.');
      await db.prepare('INSERT OR REPLACE INTO asistencia_colaboradores (evento_id, colaborador_id, estado, motivo) VALUES (?,?,?,?)')
        .bind(id, b.colaborador_id, b.estado, ['ausente', 'justificado', 'tarde'].includes(b.estado) ? texto(b.motivo) : '').run();
    }
    return json({ ok: true });
  }

  // ---------- Casas de Comunión e integrantes ----------
  if (recurso === 'casas') {
    if (m === 'GET' && !id) return json(await casasDe(db, u));
    if (m === 'GET' && sub === 'integrantes') {
      await exigirCasa(db, u, id);
      return json((await db.prepare('SELECT * FROM integrantes WHERE casa_id = ? AND activo = 1 ORDER BY nombre').bind(id).all()).results);
    }
    if (m === 'POST' && sub === 'integrantes') {
      const casa = await exigirCasa(db, u, id);
      const nombre = texto(b.nombre);
      exigir(nombre, 'Escriba el nombre.');
      await db.prepare('INSERT INTO integrantes (id,casa_id,nombre,telefono) VALUES (?,?,?,?)')
        .bind(uid(), id, nombre, texto(b.telefono, 30)).run();
      const ahora = periodoActual();
      if (await db.prepare('SELECT 1 FROM registros WHERE casa_id = ? AND anio = ? AND cuatri = ?').bind(id, Math.floor(ahora / 3), ahora % 3).first()) {
        await altaAMitad(db, env, u, casa, [{ nombre, telefono: texto(b.telefono, 30) }], avisar);
      }
      return json({ ok: true });
    }
    exigir(todo, 'No tiene permiso para modificar casas.', 403);
    const nombre = texto(b.nombre);
    exigir(nombre, 'Escriba el nombre de la casa.');
    exigir(!b.guia2_id || b.guia2_id !== b.guia_id, 'Elija dos guías distintos.');
    const datos = [nombre, texto(b.sede), await usuarioActivo(db, b.guia_id), await usuarioActivo(db, b.guia2_id), await usuarioActivo(db, b.encargado_id),
      texto(b.dia, 20), texto(b.hora, 10), texto(b.direccion), b.activa === false ? 0 : 1];
    const antes = id ? await db.prepare('SELECT guia_id, guia2_id, encargado_id FROM casas WHERE id = ?').bind(id).first() : null;
    const anteriores = Object.values(antes || {});
    const asignados = [datos[2], datos[3], datos[4]].filter((x) => x && !anteriores.includes(x));
    if (id) {
      await db.prepare('UPDATE casas SET nombre=?,sede=?,guia_id=?,guia2_id=?,encargado_id=?,dia=?,hora=?,direccion=?,activa=? WHERE id=?')
        .bind(...datos, id).run();
    } else {
      await db.prepare('INSERT INTO casas (nombre,sede,guia_id,guia2_id,encargado_id,dia,hora,direccion,activa,id,creado) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(...datos, uid(), Date.now()).run();
    }
    if (asignados.length) {
      avisar({ usuarios: asignados, vista: 'casas', asunto: `Se le asignó ${nombre}`,
        lineas: [`Ahora tiene a cargo la Casa de Comunión ${nombre}.`] });
    }
    return json({ ok: true });
  }
  if (recurso === 'integrantes' && m === 'DELETE') {
    const i = await db.prepare('SELECT casa_id FROM integrantes WHERE id = ?').bind(id).first();
    exigir(i, 'No existe.', 404);
    exigir(todo, 'Solo la Secretaría, el Pastor o el Administrador pueden quitar personas.', 403);
    await db.prepare('UPDATE integrantes SET activo = 0 WHERE id = ?').bind(id).run();
    return json({ ok: true });
  }
  // Deja la casa pero sigue en la iglesia: pasa a "solo asisten". Como al quitar, la fila queda inactiva y conserva sus asistencias
  if (recurso === 'integrantes' && m === 'POST' && sub === 'salir') {
    const i = await db.prepare('SELECT casa_id, nombre, telefono FROM integrantes WHERE id = ? AND activo = 1').bind(id).first();
    exigir(i, 'Esa persona ya no está en la lista.', 404);
    await exigirCasa(db, u, i.casa_id);
    // Sin teléfono no se puede saber si es la misma persona o alguien con el mismo nombre: se conserva a las dos
    const digitos = (v) => String(v ?? '').replace(/\D/g, '');
    const tel = digitos(i.telefono);
    const ya = tel && (await db.prepare('SELECT id, nombre, telefono FROM censo').all()).results
      .find((c) => digitos(c.telefono) === tel && nombrePlano(c.nombre) === nombrePlano(i.nombre));
    const nuevo = uid();
    const hechos = await db.batch([
      // En censo el sexo es obligatorio: si falta en la casa queda vacío, por completar
      ...(ya ? [] : [db.prepare(`INSERT INTO censo (id,nombre,telefono,sexo,edad,codigo,codigo_por,revisado,creado)
        SELECT ?1, nombre, telefono, COALESCE(sexo, ''), edad, codigo, codigo_por, 1, ?2 FROM integrantes WHERE id = ?3 AND activo = 1`).bind(nuevo, Date.now(), id)]),
      db.prepare('UPDATE integrantes SET activo = 0 WHERE id = ? AND activo = 1').bind(id)
    ]);
    exigir(hechos.at(-1).meta.changes, 'Esa persona ya no está en la lista.', 404);
    return json({ ok: true, censo_id: ya ? ya.id : nuevo, ya_estaba: !!ya });
  }

  // ---------- Congregación (censo) ----------
  if (recurso === 'censo') {
    if (m === 'GET') {
      const activas = (await casasDe(db, u)).filter((c) => c.activa);
      const casas = (await db.prepare(`SELECT i.id, i.nombre, i.telefono, i.sexo, i.edad, i.codigo, i.codigo_por, i.casa_id, c.nombre AS casa
        FROM integrantes i JOIN casas c ON c.id = i.casa_id WHERE i.activo = 1 AND i.casa_id IN (SELECT value FROM json_each(?))
        ORDER BY c.nombre, i.nombre COLLATE NOCASE`).bind(JSON.stringify(activas.map((c) => c.id))).all()).results;
      if (!todo) return json({ casas, iglesia: [] });
      return json({ casas, iglesia: (await db.prepare('SELECT * FROM censo ORDER BY revisado, nombre COLLATE NOCASE').all()).results,
        casasLista: activas.map((c) => ({ id: c.id, nombre: c.nombre })) });
    }
    // Ficha de una persona del banco. Los guías completan las de su casa; la Secretaría, el Pastor y el Administrador, cualquiera
    if (m === 'POST' && sub === 'ficha') {
      let casaDe = null;
      if (b.tipo === 'casa') {
        const i = await db.prepare('SELECT casa_id FROM integrantes WHERE id = ? AND activo = 1').bind(id).first();
        exigir(i, 'Esa persona ya no está en la lista.', 404);
        await exigirCasa(db, u, i.casa_id);
        casaDe = true;
      } else {
        exigir(todo, 'Solo la Secretaría, el Pastor o el Administrador.', 403);
        exigir(await db.prepare('SELECT 1 FROM censo WHERE id = ?').bind(id).first(), 'Esa persona ya no está en la lista.', 404);
      }
      const campos = [], valores = [];
      if (b.sexo !== undefined) { campos.push('sexo = ?'); valores.push(sexoValido(b.sexo)); }
      if (b.edad !== undefined) { campos.push('edad = ?'); valores.push(edadValida(b.edad)); }
      let por = null;
      if (b.codigo !== undefined) {
        const codigo = codigoValido(b.codigo);
        por = codigo ? `${u.nombre} (${CARGO[u.rol]})` : null;
        campos.push('codigo = ?', 'codigo_por = ?'); valores.push(codigo, por);
      }
      exigir(campos.length, 'No hay nada que guardar.');
      await db.prepare(`UPDATE ${casaDe ? 'integrantes' : 'censo'} SET ${campos.join(', ')} WHERE id = ?`).bind(...valores, id).run();
      return json({ ok: true, por });
    }
    exigir(todo, 'Solo la Secretaría, el Pastor o el Administrador.', 403);
    // Es la misma persona que un integrante de casa: se completa su ficha sin pisar lo que ya tenga y se quita del censo
    if (m === 'POST' && sub === 'fusionar') {
      const c = await db.prepare('SELECT * FROM censo WHERE id = ?').bind(id).first();
      const i = await db.prepare('SELECT id FROM integrantes WHERE id = ? AND activo = 1').bind(String(b.integrante_id ?? '')).first();
      exigir(c && i, 'Esa persona ya no está en la lista.', 404);
      await db.batch([
        db.prepare(`UPDATE integrantes SET sexo = COALESCE(sexo, NULLIF(?1, '')), edad = COALESCE(edad, ?2), telefono = CASE WHEN COALESCE(telefono, '') = '' THEN ?3 ELSE telefono END,
          codigo_por = CASE WHEN codigo IS NULL THEN ?5 ELSE codigo_por END, codigo = COALESCE(codigo, ?4) WHERE id = ?6`)
          .bind(c.sexo, c.edad, c.telefono || '', c.codigo, c.codigo_por, i.id),
        db.prepare('DELETE FROM censo WHERE id = ?').bind(id)
      ]);
      return json({ ok: true });
    }
    // Empieza a ir a una casa: pasa del censo a la lista de integrantes con todos sus datos
    if (m === 'POST' && sub === 'asignar') {
      const c = await db.prepare('SELECT nombre, telefono FROM censo WHERE id = ?').bind(id).first();
      exigir(c, 'Esa persona ya no está en la lista.', 404);
      const casa = (await casasDe(db, u)).find((x) => x.id === b.casa_id);
      exigir(casa, 'Esa casa no existe.', 404);
      exigir(casa.activa, 'Esa casa está inactiva. Elija otra.');
      const gente = (await db.prepare('SELECT nombre FROM integrantes WHERE casa_id = ? AND activo = 1').bind(casa.id).all()).results;
      exigir(!gente.some((i) => nombrePlano(i.nombre) === nombrePlano(c.nombre)),
        `En ${casa.nombre} ya hay una persona llamada ${c.nombre}. Si es la misma, use "Es la misma persona".`, 409);
      const nuevo = uid();
      const [alta] = await db.batch([
        db.prepare(`INSERT INTO integrantes (id,casa_id,nombre,telefono,sexo,edad,codigo,codigo_por)
          SELECT ?1, ?2, nombre, COALESCE(telefono, ''), NULLIF(sexo, ''), edad, codigo, codigo_por FROM censo WHERE id = ?3`).bind(nuevo, casa.id, id),
        db.prepare('DELETE FROM censo WHERE id = ?').bind(id)
      ]);
      // Si otra persona la asignó en el mismo instante, aquí ya no se creó nada
      exigir(alta.meta.changes, 'Esa persona ya no está en la lista.', 404);
      // Igual que al agregarla desde la casa: con la boleta ya entregada entra a seguimiento
      const ahora = periodoActual();
      if (await db.prepare('SELECT 1 FROM registros WHERE casa_id = ? AND anio = ? AND cuatri = ?').bind(casa.id, Math.floor(ahora / 3), ahora % 3).first()) {
        await altaAMitad(db, env, u, casa, [{ nombre: c.nombre, telefono: c.telefono || '' }], avisar);
      }
      return json({ ok: true, integrante_id: nuevo });
    }
    if (m === 'DELETE' && id) {
      await db.prepare('DELETE FROM censo WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
    exigir(m === 'POST', 'No encontrado.', 404);
    // Aprobar de una vez lo que llegó por el formulario: solo lo que se vio en pantalla
    if (id === 'aprobar') {
      const ids = Array.isArray(b.ids) ? b.ids.map(String) : [];
      await db.prepare('UPDATE censo SET revisado = 1 WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).run();
      return json({ ok: true });
    }
    exigir(id, 'No encontrado.', 404);
    const nombre = texto(b.nombre, 80);
    exigir(nombre, 'Escriba el nombre.');
    const d = datosCenso(b), codigo = codigoValido(b.codigo), fila = [nombre, texto(b.telefono, 30), d.sexo, d.edad];
    const previo = id !== 'nueva' ? await db.prepare('SELECT codigo, codigo_por FROM censo WHERE id = ?').bind(id).first() : null;
    // El código solo cambia de autor si se cambió el código
    const por = !codigo ? null : previo?.codigo === codigo ? previo.codigo_por : `${u.nombre} (${CARGO[u.rol]})`;
    if (id !== 'nueva') await db.prepare('UPDATE censo SET nombre = ?, telefono = ?, sexo = ?, edad = ?, codigo = ?, codigo_por = ?, revisado = 1 WHERE id = ?').bind(...fila, codigo, por, id).run();
    else await db.prepare('INSERT INTO censo (nombre,telefono,sexo,edad,codigo,codigo_por,id,revisado,creado) VALUES (?,?,?,?,?,?,?,1,?)').bind(...fila, codigo, por, uid(), Date.now()).run();
    return json({ ok: true });
  }

  // ---------- Reporte semanal ----------
  if (recurso === 'inasistencias' && m === 'GET') {
    return json(await sinLlegar(db, (await casasDe(db, u)).map((c) => c.id)));
  }

  if (recurso === 'reportes') {
    if (m === 'GET') {
      const visibles = new Set((await casasDe(db, u)).map((c) => c.id));
      const casa = url.searchParams.get('casa'), fecha = url.searchParams.get('fecha');
      if (casa && fecha) {
        const c = await exigirCasa(db, u, casa);
        const r = await db.prepare('SELECT * FROM reportes WHERE casa_id = ? AND fecha = ?').bind(casa, fecha).first();
        const asistencias = r ? (await db.prepare('SELECT * FROM asistencias WHERE reporte_id = ?').bind(r.id).all()).results : [];
        const autor = r && await db.prepare('SELECT nombre FROM usuarios WHERE id = ?').bind(r.creado_por).first();
        // Personas nuevas de los guías de la casa en los 7 días que terminan en la reunión (sin las anotaciones)
        let nuevas = [], seguimientos = [];
        if (r) {
          const deLaCasa = '(p.guia_id IN (?1, ?2) OR p.guia2_id IN (?1, ?2))';
          const semana = (campo) => `${campo} > date(?3, '-7 days') AND ${campo} <= ?3`;
          const q = (sql) => db.prepare(sql).bind(c.guia_id || '-', c.guia2_id || '-', fecha).all();
          nuevas = (await q(`SELECT p.nombre FROM personas p WHERE ${deLaCasa} AND ${semana('p.fecha_ingreso')} ORDER BY p.numero`)).results.map((x) => x.nombre);
          seguimientos = (await q(`SELECT p.nombre, s.tipo, s.resultado FROM seguimientos s JOIN personas p ON p.id = s.persona_id
            WHERE ${deLaCasa} AND ${semana('s.fecha')} ORDER BY s.fecha, p.nombre`)).results;
        }
        return json({ reporte: r && { ...r, autor: autor?.nombre }, asistencias, nuevas, seguimientos });
      }
      const filas = (await db.prepare(`SELECT r.*, c.nombre AS casa,
          SUM(a.estado = 'presente') AS presentes, SUM(a.estado = 'ausente') AS ausentes,
          SUM(a.estado = 'justificado') AS justificados
        FROM reportes r JOIN casas c ON c.id = r.casa_id LEFT JOIN asistencias a ON a.reporte_id = r.id
        GROUP BY r.id ORDER BY r.fecha DESC, c.nombre LIMIT 500`).all()).results;
      return json(filas.filter((r) => visibles.has(r.casa_id)));
    }
    exigir((await exigirCasa(db, u, b.casa_id)).reporta, 'El reporte de esta casa lo envían sus guías o el Pastor.', 403);
    exigir(esFecha(b.fecha), 'Elija la fecha de la reunión.');
    const ofrenda = Number(b.ofrenda || 0), visitas = Number(b.visitas || 0);
    exigir(Number.isInteger(ofrenda) && ofrenda >= 0 && Number.isInteger(visitas) && visitas >= 0,
      'La ofrenda y las visitas deben ser números enteros.');
    // Sin respuesta queda vacío (reportes anteriores a esta pregunta) y no borra la que ya hubiera
    const meta = ['0', '1'].includes(String(b.meta)) ? Number(b.meta) : null;
    const propios = new Set((await db.prepare('SELECT id FROM integrantes WHERE casa_id = ?').bind(b.casa_id).all()).results.map((x) => x.id));
    const lista = Array.isArray(b.asistencias) ? b.asistencias : [];
    exigir(lista.every((a) => propios.has(a.integrante_id) && ['presente', 'ausente', 'justificado'].includes(a.estado)),
      'La lista de asistencia no es válida.');
    const previo = await db.prepare('SELECT id FROM reportes WHERE casa_id = ? AND fecha = ?').bind(b.casa_id, b.fecha).first();
    const rid = previo?.id || uid();
    await db.batch([
      db.prepare(`INSERT INTO reportes (id,casa_id,fecha,ofrenda,meta,visitas,tema,observaciones,creado_por) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(casa_id,fecha) DO UPDATE SET ofrenda=excluded.ofrenda, meta=COALESCE(excluded.meta, meta), visitas=excluded.visitas,
        tema=excluded.tema, observaciones=excluded.observaciones, creado_por=excluded.creado_por`)
        .bind(rid, b.casa_id, b.fecha, ofrenda, meta, visitas, texto(b.tema), texto(b.observaciones, 1000), u.id),
      ...lista.map((a) => db.prepare('INSERT OR REPLACE INTO asistencias VALUES (?,?,?,?)')
        .bind(rid, a.integrante_id, a.estado, texto(a.motivo)))
    ]);
    const casa = await db.prepare('SELECT nombre, encargado_id, guia_id, guia2_id FROM casas WHERE id = ?').bind(b.casa_id).first();
    // Alerta por 3 faltas seguidas: una sola vez por cada racha
    const marcados = new Set(lista.map((a) => a.integrante_id));
    const alertas = [];
    for (const x of (await sinLlegar(db, [b.casa_id])).filter((x) => marcados.has(x.id))) {
      const nueva = await db.prepare('INSERT OR IGNORE INTO envios (clave, fecha) VALUES (?, ?)').bind(`inasistencia:${x.id}:${x.desde}`, b.fecha).run();
      if (nueva.meta.changes) alertas.push(`${x.nombre} ha faltado ${x.faltas} reuniones seguidas (desde el ${x.desde}${x.justificadas ? `, ${x.justificadas} con justificación` : ''}).`);
    }
    if (alertas.length) avisar({ usuarios: [casa.guia_id, casa.guia2_id, casa.encargado_id], vista: 'inicio', asunto: `No están llegando: ${casa.nombre}`,
      lineas: [...alertas, 'Conviene llamarles o visitarles.'] });
    if (!previo) {
      const presentes = lista.filter((a) => a.estado === 'presente').length;
      avisar({ aEquipo: true, autor: u.id, usuarios: [casa.encargado_id], direcciones: [env.CORREO_AVISOS || BUZON], vista: 'reportes', asunto: `Reporte recibido: ${casa.nombre}`,
        lineas: [`${u.nombre} envió el reporte del ${b.fecha}.`, `Presentes: ${presentes} de ${lista.length}. Visitas: ${visitas}.`, ...(meta === null ? [] : [meta ? 'Se llegó a la meta de Corbán.' : 'No se llegó a la meta de Corbán.'])] });
    }
    return json({ ok: true });
  }

  // ---------- Personas nuevas y seguimiento ----------
  if (recurso === 'solicitudes') {
    exigir(todo, 'Solo la Secretaría, el Pastor o el Administrador.', 403);
    if (m === 'GET') return json((await db.prepare('SELECT * FROM solicitudes ORDER BY atendida, creado DESC LIMIT 100').all()).results);
    if (m === 'DELETE') await db.prepare('DELETE FROM solicitudes WHERE id = ?').bind(id).run();
    else await db.prepare('UPDATE solicitudes SET atendida = ? WHERE id = ?').bind(b.atendida ? 1 : 0, id).run();
    return json({ ok: true });
  }
  if (recurso === 'personas') {
    if (m === 'GET' && !id) return json(await personasDe(db, u));
    if (sub === 'notas') {
      const p = await exigirPersona(db, u, id);
      if (m === 'GET') {
        return json((await db.prepare(`SELECT s.fecha, s.nota, s.tipo, s.resultado, x.nombre AS autor FROM seguimientos s
          LEFT JOIN usuarios x ON x.id = s.usuario_id WHERE s.persona_id = ? ORDER BY s.fecha DESC`).bind(id).all()).results);
      }
      const nota = texto(b.nota, 1000);
      exigir(nota && esFecha(b.fecha) && b.fecha <= hoyCR(), 'Escriba lo realizado y una fecha que no sea futura.');
      exigir(['visita', 'llamada'].includes(b.tipo) && ['continua', 'integrada', 'retirada', 'sin_contacto'].includes(b.resultado), 'Indique el tipo de contacto y el resultado.');
      exigir(p.estado === 'seguimiento', 'Este seguimiento ya está cerrado.');
      // Un intento sin respuesta queda anotado, pero no cumple la primera visita ni mueve la fecha
      const intento = b.resultado === 'sin_contacto';
      const estado = intento || b.resultado === 'continua' ? 'seguimiento' : b.resultado;
      // El primer reporte cumple la visita de 48 horas; los siguientes (o uno atrasado) abren otros 30 días
      const limite = b.resultado === 'continua' && (p.contacto || !p.creado || p.fecha_limite < hoyCR()) ? hoyCR(30) : p.fecha_limite;
      const cambios = [
        db.prepare('INSERT INTO seguimientos (id,persona_id,fecha,nota,usuario_id,tipo,resultado) VALUES (?,?,?,?,?,?,?)').bind(uid(), id, b.fecha, nota, u.id, b.tipo, b.resultado),
        db.prepare('UPDATE personas SET contacto = COALESCE(contacto, ?), estado = ?, fecha_limite = ? WHERE id = ?').bind(intento ? null : Date.now(), estado, limite, id)
      ];
      let sumada = '';
      if (b.resultado === 'integrada') {
        // Entra a la lista de la casa de sus guías, si todavía no está
        const casa = await db.prepare(`SELECT id, nombre FROM casas WHERE activa = 1 AND (guia_id IN (?1, ?2) OR guia2_id IN (?1, ?2))
          ORDER BY (guia_id IN (?1, ?2)) + (guia2_id IN (?1, ?2)) DESC LIMIT 1`).bind(p.guia_id, p.guia2_id).first();
        if (casa && !(await db.prepare('SELECT 1 FROM integrantes WHERE casa_id = ? AND activo = 1 AND lower(nombre) = lower(?)').bind(casa.id, p.nombre).first())) {
          cambios.push(db.prepare('INSERT INTO integrantes (id,casa_id,nombre,telefono) VALUES (?,?,?,?)').bind(uid(), casa.id, p.nombre, p.telefono || ''));
          sumada = casa.nombre;
        }
      }
      await db.batch(cambios);
      const encargados = (await db.prepare(`SELECT DISTINCT encargado_id AS id FROM casas WHERE guia_id IN (?1, ?2) OR guia2_id IN (?1, ?2)`).bind(p.guia_id, p.guia2_id).all()).results;
      const resultado = { continua: 'Continúa en seguimiento', integrada: 'Se integra', retirada: 'No continúa', sin_contacto: 'No se logró contactar' }[b.resultado];
      avisar({ aEquipo: true, autor: u.id, usuarios: [p.guia_id, p.guia2_id, ...encargados.map((x) => x.id)].filter((x) => x !== u.id), direcciones: [env.CORREO_AVISOS || BUZON], vista: 'personas',
        asunto: `Reporte de seguimiento: ${p.nombre}`,
        lineas: [`${u.nombre} reportó una ${b.tipo} del ${b.fecha}.`, ...(intento ? ['Todavía hay que volver a intentarlo.'] : []), `Resultado: ${resultado}.`, nota, ...(sumada ? [`Se agregó a la lista de ${sumada}.`] : [])] });
      return json({ ok: true });
    }
    const nombre = texto(b.nombre);
    exigir(nombre && esFecha(b.fecha_ingreso) && esFecha(b.fecha_limite), 'Complete nombre y fechas.');
    const estado = ['seguimiento', 'integrada', 'retirada'].includes(b.estado) ? b.estado : 'seguimiento';
    const previa = id ? await exigirPersona(db, u, id) : null;
    // Solo quien ve todo puede reasignar los guías. Un guía puede compartir una persona nueva con el otro guía de su casa.
    let guia, guia2;
    if (todo) {
      guia = await usuarioActivo(db, b.guia_id);
      guia2 = await usuarioActivo(db, b.guia2_id);
    } else if (previa) {
      guia = previa.guia_id;
      guia2 = previa.guia2_id;
    } else {
      guia = u.id;
      guia2 = b.guia2_id || null;
      exigir(!guia2 || (await db.prepare('SELECT 1 FROM casas WHERE (guia_id = ?1 AND guia2_id = ?2) OR (guia_id = ?2 AND guia2_id = ?1)').bind(u.id, guia2).first()),
        'Solo puede compartirla con el otro guía de su casa.', 403);
    }
    if (!guia) { guia = guia2; guia2 = null; }
    exigir(!guia2 || guia2 !== guia, 'Elija dos guías distintos.');
    const formacion = b.formacion || null;
    exigir(!formacion || (esFecha(formacion) && formacion <= hoyCR()), 'La fecha de la Escuela de Formación no puede ser futura.');
    const datos = [nombre, texto(b.telefono, 30), texto(b.direccion), texto(b.actividad), b.fecha_ingreso, guia, guia2, b.fecha_limite, estado, formacion];
    if (id) {
      await db.prepare('UPDATE personas SET nombre=?,telefono=?,direccion=?,actividad=?,fecha_ingreso=?,guia_id=?,guia2_id=?,fecha_limite=?,estado=?,formacion=? WHERE id=?')
        .bind(...datos, id).run();
    } else {
      await db.prepare('INSERT INTO personas (nombre,telefono,direccion,actividad,fecha_ingreso,guia_id,guia2_id,fecha_limite,estado,formacion,id,creado,numero) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(numero), 0) + 1 FROM personas))')
        .bind(...datos, uid(), Date.now()).run();
    }
    const nuevos = [guia, guia2].filter((g) => g && g !== u.id && g !== previa?.guia_id && g !== previa?.guia2_id);
    if (nuevos.length) {
      avisar({ usuarios: nuevos, vista: 'personas', asunto: 'Se le asignó una persona nueva',
        lineas: [`Se le asignó el seguimiento de ${nombre}.`, 'Haga la primera visita o llamada en las próximas 48 horas y envíe su reporte.', `Seguimiento antes del ${b.fecha_limite}.`] });
    }
    return json({ ok: true });
  }

  // ---------- Registro de Casa de Comunión (uno por cuatrimestre) ----------
  if (recurso === 'registros') {
    const hoy = new Date(Date.now() - 6 * 36e5).toISOString().slice(0, 10);
    if (m === 'POST' && sub === 'recibido') {
      exigir(todo, 'Solo el Pastor o Secretario marca el recibido.', 403);
      await db.prepare('UPDATE registros SET fecha_recibido = ?, recibido_por = ? WHERE id = ?').bind(hoy, u.id, id).run();
      return json({ ok: true });
    }
    const q = (n) => (m === 'GET' ? url.searchParams.get(n) : b[n]);
    const anio = Number(q('anio')), cuatri = Number(q('cuatri'));
    exigir(Number.isInteger(anio) && anio > 2000 && anio < 2100 && [0, 1, 2].includes(cuatri), 'Cuatrimestre no válido.');
    const casas = await casasDe(db, u);
    if (m === 'GET' && !q('casa')) {
      const filas = (await db.prepare(`SELECT r.casa_id, r.fecha_entrega, r.fecha_recibido, r.datos FROM registros r
        WHERE r.anio = ? AND r.cuatri = ?`).bind(anio, cuatri).all()).results;
      return json(casas.filter((c) => c.activa).map((c) => {
        const { datos, ...f } = filas.find((x) => x.casa_id === c.id) || {};
        return { id: c.id, nombre: c.nombre, ...f, incompleto: !!datos && faltanDatos(c, JSON.parse(datos)).length > 0 };
      }));
    }
    const casa = await exigirCasa(db, u, q('casa') || b.casa_id);
    const previo = await db.prepare(`SELECT r.*, e.nombre AS enviado, x.nombre AS recibe FROM registros r
      LEFT JOIN usuarios e ON e.id = r.enviado_por LEFT JOIN usuarios x ON x.id = r.recibido_por
      WHERE r.casa_id = ? AND r.anio = ? AND r.cuatri = ?`).bind(casa.id, anio, cuatri).first();
    const miembros = (await db.prepare('SELECT * FROM integrantes WHERE casa_id = ? AND activo = 1 ORDER BY nombre').bind(casa.id).all()).results;
    const anterior = await db.prepare(`SELECT datos FROM registros WHERE casa_id = ? AND (anio * 3 + cuatri) < ?
      ORDER BY anio DESC, cuatri DESC LIMIT 1`).bind(casa.id, anio * 3 + cuatri).first();
    // Cada guía modifica solo sus propios datos; si no es guía de la casa, solo admin, pastor o secretaría
    const ids2 = [casa.guia_id, casa.guia2_id];
    const mio = ids2.indexOf(u.id);
    const editable = [0, 1].map((n) => (mio >= 0 ? n === mio : todo));
    const nombres = [];
    for (const x of ids2) nombres.push(x ? (await db.prepare('SELECT nombre FROM usuarios WHERE id = ?').bind(x).first())?.nombre || '' : '');
    const guardados = previo ? JSON.parse(previo.datos).guias : null;
    const pasados = anterior ? JSON.parse(anterior.datos).guias : null;
    const guias = [0, 1].map((n) => (guardados?.[n]?.nombre ? guardados[n]
      : pasados?.[n]?.nombre && pasados[n].nombre === nombres[n] ? pasados[n] : { nombre: nombres[n], telefono: '', ministerio: '' }));
    if (m === 'GET') {
      return json({ registro: previo && { ...previo, datos: JSON.parse(previo.datos) },
        anterior: anterior && JSON.parse(anterior.datos), casa, miembros, guias, editable });
    }
    const d = b.datos || {};
    // "original" es lo que tenía el formulario al abrirse: lo que no se tocó toma el valor guardado más reciente
    const o = b.original;
    if (o && previo && Array.isArray(d.integrantes) && Array.isArray(o.integrantes)) {
      const actual = JSON.parse(previo.datos);
      for (const k of ['zona', 'apertura', 'dia', 'hora', 'canton', 'distrito', 'direccion', 'anfitrion', 'anfitrion_tel', 'notas']) {
        if (texto(d[k], 1000) === texto(o[k], 1000)) d[k] = actual[k] ?? d[k];
      }
      // La lista de un cuatrimestre pasado no se mezcla con los integrantes de hoy
      if (anio * 3 + cuatri >= periodoActual()) {
        const abiertos = new Map(o.integrantes.filter((i) => i.id).map((i) => [i.id, i]));
        const propios = new Map(d.integrantes.filter((i) => i.id).map((i) => [i.id, i]));
        const lista = [];
        for (const x of miembros) {
          const mia = propios.get(x.id), antes = abiertos.get(x.id);
          const guardada = { ...(actual.integrantes || []).find((i) => i.id === x.id), id: x.id, nombre: x.nombre, telefono: x.telefono };
          if (!mia && antes) continue; // esta persona la quitó
          if (!mia) { lista.push(guardada); continue; } // la agregó otra persona mientras tanto
          for (const k of ['nombre', 'telefono', 'visita', 'leccion', 'renovarte', 'sirve']) {
            if (antes && texto(mia[k]) === texto(antes[k])) mia[k] = guardada[k] ?? mia[k];
          }
          lista.push(mia);
        }
        d.integrantes = [...lista, ...d.integrantes.filter((i) => !i.id)];
      }
    }
    const datos = {};
    for (const k of ['zona', 'apertura', 'dia', 'hora', 'canton', 'distrito', 'direccion', 'anfitrion', 'anfitrion_tel']) datos[k] = texto(d[k]);
    datos.notas = texto(d.notas, 1000);
    datos.guias = [0, 1].map((n) => (editable[n]
      ? { nombre: texto(d.guias?.[n]?.nombre), telefono: texto(d.guias?.[n]?.telefono, 30), ministerio: texto(d.guias?.[n]?.ministerio) }
      : guias[n]));
    exigir(datos.guias[mio >= 0 ? mio : 0].nombre, 'Escriba el nombre del guía.');
    const ids = new Set(miembros.map((x) => x.id));
    // Quien no puede quitar personas no las saca de la lista al entregar la boleta
    if (!todo && Array.isArray(d.integrantes) && anio * 3 + cuatri >= periodoActual()) {
      const lista = d.integrantes.filter((i) => texto(i.nombre) || !ids.has(i.id));
      const vienen = new Set(lista.map((i) => i.id));
      const antes = previo ? JSON.parse(previo.datos).integrantes || [] : [];
      d.integrantes = [...lista, ...miembros.filter((x) => !vienen.has(x.id))
        .map((x) => ({ ...antes.find((i) => i.id === x.id), id: x.id, nombre: x.nombre, telefono: x.telefono }))];
    }
    exigir(Array.isArray(d.integrantes) && d.integrantes.length <= 60, 'La lista de integrantes no es válida.');
    const cambios = [];
    datos.integrantes = d.integrantes.filter((i) => texto(i.nombre)).map((i) => {
      const fila = { id: ids.has(i.id) ? i.id : uid(), nombre: texto(i.nombre), telefono: texto(i.telefono, 30),
        visita: esFecha(i.visita) ? i.visita : '', leccion: texto(i.leccion, 40), renovarte: esFecha(i.renovarte) ? i.renovarte : '', sirve: texto(i.sirve) };
      cambios.push(ids.has(i.id)
        ? db.prepare('UPDATE integrantes SET nombre = ?, telefono = ? WHERE id = ?').bind(fila.nombre, fila.telefono, fila.id)
        : db.prepare('INSERT INTO integrantes (id,casa_id,nombre,telefono) VALUES (?,?,?,?)').bind(fila.id, casa.id, fila.nombre, fila.telefono));
      return fila;
    });
    // La boleta del cuatrimestre actual o siguiente actualiza la casa y su lista de integrantes
    const ahora = Number(hoy.slice(0, 4)) * 3 + Math.floor((Number(hoy.slice(5, 7)) - 1) / 4);
    if (anio * 3 + cuatri >= ahora) {
      const quedan = new Set(datos.integrantes.map((i) => i.id));
      if (quedan.size) {
        miembros.filter((x) => !quedan.has(x.id)).forEach((x) => cambios.push(db.prepare('UPDATE integrantes SET activo = 0 WHERE id = ?').bind(x.id)));
      }
      cambios.push(db.prepare('UPDATE casas SET dia = ?, hora = ?, direccion = ? WHERE id = ?')
        .bind(datos.dia || casa.dia, datos.hora || casa.hora, datos.direccion || casa.direccion, casa.id));
    } else {
      cambios.length = 0;
    }
    await db.batch([
      db.prepare(`INSERT INTO registros (id,casa_id,anio,cuatri,datos,enviado_por,fecha_entrega) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(casa_id,anio,cuatri) DO UPDATE SET datos = excluded.datos, enviado_por = excluded.enviado_por,
        fecha_entrega = excluded.fecha_entrega, fecha_recibido = NULL, recibido_por = NULL`)
        .bind(previo?.id || uid(), casa.id, anio, cuatri, JSON.stringify(datos), u.id, hoy),
      ...cambios
    ]);
    if (previo && anio * 3 + cuatri === periodoActual()) {
      await altaAMitad(db, env, u, casa, datos.integrantes.filter((i) => !ids.has(i.id)), avisar);
    }
    const periodo = `${['enero a abril', 'mayo a agosto', 'septiembre a diciembre'][cuatri]} ${anio}`;
    avisar({ aEquipo: true, autor: u.id, usuarios: [casa.encargado_id], direcciones: [env.CORREO_AVISOS || BUZON], vista: 'registro', asunto: `Registro de casa: ${casa.nombre}`,
      lineas: [`${u.nombre} ${previo ? 'actualizó' : 'entregó'} el registro de ${casa.nombre} (${periodo}).`,
        `Integrantes: ${datos.integrantes.length}.`] });
    const sinDatos = faltanDatos(casa, datos).filter((x) => x !== u.id);
    if (sinDatos.length) {
      avisar({ usuarios: sinDatos, vista: 'registro', asunto: `Complete sus datos en el registro: ${casa.nombre}`,
        lineas: [`${u.nombre} guardó el registro de ${casa.nombre} (${periodo}), pero faltan sus datos.`, 'Complételos en la sección Registro y guarde.'] });
    }
    return json({ ok: true });
  }

  // ---------- Supervisión de campo ----------
  // La secretaría escribe, el pastor aprueba o corrige, y recién entonces la ven los guías
  if (recurso === 'supervisiones') {
    const pastores = (await db.prepare("SELECT id FROM usuarios WHERE rol = 'pastor' AND activo = 1").all()).results.map((x) => x.id);
    // El pastor es la máxima autoridad: no tiene restricciones ni necesita aprobación.
    // Los demás no escriben ni aprueban la supervisión de una casa donde son guías.
    const esGuia = (id, casa) => !pastores.includes(id) && (id === casa.guia_id || id === casa.guia2_id);
    // Aprueba un pastor; sin ningún pastor activo, el administrador
    const aprueba = (casa) => u.rol === 'pastor' || (u.rol === 'admin' && !pastores.length && !esGuia(u.id, casa));
    const avisarGuias = (casa, fecha) => avisar({ usuarios: [casa.guia_id, casa.guia2_id].filter((x) => x !== u.id), vista: 'supervision',
      asunto: `Reporte de supervisión: ${casa.nombre}`,
      // El correo no lleva las anotaciones: se leen dentro de la plataforma
      lineas: [`Ya está disponible la supervisión del ${fecha} en ${casa.nombre}.`, 'Vea las anotaciones en la sección Supervisión y presione Enterado.'] });

    if (m === 'GET') {
      // Pastor, secretaría y administrador ven todas; cada guía, solo las aprobadas de sus casas.
      // De la casa donde uno es guía, aunque vea todo, no ve las pendientes.
      const filtro = u.rol === 'pastor' ? '' : todo ? "WHERE s.aprobada IS NOT NULL OR (COALESCE(c.guia_id, '') <> ?1 AND COALESCE(c.guia2_id, '') <> ?1)"
        : 'WHERE s.aprobada IS NOT NULL AND (c.guia_id = ?1 OR c.guia2_id = ?1)';
      const q = db.prepare(`SELECT s.*, c.nombre AS casa, c.guia_id, c.guia2_id, x.nombre AS autor, p.nombre AS aprobador FROM supervisiones s JOIN casas c ON c.id = s.casa_id
        LEFT JOIN usuarios x ON x.id = s.usuario_id LEFT JOIN usuarios p ON p.id = s.aprobada_por ${filtro} ORDER BY s.fecha DESC, s.creado DESC LIMIT 500`);
      const filas = (await (filtro ? q.bind(u.id) : q).all()).results;
      const leidas = (await db.prepare('SELECT e.supervision_id, e.usuario_id, e.fecha, x.nombre FROM enterados e JOIN usuarios x ON x.id = e.usuario_id').all()).results;
      const nombres = new Map((await db.prepare('SELECT id, nombre FROM usuarios').all()).results.map((x) => [x.id, x.nombre]));
      return json(filas.map((f) => {
        const enterados = leidas.filter((e) => e.supervision_id === f.id);
        const guias = f.aprobada ? [f.guia_id, f.guia2_id].filter(Boolean) : [];
        return { ...f, enterados: enterados.map((e) => ({ nombre: e.nombre, fecha: e.fecha })),
          sinLeer: guias.filter((g) => !enterados.some((e) => e.usuario_id === g)).map((g) => nombres.get(g)),
          porConfirmar: guias.includes(u.id) && !enterados.some((e) => e.usuario_id === u.id),
          porAprobar: aprueba(f) && !f.aprobada,
          editable: !esGuia(u.id, f) && (aprueba(f) || (todo && (f.usuario_id === u.id || u.rol === 'admin'))) };
      }));
    }
    // El guía confirma que leyó el reporte
    if (sub === 'enterado') {
      const x = await db.prepare('SELECT s.id FROM supervisiones s JOIN casas c ON c.id = s.casa_id WHERE s.id = ?1 AND s.aprobada IS NOT NULL AND (c.guia_id = ?2 OR c.guia2_id = ?2)').bind(id, u.id).first();
      exigir(x, 'Solo los guías de esa casa pueden confirmar.', 403);
      await db.prepare('INSERT OR IGNORE INTO enterados (supervision_id, usuario_id, fecha) VALUES (?,?,?)').bind(id, u.id, Date.now()).run();
      return json({ ok: true });
    }
    exigir(todo, 'Solo el Pastor o la Secretaría hacen supervisiones.', 403);
    const previa = id ? await db.prepare('SELECT * FROM supervisiones WHERE id = ?').bind(id).first() : null;
    exigir(!id || previa, 'Esa supervisión no existe.', 404);
    const casa = await db.prepare('SELECT id, nombre, guia_id, guia2_id FROM casas WHERE id = ?').bind(previa?.casa_id || String(b.casa_id ?? '')).first();
    exigir(casa, 'Elija la casa supervisada.');
    exigir(!esGuia(u.id, casa), 'No puede supervisar una casa donde usted es guía.', 403);

    if (sub === 'aprobar') {
      exigir(aprueba(casa), 'Solo el Pastor puede aprobar.', 403);
      if (!previa.aprobada) {
        await db.prepare('UPDATE supervisiones SET aprobada = ?, aprobada_por = ? WHERE id = ?').bind(Date.now(), u.id, id).run();
        avisarGuias(casa, previa.fecha);
        if (previa.usuario_id !== u.id) {
          avisar({ usuarios: [previa.usuario_id], vista: 'supervision', asunto: `Supervisión aprobada: ${casa.nombre}`,
            lineas: [`${u.nombre} aprobó la supervisión del ${previa.fecha}. Ya la pueden ver los guías.`] });
        }
      }
      return json({ ok: true });
    }

    exigir(!id || aprueba(casa) || previa.usuario_id === u.id || u.rol === 'admin', 'Solo quien la escribió o el Pastor pueden modificarla.', 403);
    exigir(esFecha(b.fecha) && b.fecha <= hoyCR(), 'Elija la fecha de la visita; no puede ser futura.');
    const notas = ['positivas', 'negativas', 'mejoras'].map((k) => texto(b[k], 2000));
    exigir(notas.some(Boolean), 'Escriba al menos una anotación.');
    // Lo que guarda el pastor queda aprobado; si lo cambia otra persona vuelve a quedar pendiente
    const queda = aprueba(casa);
    const aprobada = queda ? Date.now() : null, por = queda ? u.id : null;
    if (id) {
      await db.batch([
        db.prepare('UPDATE supervisiones SET fecha=?, positivas=?, negativas=?, mejoras=?, aprobada=?, aprobada_por=?, creado=? WHERE id=?').bind(b.fecha, ...notas, aprobada, por, Date.now(), id),
        db.prepare('DELETE FROM enterados WHERE supervision_id = ?').bind(id)
      ]);
    } else {
      await db.prepare('INSERT INTO supervisiones (id,casa_id,fecha,usuario_id,positivas,negativas,mejoras,creado,aprobada,aprobada_por) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(uid(), casa.id, b.fecha, u.id, ...notas, Date.now(), aprobada, por).run();
    }
    if (queda) {
      avisarGuias(casa, b.fecha);
    } else {
      const destinos = pastores.length ? pastores
        : (await db.prepare("SELECT id FROM usuarios WHERE rol = 'admin' AND activo = 1").all()).results.map((x) => x.id);
      avisar({ usuarios: destinos.filter((x) => x !== u.id && !esGuia(x, casa)), vista: 'supervision', asunto: `Supervisión por aprobar: ${casa.nombre}`,
        lineas: [`${u.nombre} ${id ? 'modificó' : 'registró'} la supervisión del ${b.fecha} en ${casa.nombre}.`, 'Revísela en la sección Supervisión para que la vean los guías.'] });
    }
    return json({ ok: true });
  }

  // ---------- Cronograma ----------
  if (recurso === 'actividades') {
    const visibles = new Set((await casasDe(db, u)).map((c) => c.id));
    const puede = (casaId) => (casaId ? visibles.has(casaId) : todo);
    if (m === 'GET') {
      const desde = url.searchParams.get('desde'), hasta = url.searchParams.get('hasta');
      exigir(esFecha(desde) && esFecha(hasta), 'Periodo no válido.');
      const filas = (await db.prepare(`SELECT a.*, c.nombre AS casa, EXISTS (SELECT 1 FROM actividades_ocultas o WHERE o.actividad_id = a.id) AS oculta
        FROM actividades a LEFT JOIN casas c ON c.id = a.casa_id
        WHERE a.fecha BETWEEN ? AND ? ORDER BY a.fecha, a.hora`).bind(desde, hasta).all()).results;
      return json(filas.filter((a) => !a.casa_id || visibles.has(a.casa_id))
        .map((a) => ({ ...a, editable: puede(a.casa_id) })));
    }
    if (m === 'DELETE') {
      const a = await db.prepare('SELECT casa_id FROM actividades WHERE id = ?').bind(id).first();
      exigir(a && puede(a.casa_id), 'No tiene permiso.', 403);
      await db.batch([db.prepare('DELETE FROM actividades WHERE id = ?').bind(id), db.prepare('DELETE FROM actividades_ocultas WHERE actividad_id = ?').bind(id)]);
      return json({ ok: true });
    }
    const casaId = b.casa_id || null, titulo = texto(b.titulo);
    exigir(puede(casaId), 'No tiene permiso para esa actividad.', 403);
    const fechas = Array.isArray(b.fechas) ? (id ? b.fechas.slice(0, 1) : b.fechas) : [];
    exigir(titulo && fechas.length && fechas.length <= 20 && fechas.every(esFecha), 'Complete el título y la fecha.');
    const tipo = texto(b.tipo, 20), hora = texto(b.hora, 10), lugar = texto(b.lugar);
    const ids = id ? [id] : fechas.map(() => uid());
    if (id) {
      const previa = await db.prepare('SELECT casa_id FROM actividades WHERE id = ?').bind(id).first();
      exigir(previa && puede(previa.casa_id), 'No tiene permiso para esa actividad.', 403);
      await db.prepare('UPDATE actividades SET casa_id=?, tipo=?, titulo=?, fecha=?, hora=?, lugar=? WHERE id=?')
        .bind(casaId, tipo, titulo, fechas[0], hora, lugar, id).run();
    } else {
      await db.batch(fechas.map((f, n) => db.prepare('INSERT INTO actividades VALUES (?,?,?,?,?,?,?)')
        .bind(ids[n], casaId, tipo, titulo, f, hora, lugar)));
    }
    await db.batch(ids.map((x) => db.prepare(b.publica === '0' ? 'INSERT OR IGNORE INTO actividades_ocultas VALUES (?)' : 'DELETE FROM actividades_ocultas WHERE actividad_id = ?').bind(x)));
    // Las generales avisan a todos los usuarios; las de una casa, a sus guías
    const c = casaId && await db.prepare('SELECT nombre, guia_id, guia2_id FROM casas WHERE id = ?').bind(casaId).first();
    const destinos = c ? [c.guia_id, c.guia2_id]
      : (await db.prepare('SELECT id FROM usuarios WHERE activo = 1').all()).results.map((x) => x.id);
    const cuando = [fechas[0], hora, lugar].filter(Boolean).join(', ');
    avisar({ usuarios: destinos.filter((x) => x !== u.id), vista: 'cronograma',
      asunto: `${id ? 'Actividad actualizada' : 'Nueva actividad'}: ${titulo}`,
      lineas: [`${id ? 'Se actualizó en' : 'Se agregó a'} el cronograma de ${c ? c.nombre : 'toda la Red de Vida'}: ${titulo}, ${cuando}.`] });
    return json({ ok: true });
  }

  throw new Fallo(404, 'No encontrado.');
}
