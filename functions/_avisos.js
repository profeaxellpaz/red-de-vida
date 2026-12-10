// Avisos de Red de Vida. Hoy salen por correo (Gmail); WhatsApp se agregaría en enviar().
export const BUZON = 'reddevidaicc@gmail.com';
const ENLACE = 'https://www.casasdecomunion.org/red-de-vida/';
const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const hayCorreo = (env) => !!(env.CORREO_CLAVE || env.CORREO_SIMULADO);

function plantilla(nombre, lineas, enlace = ENLACE, boton = 'Abrir Red de Vida') {
  return `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#1b1d29">
    <h2 style="color:#e0334d">Red de Vida</h2><p>Hola ${esc(nombre)}:</p>${lineas.map((l) => `<p>${esc(l)}</p>`).join('')}
    <p><a href="${enlace}" style="background:#e0334d;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none">${boton}</a></p>
    <p style="color:#777;font-size:12px">Iglesia Casa de Comunión · Aviso automático, no responda este correo.</p></div>`;
}

// Inserta muchas filas con una sola consulta: el plan gratuito limita las consultas por operación
async function insertar(db, tabla, columnas, filas) {
  for (let i = 0; i < filas.length; i += 200) {
    await db.prepare(`INSERT INTO ${tabla} (${columnas.join(',')}) SELECT ${columnas.map((c) => `json_extract(value, '$.${c}')`).join(',')} FROM json_each(?)`)
      .bind(JSON.stringify(filas.slice(i, i + 200))).run();
  }
}

async function encolar(env, correos) {
  if (!env.CORREO_CLAVE) {
    correos.forEach((c) => console.log(`CORREO SIMULADO → ${c.para} | ${c.asunto}${c.enlace ? ' | ' + c.enlace : ''}`));
    return;
  }
  // Quedan en cola; el script de Google (correo/Codigo.gs) los recoge y los envía desde Gmail
  await insertar(env.DB, 'cola_correos', ['id', 'para', 'asunto', 'html', 'creado'],
    correos.map((c) => ({ id: crypto.randomUUID(), para: c.para, asunto: c.asunto, html: c.html, creado: Date.now() })));
}

export async function enviarRecuperacion(env, usuario, token) {
  const enlace = `${ENLACE}#recuperar=${token}`;
  await encolar(env, [{ para: usuario.correo, asunto: 'Recupere su contraseña de Red de Vida', enlace,
    html: plantilla(usuario.nombre.split(' ')[0], ['Pidió cambiar su contraseña. El enlace sirve una sola vez y vence en 30 minutos.',
      'Si no fue usted, ignore este correo: su contraseña no cambia.'], enlace, 'Crear contraseña nueva') }]);
}

// mensajes: [{ usuarios: [ids], direcciones: [correos], asunto, lineas: [texto], vista }]. Devuelve false si no hay correo configurado.
export async function enviar(env, mensajes) {
  const activos = new Map((await env.DB.prepare('SELECT id, nombre, correo, rol FROM usuarios WHERE activo = 1').all()).results.map((u) => [u.id, u]));
  const equipo = [...activos.values()].filter((u) => ['admin', 'pastor', 'gestor'].includes(u.rol)).map((u) => u.id);
  const notas = [], correos = [];
  for (const m of mensajes) {
    // Notificaciones de la plataforma. Los avisos con copia al equipo también los ven admin, pastores y secretaría.
    const ids = new Set([...(m.usuarios || []).filter(Boolean), ...(m.direcciones?.length ? equipo : [])]);
    for (const id of ids) notas.push({ id: crypto.randomUUID(), usuario_id: id, asunto: m.asunto, texto: m.lineas.join('\n'), vista: m.vista || 'inicio', creado: Date.now() });
    const destinos = new Map((m.direcciones || []).map((d) => [d.toLowerCase(), 'equipo']));
    for (const id of (m.usuarios || []).filter(Boolean)) {
      const u = activos.get(id);
      if (u) destinos.set(u.correo, u.nombre.split(' ')[0]);
    }
    for (const [para, nombre] of destinos) correos.push({ para, asunto: m.asunto, html: plantilla(nombre, m.lineas) });
  }
  await insertar(env.DB, 'notificaciones', ['id', 'usuario_id', 'asunto', 'texto', 'vista', 'creado'], notas);
  if (!hayCorreo(env)) return false;
  await encolar(env, correos);
  return true;
}

