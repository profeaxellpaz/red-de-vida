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

// Guías asignados a la casa que todavía no completan sus datos en el registro (el nombre se llena solo; falta el teléfono)
export const faltanDatos = (casa, datos) => [casa.guia_id, casa.guia2_id].map((id, n) => (id && !datos.guias?.[n]?.telefono ? id : null)).filter(Boolean);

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
    // aEquipo: además por correo a cada pastor y secretario (menos a quien hizo la acción)
    if (m.aEquipo) {
      const jefes = [...activos.values()].filter((u) => ['pastor', 'gestor'].includes(u.rol)).map((u) => u.id);
      m.usuarios = [...new Set([...(m.usuarios || []), ...jefes])].filter((id) => id !== m.autor);
    }
    const ids = new Set([...(m.usuarios || []).filter(Boolean), ...(m.direcciones?.length && !m.soloDirectos ? equipo : [])]);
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

// Revisa los recordatorios una sola vez por hora, entre las 8 y las 20 h de Costa Rica. La llaman la
// consulta de correos (cada 5 minutos) y la tarea de GitHub: la primera que llegue en la hora hace el trabajo.
export async function revisar(env) {
  const ahora = new Date(Date.now() - 6 * 36e5).toISOString();
  const hora = Number(ahora.slice(11, 13));
  if (hora < 8 || hora > 20) return 0;
  const clave = `revision:${ahora.slice(0, 13)}`;
  const nueva = await env.DB.prepare('INSERT OR IGNORE INTO envios (clave, fecha) VALUES (?, ?)').bind(clave, ahora.slice(0, 10)).run();
  if (!nueva.meta.changes) return 0;
  try {
    return await recordatorios(env);
  } catch (e) {
    // Si falla, se libera la hora para volver a intentarlo
    await env.DB.prepare('DELETE FROM envios WHERE clave = ?').bind(clave).run();
    throw e;
  }
}

// Se puede llamar muchas veces: la tabla "envios" impide repetir un recordatorio.
// Lo que no se cumple sube de nivel: al encargado a los 2 días y al pastor a los 5.
export async function recordatorios(env) {
  const db = env.DB;
  const ahora = new Date(Date.now() - 6 * 36e5); // hora de Costa Rica (UTC-6)
  const dia = (n) => new Date(ahora.getTime() + n * 864e5).toISOString().slice(0, 10);
  const diasDesde = (fecha) => Math.round((Date.parse(dia(0)) - Date.parse(fecha)) / 864e5);
  const todas = async (sql, ...v) => (await db.prepare(sql).bind(...v).all()).results;
  const pendientes = [];

  const casas = await todas('SELECT * FROM casas WHERE activa = 1');
  // Una casa recién creada no arrastra atrasos de antes de existir
  const creada = (c) => (c.creado ? new Date(c.creado - 6 * 36e5).toISOString().slice(0, 10) : '');
  const guiasDe = (x) => [x.guia_id, x.guia2_id].filter(Boolean);
  const encargadosDe = (p) => [...new Set(casas.filter((c) => guiasDe(c).some((g) => guiasDe(p).includes(g))).map((c) => c.encargado_id).filter(Boolean))];

  let pastores = (await todas("SELECT id FROM usuarios WHERE activo = 1 AND rol = 'pastor'")).map((u) => u.id);
  if (!pastores.length) pastores = (await todas("SELECT id FROM usuarios WHERE activo = 1 AND rol = 'admin'")).map((u) => u.id);

  const escalas = [];
  const escalar = (base, dias, guias, encargados, linea) => {
    if (dias >= 2) escalas.push({ clave: `escala:${base}:2`, nivel: 2, para: [...guias, ...encargados], linea });
    if (dias >= 5) escalas.push({ clave: `escala:${base}:5`, nivel: 5, para: pastores, linea });
  };

  // Reporte semanal: desde el día siguiente de la reunión
  const hoySemana = ahora.getUTCDay();
  for (const c of casas) {
    const n = DIAS.indexOf(c.dia);
    const dias = (hoySemana - n + 7) % 7;
    if (n < 0 || !dias) continue;
    const reunion = dia(-dias);
    if (creada(c) > reunion) continue;
    if (await db.prepare('SELECT 1 FROM reportes WHERE casa_id = ? AND fecha > ?').bind(c.id, dia(-dias - 6)).first()) continue;
    pendientes.push({ vista: 'reportes', clave: `reporte:${c.id}:${reunion}`, usuarios: guiasDe(c),
      asunto: `Falta el reporte de ${c.nombre}`,
      lineas: [`Todavía no se ha enviado el reporte de ${c.nombre} de esta semana.`] });
    escalar(`reporte:${c.id}:${reunion}`, dias, guiasDe(c), [c.encargado_id].filter(Boolean), `${c.nombre}: falta el reporte de la reunión del ${reunion}.`);
  }

  // Seguimiento de personas nuevas: tres días antes y al vencer
  const personas = await todas("SELECT * FROM personas WHERE estado = 'seguimiento' AND guia_id IS NOT NULL AND fecha_limite <= ?", dia(3));
  for (const p of personas) {
    const vencido = p.fecha_limite < dia(0);
    pendientes.push({ vista: 'personas', clave: `seguimiento:${p.id}:${p.fecha_limite}:${vencido ? 'vencido' : 'pronto'}`, usuarios: guiasDe(p),
      asunto: vencido ? `Seguimiento vencido: ${p.nombre}` : `Seguimiento por vencer: ${p.nombre}`,
      lineas: [`El reporte de seguimiento de ${p.nombre} ${vencido ? 'venció' : 'vence'} el ${p.fecha_limite}.`] });
    // Si nunca se le contactó, ya escala por la primera visita
    if (p.contacto || !p.creado) escalar(`seguimiento:${p.id}:${p.fecha_limite}`, diasDesde(p.fecha_limite), guiasDe(p), encargadosDe(p), `${p.nombre}: el seguimiento venció el ${p.fecha_limite}.`);
  }

  // Primera visita o llamada: máximo 48 horas desde que se registró
  const sinContacto = await todas("SELECT * FROM personas WHERE estado = 'seguimiento' AND contacto IS NULL AND creado <= ?", Date.now() - 24 * 36e5);
  for (const p of sinContacto) {
    const dias = Math.floor((Date.now() - p.creado) / 864e5);
    const vencida = dias >= 2;
    pendientes.push({ vista: 'personas', clave: `primera:${p.id}:${vencida ? 'vencida' : 'pronto'}`, usuarios: guiasDe(p),
      // Si se vence, también se entera el equipo
      direcciones: vencida ? [env.CORREO_AVISOS || BUZON] : [],
      asunto: vencida ? `Primera visita vencida: ${p.nombre}` : `Primera visita pendiente: ${p.nombre}`,
      lineas: [vencida ? `Pasaron 48 horas sin primera visita o llamada a ${p.nombre}.` : `Quedan menos de 24 horas para visitar o llamar a ${p.nombre}.`] });
    // A las 48 horas los guías ya recibieron el aviso de vencida: aquí solo se suman encargado y pastor
    escalar(`primera:${p.id}`, dias, [], encargadosDe(p), `${p.nombre}: sigue sin primera visita o llamada.`);
  }

  // Registro cuatrimestral: debe estar entregado antes de iniciar el cuatrimestre
  const actual = ahora.getUTCFullYear() * 3 + Math.floor(ahora.getUTCMonth() / 4);
  const inicio = (p) => Date.UTC(Math.floor(p / 3), (p % 3) * 4, 1);
  const periodos = [[actual, 'vencido', 'Todavía falta el registro de este cuatrimestre']];
  const faltan = Math.ceil((inicio(actual + 1) - ahora.getTime()) / 864e5);
  if (faltan <= 14) periodos.push([actual + 1, faltan <= 3 ? 'urgente' : 'pronto', 'Entregue el registro antes de que inicie el cuatrimestre']);
  for (const [p, nivel, asunto] of periodos) {
    const entregados = new Map((await todas('SELECT casa_id, datos, fecha_entrega FROM registros WHERE anio = ? AND cuatri = ?', Math.floor(p / 3), p % 3)).map((r) => [r.casa_id, r]));
    // Entregado pero con un guía sin sus datos: se le recuerda desde el día siguiente
    for (const c of casas.filter((x) => entregados.has(x.id))) {
      const r = entregados.get(c.id);
      const faltan = faltanDatos(c, JSON.parse(r.datos));
      const dias = diasDesde(r.fecha_entrega);
      if (!faltan.length || dias < 1) continue;
      pendientes.push({ vista: 'registro', clave: `incompleto:${c.id}:${p}`, usuarios: faltan, asunto: `Complete sus datos en el registro: ${c.nombre}`,
        lineas: [`El registro de ${c.nombre} ya se entregó, pero faltan sus datos. Complételos en la sección Registro.`] });
      escalar(`incompleto:${c.id}:${p}`, dias, faltan, [c.encargado_id].filter(Boolean), `${c.nombre}: el registro está incompleto, faltan datos de un guía.`);
    }
    for (const c of casas.filter((x) => !entregados.has(x.id))) {
      pendientes.push({ vista: 'registro', clave: `registro:${c.id}:${p}:${nivel}`, usuarios: guiasDe(c), asunto: `${asunto}: ${c.nombre}`,
        lineas: [`Llene el Registro de Casa de Comunión de ${c.nombre} en la sección Registro.`] });
      if (nivel !== 'vencido') continue;
      const desde = [new Date(inicio(p)).toISOString().slice(0, 10), creada(c)].sort()[1];
      escalar(`registro:${c.id}:${p}`, diasDesde(desde), guiasDe(c), [c.encargado_id].filter(Boolean), `${c.nombre}: falta el registro del cuatrimestre.`);
    }
  }

  // Supervisiones aprobadas hace 2 días que un guía no ha confirmado con "Enterado"
  const sinEnterar = await todas(`SELECT s.id, s.fecha, s.aprobada, c.nombre AS casa, x.id AS guia FROM supervisiones s
    JOIN casas c ON c.id = s.casa_id JOIN usuarios x ON x.id IN (c.guia_id, c.guia2_id) AND x.activo = 1
    WHERE c.activa = 1 AND s.aprobada <= ? AND NOT EXISTS (SELECT 1 FROM enterados e WHERE e.supervision_id = s.id AND e.usuario_id = x.id)`, Date.now() - 2 * 864e5);
  for (const s of sinEnterar) {
    escalas.push({ clave: `enterado:${s.id}:${s.aprobada}:${s.guia}`, nivel: 2, para: [s.guia], linea: `${s.casa}: lea la supervisión del ${s.fecha} en la sección Supervisión y presione Enterado.` });
  }

  // Supervisiones sin aprobar: a los 2 días se le recuerda al pastor
  const admins = (await todas("SELECT id FROM usuarios WHERE activo = 1 AND rol = 'admin'")).map((u) => u.id);
  const sinAprobar = await todas('SELECT s.id, s.fecha, s.creado, c.nombre AS casa, c.guia_id, c.guia2_id FROM supervisiones s JOIN casas c ON c.id = s.casa_id WHERE s.aprobada IS NULL AND s.creado <= ?', Date.now() - 2 * 864e5);
  for (const s of sinAprobar) {
    const libre = (id) => id !== s.guia_id && id !== s.guia2_id;
    // Sin pastor activo la lista trae a los administradores, y ahí no cuenta quien es guía de la casa
    const quienes = pastores.filter((id) => !admins.includes(id) || libre(id));
    escalas.push({ clave: `aprobar:${s.id}:${s.creado}`, nivel: 2, para: quienes, linea: `${s.casa}: la supervisión del ${s.fecha} espera su aprobación en la sección Supervisión.` });
  }

  const claves = JSON.stringify([...pendientes, ...escalas].map((m) => m.clave));
  const hechos = new Set((await todas('SELECT clave FROM envios WHERE clave IN (SELECT value FROM json_each(?))', claves)).map((x) => x.clave));
  const nuevos = pendientes.filter((m) => !hechos.has(m.clave));
  const subidas = escalas.filter((m) => !hechos.has(m.clave));

  // Un solo aviso por persona y nivel, con la lista de todo lo atrasado
  const grupos = new Map();
  for (const e of subidas) {
    for (const id of new Set(e.para)) {
      const llave = `${id}|${e.nivel}`;
      if (!grupos.has(llave)) grupos.set(llave, { usuarios: [id], vista: 'inicio', asunto: `Pendientes sin cumplir desde hace ${e.nivel} días`, lineas: [] });
      grupos.get(llave).lineas.push(e.linea);
    }
  }

  if (nuevos.length || grupos.size) await enviar(env, [...nuevos, ...grupos.values()]);
  const marcar = [...nuevos, ...subidas].map((m) => m.clave);
  if (marcar.length) {
    await db.prepare('INSERT OR IGNORE INTO envios (clave, fecha) SELECT value, ? FROM json_each(?)').bind(dia(0), JSON.stringify(marcar)).run();
  }
  return nuevos.length + grupos.size;
}