// Se puede llamar muchas veces: la tabla "envios" impide repetir un recordatorio.
export async function recordatorios(env) {
  const db = env.DB;
  const ahora = new Date(Date.now() - 6 * 36e5); // hora de Costa Rica (UTC-6)
  const dia = (n) => new Date(ahora.getTime() + n * 864e5).toISOString().slice(0, 10);
  const pendientes = [];

  // Reporte semanal: al día siguiente de la reunión, si no se ha enviado
  const ayer = DIAS[new Date(ahora.getTime() - 864e5).getUTCDay()];
  const casas = (await db.prepare(`SELECT * FROM casas c WHERE activa = 1 AND dia = ?1 AND NOT EXISTS
    (SELECT 1 FROM reportes r WHERE r.casa_id = c.id AND r.fecha >= ?2)`).bind(ayer, dia(-6)).all()).results;
  for (const c of casas) {
    pendientes.push({ vista: 'reportes', clave: `reporte:${c.id}:${dia(-1)}`, usuarios: [c.guia_id, c.guia2_id],
      asunto: `Falta el reporte de ${c.nombre}`,
      lineas: [`Todavía no se ha enviado el reporte de ${c.nombre} de esta semana.`] });
  }

  // Seguimiento de personas nuevas: tres días antes y al vencer
  const personas = (await db.prepare(`SELECT * FROM personas WHERE estado = 'seguimiento' AND guia_id IS NOT NULL
    AND fecha_limite <= ?`).bind(dia(3)).all()).results;
  for (const p of personas) {
    const vencido = p.fecha_limite < dia(0);
    pendientes.push({ vista: 'personas', clave: `seguimiento:${p.id}:${p.fecha_limite}:${vencido ? 'vencido' : 'pronto'}`, usuarios: [p.guia_id, p.guia2_id],
      asunto: vencido ? `Seguimiento vencido: ${p.nombre}` : `Seguimiento por vencer: ${p.nombre}`,
      lineas: [`El reporte de seguimiento de ${p.nombre} ${vencido ? 'venció' : 'vence'} el ${p.fecha_limite}.`] });
  }

  // Primera visita o llamada: máximo 48 horas desde que se registró
  const sinContacto = (await db.prepare(`SELECT * FROM personas WHERE estado = 'seguimiento' AND contacto IS NULL AND creado <= ?`)
    .bind(Date.now() - 24 * 36e5).all()).results;
  for (const p of sinContacto) {
    const vencida = Date.now() - p.creado >= 48 * 36e5;
    pendientes.push({ vista: 'personas', clave: `primera:${p.id}:${vencida ? 'vencida' : 'pronto'}`, usuarios: [p.guia_id, p.guia2_id],
      // Si se vence, también se entera el equipo
      direcciones: vencida ? [env.CORREO_AVISOS || BUZON] : [],
      asunto: vencida ? `Primera visita vencida: ${p.nombre}` : `Primera visita pendiente: ${p.nombre}`,
      lineas: [vencida ? `Pasaron 48 horas sin primera visita o llamada a ${p.nombre}.` : `Quedan menos de 24 horas para visitar o llamar a ${p.nombre}.`] });
  }

  // Registro cuatrimestral: debe estar entregado antes de iniciar el cuatrimestre
  const actual = ahora.getUTCFullYear() * 3 + Math.floor(ahora.getUTCMonth() / 4);
  const inicioSiguiente = Date.UTC(Math.floor((actual + 1) / 3), ((actual + 1) % 3) * 4, 1);
  const periodos = [[actual, 'vencido', 'Todavía falta el registro de este cuatrimestre']];
  const faltan = Math.ceil((inicioSiguiente - ahora.getTime()) / 864e5);
  if (faltan <= 14) periodos.push([actual + 1, faltan <= 3 ? 'urgente' : 'pronto', 'Entregue el registro antes de que inicie el cuatrimestre']);
  for (const [p, nivel, asunto] of periodos) {
    const sin = (await db.prepare(`SELECT * FROM casas c WHERE activa = 1 AND NOT EXISTS
      (SELECT 1 FROM registros r WHERE r.casa_id = c.id AND r.anio = ?1 AND r.cuatri = ?2)`).bind(Math.floor(p / 3), p % 3).all()).results;
    for (const c of sin) {
      pendientes.push({ vista: 'registro', clave: `registro:${c.id}:${p}:${nivel}`, usuarios: [c.guia_id, c.guia2_id], asunto: `${asunto}: ${c.nombre}`,
        lineas: [`Llene el Registro de Casa de Comunión de ${c.nombre} en la sección Registro.`] });
    }
  }

  const claves = JSON.stringify(pendientes.map((m) => m.clave));
  const hechos = new Set((await db.prepare('SELECT clave FROM envios WHERE clave IN (SELECT value FROM json_each(?))').bind(claves).all()).results.map((x) => x.clave));
  const nuevos = pendientes.filter((m) => !hechos.has(m.clave));
  if (nuevos.length) {
    await enviar(env, nuevos);
    await db.prepare('INSERT OR IGNORE INTO envios (clave, fecha) SELECT value, ? FROM json_each(?)')
      .bind(dia(0), JSON.stringify(nuevos.map((m) => m.clave))).run();
  }
  return nuevos.length;
}
