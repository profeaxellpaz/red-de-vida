// Red de Vida — interfaz. Los permisos se validan en el servidor; aquí solo se muestra lo que corresponde.
(() => {
  'use strict';
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const iso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const desdeIso = (s) => new Date(s + 'T00:00:00');
  const mas = (s, dias) => { const d = desdeIso(s); d.setDate(d.getDate() + dias); return iso(d); };
  const fecha = (s) => desdeIso(s).toLocaleDateString('es-CR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const colones = (n) => '₡' + Number(n || 0).toLocaleString('es-CR');
  const ROLES = { admin: 'Administrador', pastor: 'Pastor', encargado: 'Encargado', gestor: 'Gestor / Secretario', guia: 'Guía / Líder' };
  const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  const TIPOS = { casa: 'Casa de Comunión', celebracion: 'Celebración General', formacion: 'Escuela de Formación', guias: 'Reunión de Guías y Encargados', colaboradores: 'Reunión de Colaboradores', pesca: 'Tirar las Redes', cumple: 'Cumpleaños', salida: 'Salida en grupo', otro: 'Otra' };
  let yo = null;
  const PIE = '<footer class="version">Red de Vida · Versión 2.14 · Iglesia Casa de Comunión</footer>';
  // Preferencias de este dispositivo: tema y menú lateral
  // Las preferencias de pantalla solo se guardan si la persona aceptó las cookies (ver /legal.js)
  const OPCIONALES = ['tema', 'menu', 'calendario'];
  const preferencia = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : OPCIONALES.includes(k) && localStorage.getItem('cookies') !== 'aceptadas' ? null : localStorage.setItem(k, v); } catch { return null; } };
  function aplicarTema(tema) {
    document.documentElement.dataset.tema = tema;
    $('meta[name=theme-color]').content = tema === 'claro' ? '#f4f5fa' : '#07080f';
    const b = $('#tema'); if (b) b.textContent = tema === 'claro' ? '🌙 Oscuro' : '☀️ Claro';
  }
  const menuVisible = (si) => { document.body.classList.toggle('sin-menu', !si); preferencia('menu', si ? 'si' : 'no'); };
  aplicarTema(preferencia('tema') === 'claro' ? 'claro' : 'oscuro');
  document.body.classList.toggle('sin-menu', preferencia('menu') === 'no');
  // Android ofrece instalar con un botón; en iPhone se hace desde el menú Compartir
  let instalador = null;
  const instalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); instalador = e; });
  const veTodo = () => ['admin', 'pastor', 'gestor'].includes(yo.rol);

  async function api(ruta, metodo = 'GET', datos) {
    const r = await fetch('/api/' + ruta, {
      method: metodo, credentials: 'same-origin',
      headers: metodo === 'GET' ? {} : { 'content-type': 'application/json', 'x-app': '1' },
      body: datos ? JSON.stringify(datos) : undefined
    });
    const j = await r.json().catch(() => ({ error: 'El servidor no respondió.' }));
    if (r.status === 401 && yo && ruta !== 'entrar') { reingresar(); throw new Error('Su sesión venció. Ingrese de nuevo y vuelva a guardar.'); }
    if (!r.ok) throw new Error(j.error || 'Error');
    return j;
  }

  function aviso(m) {
    const a = $('#aviso'); a.textContent = m; a.hidden = false;
    clearTimeout(aviso.t); aviso.t = setTimeout(() => (a.hidden = true), 3200);
  }
  const intentar = (f) => async (...x) => { try { await f(...x); } catch (e) { aviso(e.message); } };

  const cerrar = () => { $('#modal').hidden = true; $('#modal').innerHTML = ''; };
  function ventana(titulo, cuerpo, alGuardar) {
    const m = $('#modal');
    m.innerHTML = `<div role="dialog" aria-modal="true" aria-label="${esc(titulo)}"><h2>${esc(titulo)}</h2><form>${cuerpo}
      <div class="acciones"><button type="button" class="boton" data-cerrar>Cerrar</button>
      ${alGuardar ? '<button class="boton lleno">Guardar</button>' : ''}</div></form></div>`;
    m.hidden = false;
    plegar(m);
    $('[data-cerrar]', m).onclick = cerrar;
    const form = $('form', m);
    form.onsubmit = intentar(async (e) => {
      e.preventDefault();
      if (!alGuardar) return;
      const boton = $('.lleno', form); boton.disabled = true;
      try {
        await alGuardar(Object.fromEntries(new FormData(form)));
        cerrar(); aviso('Guardado'); await pintar();
      } finally { boton.disabled = false; }
    });
    return form;
  }
  const campo = (nombre, etiqueta, valor = '', extra = '') =>
    `<label for="c_${nombre}">${etiqueta}</label><input id="c_${nombre}" name="${nombre}" value="${esc(valor)}" ${extra}>`;
  const lista = (nombre, etiqueta, opciones, actual = '') =>
    `<label for="c_${nombre}">${etiqueta}</label><select id="c_${nombre}" name="${nombre}">${opciones.map(([v, t]) =>
      `<option value="${esc(v)}" ${String(v) === String(actual ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  const area = (nombre, etiqueta, valor = '') =>
    `<label for="c_${nombre}">${etiqueta}</label><textarea id="c_${nombre}" name="${nombre}" rows="3">${esc(valor)}</textarea>`;
  const vacio = (m) => `<div class="vacio">${esc(m)}</div>`;
  // Listas largas: se ven las primeras y "Ver todas" muestra el resto. Lo marcado data-vital nunca se oculta
  const abiertas = new Set();
  function plegar(raiz) {
    for (const caja of $$('[data-corta]', raiz)) {
      const limite = Number(caja.dataset.corta), items = [...caja.children].filter((x) => !x.classList.contains('vacio'));
      const sobran = items.filter((x, i) => i >= limite && !x.hasAttribute('data-vital'));
      // Ocultar uno solo no ahorra espacio
      if (sobran.length < 2) continue;
      sobran.forEach((x) => x.classList.add('plegada'));
      const clave = vistaActual() + ':' + caja.dataset.lista, b = document.createElement('button');
      const rotular = () => { const abierta = caja.classList.contains('abierta');
        b.textContent = abierta ? 'Ver menos' : `Ver todas (${items.length})`; b.setAttribute('aria-expanded', abierta); };
      b.type = 'button'; b.className = 'boton chico ver-todas';
      b.onclick = () => { abiertas[caja.classList.toggle('abierta') ? 'add' : 'delete'](clave); rotular(); };
      caja.classList.toggle('abierta', abiertas.has(clave));
      rotular();
      (caja.closest('table') || caja).after(b);
    }
  }
  // Fila resumida: lo principal a la vista y el resto al tocarla
  const ficha = (atributos, titulo, resumen, detalle) =>
    `<details class="fila ficha" ${atributos}><summary><div>${titulo}</div>${resumen}</summary><div class="detalle">${detalle}</div></details>`;
  const cabeza = (titulo, extra = '') => `<div class="cabeza"><h1>${titulo}</h1><div class="herramientas">${extra}</div></div>`;

  // ---------- Acceso ----------
  const LEGALES = '<p class="legales"><a href="/privacidad" target="_blank" rel="noopener">Privacidad</a> · <a href="/terminos" target="_blank" rel="noopener">Términos</a> · <button type="button" class="enlace-cookies" data-cookies>Cookies</button></p>';
  function formularioAcceso(titulo, nota, cuerpo, boton, enviar) {
    $('#app').innerHTML = `<div class="acceso"><form><img src="/logo-icc.svg" alt="Casa de Comunión">
      <h2>${titulo}</h2><p class="suave">${nota}</p>${cuerpo}<button class="boton lleno">${boton}</button>
      <p class="error" role="alert"></p></form>${LEGALES}</div>`;
    const form = $('#app form');
    form.onsubmit = async (e) => {
      e.preventDefault();
      const b = $('.lleno', form); b.disabled = true; $('.error', form).textContent = '';
      try { await enviar(Object.fromEntries(new FormData(form))); }
      catch (err) { $('.error', form).textContent = err.message; b.disabled = false; }
    };
  }
  const entrarCon = async (ruta, datos) => { yo = (await api(ruta, 'POST', datos)).usuario; marcarActividad(); await arrancar(); };

  // ---------- Cierre por inactividad ----------
  const LIMITE = 10 * 60000;
  let actividad = 0, avisado = 0;
  // La hora se comparte entre pestañas y sobrevive al cerrar la página
  const ultima = () => Math.max(actividad, Number(preferencia('actividad')) || 0);
  function marcarActividad() { actividad = avisado = Date.now(); preferencia('actividad', String(actividad)); }
  const inactiva = () => !!ultima() && Date.now() - ultima() >= LIMITE;
  async function cerrarPorInactividad() {
    yo = null; $('#reacceso')?.remove(); pantallaAcceso();
    $('#app .error').textContent = 'La sesión se cerró por 10 minutos sin actividad.';
    // Sin api(): si el servidor ya la venció, no hay que pedir que ingrese de nuevo
    try { await fetch('/api/salir', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-app': '1' } }); } catch { /* vence sola en el servidor */ }
  }
  const revisarInactividad = () => { if (yo && inactiva()) cerrarPorInactividad(); };
  function usoDeLaPersona() {
    if (!yo || $('#reacceso')) return;
    // Primero se revisa: tocar la pantalla después de 10 minutos no revive la sesión
    if (inactiva()) return cerrarPorInactividad();
    actividad = Date.now(); preferencia('actividad', String(actividad));
    if (actividad - avisado > 30000) { avisado = actividad; api('activo', 'POST', {}).catch(() => {}); }
  }
  for (const e of ['pointerdown', 'keydown', 'input', 'wheel', 'touchmove']) addEventListener(e, usoDeLaPersona, { capture: true, passive: true });
  addEventListener('visibilitychange', revisarInactividad);
  setInterval(revisarInactividad, 15000);
  function pantallaAcceso() {
    cerrar();
    formularioAcceso('Red de Vida', 'Ingrese con su cuenta',
      campo('correo', 'Correo', '', 'type="email" required autocomplete="username"')
      + campo('clave', 'Contraseña', '', 'type="password" required autocomplete="current-password"'),
      'Entrar', (d) => entrarCon('entrar', d));
    $('#app form').insertAdjacentHTML('beforeend', '<button type="button" class="enlace">¿Olvidó su contraseña?</button>');
    $('#app .enlace').onclick = pantallaRecuperar;
  }
  const pantallaInicial = () => formularioAcceso('Primera configuración', 'Cree la cuenta del administrador principal.',
    campo('codigo', 'Código de instalación', '', 'type="password" required')
    + campo('nombre', 'Nombre completo', '', 'required') + campo('correo', 'Correo', '', 'type="email" required')
    + campo('clave', 'Contraseña (mínimo 8 caracteres)', '', 'type="password" required minlength="8" autocomplete="new-password"'),
    'Crear cuenta', (d) => entrarCon('inicializar', d));
  const pantallaCambio = () => formularioAcceso('Cambie su contraseña', 'Está usando una contraseña temporal.',
    campo('actual', 'Contraseña actual', '', 'type="password" required autocomplete="current-password"')
    + campo('nueva', 'Contraseña nueva', '', 'type="password" required minlength="8" autocomplete="new-password"'),
    'Guardar', (d) => entrarCon('clave', d));

  // Primero se muestran los textos completos; sin aceptarlos no se entra
  async function pantallaTerminos() {
    const textos = await Promise.all(['/terminos', '/privacidad'].map(async (r) => {
      const pagina = await fetch(r);
      const articulo = new DOMParser().parseFromString(await pagina.text(), 'text/html').querySelector('article');
      if (!pagina.ok || !articulo) throw new Error('No se pudieron cargar los términos. Revise su conexión y recargue la página.');
      return articulo.innerHTML;
    }));
    formularioAcceso('Antes de continuar', 'Lea los Términos y Condiciones y la Política de Privacidad.',
      `<div class="texto-legal" tabindex="0">${textos.join('<hr>')}</div>
      <label class="acepto"><input type="checkbox" name="acepto" required><span>Leí y acepto los Términos y Condiciones y la Política de Privacidad, y consiento el tratamiento de mis datos personales.</span></label>`,
      'Aceptar y continuar', () => entrarCon('aceptar', {}));
    $('#app form').classList.add('terminos');
    $('#app form').insertAdjacentHTML('beforeend', '<button type="button" class="enlace">No acepto, salir</button>');
    $('#app .enlace').onclick = intentar(async () => { await api('salir', 'POST', {}); yo = null; pantallaAcceso(); });
  }

  function reingresar() {
    if ($('#reacceso')) return;
    const anterior = yo.id;
    const capa = document.createElement('div');
    capa.id = 'reacceso'; capa.className = 'modal';
    capa.innerHTML = `<div><h2>Su sesión venció</h2><p class="suave">Ingrese de nuevo. Lo que estaba escribiendo se conserva.</p>
      <form>${campo('correo', 'Correo', yo.correo, 'type="email" required autocomplete="username"')}${campo('clave', 'Contraseña', '', 'type="password" required autocomplete="current-password"')}
      <p class="error" role="alert"></p><div class="acciones"><button class="boton lleno">Entrar</button></div></form></div>`;
    document.body.append(capa);
    $('form', capa).onsubmit = async (e) => {
      e.preventDefault();
      try {
        const x = (await api('entrar', 'POST', Object.fromEntries(new FormData(e.target)))).usuario;
        if (x.id !== anterior || x.debeCambiar || !x.terminos) return location.reload();
        yo = x; marcarActividad(); capa.remove(); aviso('Listo. Vuelva a presionar Guardar.');
      } catch (err) { $('.error', capa).textContent = err.message; }
    };
  }

  // ---------- Recuperar contraseña ----------
  function pantallaRecuperar() {
    formularioAcceso('Recuperar contraseña', 'Le enviaremos un enlace a su correo.',
      campo('correo', 'Correo', '', 'type="email" required autocomplete="username"'), 'Enviar enlace', async (d) => {
        await api('recuperar', 'POST', d);
        formularioAcceso('Revise su correo', 'Si la cuenta existe, el enlace llega en unos 5 minutos. Mire también en Spam. Vence en 30 minutos.',
          '', 'Volver a ingresar', async () => pantallaAcceso());
      });
  }
  function pantallaRestablecer(token) {
    formularioAcceso('Contraseña nueva', 'Escríbala dos veces.',
      campo('clave', 'Contraseña nueva (mínimo 8 caracteres)', '', 'type="password" required minlength="8" autocomplete="new-password"')
      + campo('repetida', 'Repita la contraseña', '', 'type="password" required minlength="8" autocomplete="new-password"'),
      'Guardar y entrar', async (d) => {
        if (d.clave !== d.repetida) throw new Error('Las contraseñas no coinciden.');
        const x = (await api('restablecer', 'POST', { token, clave: d.clave })).usuario;
        history.replaceState(null, '', location.pathname);
        yo = x; marcarActividad(); await arrancar();
      });
  }

  // ---------- Vistas ----------
  const VISTAS = {
    inicio: ['🏠', 'Inicio'], casas: ['🏘️', 'Casas'], congregacion: ['⛪', 'Congregación'], registro: ['📋', 'Registro'], reportes: ['📝', 'Reportes'],
    mensajes: ['✉️', 'Mensajes'], personas: ['🌱', 'Nuevas'], supervision: ['🔎', 'Supervisión'], cronograma: ['🗓️', 'Cronograma'], colaboradores: ['🙋', 'Colaboradores'], usuarios: ['👥', 'Usuarios'], avisos: ['🔔', 'Notificaciones']
  };
  // Qué secciones ve cada rol. Los permisos sobre los datos los decide el servidor.
  const permitida = (v) => (v === 'usuarios' ? yo.rol === 'admin' : v === 'casas' ? yo.rol !== 'guia' : v === 'supervision' ? veTodo() || yo.rol === 'guia' : v === 'colaboradores' ? veTodo() : true);
  // En el celular la barra de abajo muestra las cuatro de cada rol; las demás quedan en "Más"
  const PRINCIPALES = { guia: ['inicio', 'reportes', 'personas', 'cronograma'], encargado: ['inicio', 'casas', 'reportes', 'personas'],
    gestor: ['inicio', 'colaboradores', 'casas', 'cronograma'], pastor: ['inicio', 'supervision', 'casas', 'personas'], admin: ['inicio', 'casas', 'colaboradores', 'usuarios'] };
  const enlace = ([k, [i, t]], clase = '') => `<a href="#${k}" class="${clase}"><span aria-hidden="true">${i}</span>${t}${k === 'mensajes' ? '<b class="insignia insignia-msg" hidden aria-label="Mensajes sin leer"></b>' : ''}</a>`;
  const abrirMas = (si) => { $('.lateral').classList.toggle('abierto', si); $('#mas')?.setAttribute('aria-expanded', si); };
  const vistaActual = () => { const v = location.hash.slice(1); return VISTAS[v] && permitida(v) ? v : 'inicio'; };

  async function arrancar() {
    if (yo.debeCambiar) return pantallaCambio();
    if (!yo.terminos) return pantallaTerminos();
    const secciones = Object.entries(VISTAS).filter(([k]) => k !== 'avisos' && permitida(k));
    const abajo = ([k]) => (PRINCIPALES[yo.rol] || PRINCIPALES.guia).includes(k);
    $('#app').innerHTML = `<div class="marco"><aside class="lateral">
      <div class="marca"><img src="/logo-icc.svg" alt="">Red de Vida<a class="campana" href="#avisos" aria-label="Notificaciones" title="Notificaciones">🔔<b hidden></b></a></div>
      <nav aria-label="Secciones">${secciones.map((x) => enlace(x, abajo(x) ? '' : 'extra')).join('')}
        <button type="button" id="mas" aria-expanded="false" aria-controls="cuenta"><span aria-hidden="true">☰</span>Más<b class="insignia insignia-msg" hidden></b></button></nav>
      <div class="velo"></div>
      <div class="cuenta" id="cuenta"><div class="mas-lista">${secciones.filter((x) => !abajo(x)).map((x) => enlace(x)).join('')}</div><span>${esc(yo.nombre)}<br><span class="suave">${ROLES[yo.rol]}</span><br></span>
        <button class="boton chico" id="tema"></button><button class="boton chico" id="ocultarMenu">⟨ Ocultar menú</button>
        ${instalada() ? '' : '<button class="boton chico" id="instalar">Instalar app</button>'}<button class="boton chico" id="miClave">Contraseña</button><button class="boton chico" id="problema">Reportar problema</button><button class="boton chico" id="salir">Salir</button></div>
      </aside><button class="boton mostrar-menu" id="mostrarMenu" aria-label="Mostrar menú" title="Mostrar menú">☰</button><a class="boton campana flotante" href="#avisos" aria-label="Notificaciones" title="Notificaciones">🔔<b hidden></b></a><main><div id="pendientes"></div><div id="vista"></div>${PIE}${LEGALES}</main></div>`;
    aplicarTema(document.documentElement.dataset.tema);
    $('#tema').onclick = () => { const t = document.documentElement.dataset.tema === 'claro' ? 'oscuro' : 'claro'; preferencia('tema', t); aplicarTema(t); };
    $('#ocultarMenu').onclick = () => menuVisible(false);
    $('#mostrarMenu').onclick = () => menuVisible(true);
    $('#mas').onclick = () => abrirMas(!$('.lateral').classList.contains('abierto'));
    $('.velo').onclick = () => abrirMas(false);
    // Al elegir cualquier opción del panel "Más" se cierra
    $('#cuenta').addEventListener('click', (e) => { if (e.target.closest('a, button')) abrirMas(false); });
    $('#salir').onclick = intentar(async () => { await api('salir', 'POST', {}); yo = null; pantallaAcceso(); });
    if ($('#instalar')) $('#instalar').onclick = intentar(async () => {
      if (instalador) { instalador.prompt(); instalador = null; return; }
      ventana('Instalar Red de Vida en el celular', `<p><b>iPhone:</b> abra esta página en Safari, toque el botón Compartir (el cuadro con la flecha) y elija "Agregar a inicio".</p>
        <p style="margin-top:12px"><b>Android:</b> abra esta página en Chrome, toque los tres puntos y elija "Instalar aplicación" o "Agregar a la pantalla principal".</p>
        <p class="suave" style="margin-top:12px">Queda con su ícono, como las demás aplicaciones. Necesita internet para funcionar.</p>`);
    });
    $('#problema').onclick = () => {
      const pantalla = vistaActual();
      ventana('Reportar un problema de la app',
        '<p class="suave">Cuente qué estaba haciendo y qué pasó. Le llega al Administrador. No escriba contraseñas.</p>'
        + area('detalle', '¿Qué pasó?'),
        (d) => api('problema', 'POST', { ...d, pantalla }));
    };
    $('#miClave').onclick = () => ventana('Cambiar contraseña',
      campo('actual', 'Contraseña actual', '', 'type="password" required autocomplete="current-password"')
      + campo('nueva', 'Contraseña nueva', '', 'type="password" required minlength="8" autocomplete="new-password"'),
      (d) => api('clave', 'POST', d));
    revisarMensajes(); cargarAvisosPendientes();
    await pintar();
  }

  const contar = (n) => $$('.campana b').forEach((b) => { b.textContent = n > 99 ? '99+' : n; b.hidden = !n; });
  async function revisarAvisos() {
    if (!yo || yo.debeCambiar || !yo.terminos || document.hidden) return;
    try { contar((await api('notificaciones')).sinLeer); } catch { /* se reintenta en la siguiente vuelta */ }
  }
  setInterval(revisarAvisos, 60000);

  let turno = 0, pintando = 0, pintado = '';
  // callado: actualización automática. Solo redibuja si los datos cambiaron y sin mover a la persona de donde está.
  async function pintar(callado = false) {
    if (!yo || !$('#vista')) return;
    const v = vistaActual(), mio = ++turno;
    if (!callado) {
      if (v !== 'avisos') revisarAvisos();
      $$('.lateral nav a, .mas-lista a, .campana').forEach((a) => a.classList.toggle('activo', a.hash === '#' + v));
      abrirMas(false);
      $('#mas')?.classList.toggle('activo', !!$('.lateral nav a.extra.activo'));
    }
    pintando++;
    try {
      const [html, enlazar] = await PINTORES[v]();
      if (mio !== turno || !$('#vista')) return;
      if (callado && (html === pintado || ocupada())) return;
      const abierto = callado && $('#vista details.estadisticas')?.open, y = scrollY;
      $('#vista').innerHTML = pintado = html;
      enlazar?.($('#vista'));
      plegar($('#vista'));
      if (callado) {
        const d = $('#vista details.estadisticas');
        if (d) d.open = abierto;
        scrollTo(0, y);
      }
    } catch (e) { if (!callado && $('#vista')) { pintado = ''; $('#vista').innerHTML = vacio(e.message); } }
    finally { pintando--; }
  }

  // Las estadísticas se ponen al día solas: cada 30 segundos y al volver a la app
  const ocupada = () => !$('#modal').hidden || !!$('#vista details.ficha[open]')
    || !!document.activeElement?.matches('#vista input, #vista textarea, #vista select') || !!String(getSelection());
  function actualizarSolo() {
    if (!yo || yo.debeCambiar || !yo.terminos || !$('#vista') || document.hidden || pintando || ocupada()) return;
    const v = vistaActual();
    if (v === 'inicio' || (v === 'colaboradores' && !eventoAbierto)) pintar(true);
  }
  setInterval(actualizarSolo, 30000);
  addEventListener('visibilitychange', actualizarSolo);
  addEventListener('focus', actualizarSolo);
  addEventListener('online', actualizarSolo);

  // Buscador: filtra lo que ya está en pantalla, sin distinguir tildes ni mayúsculas
  const llano = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const buscado = {};
  const buscador = (vista, ayuda) => `<input type="search" class="buscador" data-buscador="${vista}" value="${esc(buscado[vista])}" placeholder="${ayuda}" aria-label="${ayuda}">
    <div data-nada hidden>${vacio('No se encontró nada.')}</div>`;
  function enlazarBuscador(el) {
    const caja = $('[data-buscador]', el);
    if (!caja) return;
    const filtrar = () => {
      buscado[caja.dataset.buscador] = caja.value;
      const palabras = llano(caja.value).split(/\s+/).filter(Boolean);
      const tiene = (t) => palabras.every((p) => llano(t).includes(p));
      let visibles = 0;
      for (const x of el.querySelectorAll('[data-buscar]')) {
        x.hidden = !tiene(x.dataset.buscar);
        if (!x.hidden) visibles++;
        // En las casas se muestra qué integrante coincidió
        const hallado = $('[data-hallado]', x);
        if (hallado) {
          const quienes = palabras.length ? hallado.dataset.hallado.split('|').filter(tiene) : [];
          hallado.hidden = !quienes.length;
          hallado.textContent = 'Integrante: ' + quienes.join(', ');
        }
      }
      $$('[data-corta]', el).forEach((c) => c.classList.toggle('buscando', palabras.length > 0));
      $('[data-nada]', el).hidden = visibles > 0;
    };
    caja.oninput = filtrar;
    filtrar();
  }

  const alClic = (c, attr, f) => $$(`[data-${attr}]`, c).forEach((b) => (b.onclick = intentar(() => f(b.getAttribute('data-' + attr)))));
  let casaElegida = '', fechaElegida = iso(), calDia = null, periodo = null;
  const NOMBRES_CUATRI = ['Enero – Abril', 'Mayo – Agosto', 'Septiembre – Diciembre'];
  const DATOS_INTEGRANTE = [['nombre', 'Nombre completo', 'text'], ['telefono', 'Teléfono', 'tel'], ['visita', 'Fecha de última visita', 'date'],
    ['leccion', 'Lección máxima de leche espiritual', 'text'], ['renovarte', 'Fecha del último Renovarte', 'date'],
    ['sirve', 'Área en que sirve en la iglesia', 'text']];
  const filaIntegrante = (i = {}, m = null) => {
    const faltan = DATOS_INTEGRANTE.filter(([k]) => !i[k]).length;
    return `<details class="tarjeta miembro" data-miembro="${esc(i.id)}" ${i.nombre ? '' : 'open'}>
      <summary><b>${esc(i.nombre || 'Nuevo integrante')}</b>${!i.nombre ? '' : faltan ? `<span class="chip oro">${faltan === 1 ? 'Falta 1 dato' : `Faltan ${faltan} datos`}</span>` : '<span class="chip verde">Completo</span>'}${m ? ' ' + chipsPersona(m) : ''}</summary>
      <div class="tres">${DATOS_INTEGRANTE.map(([k, t, tipo]) => `<label>${t}<input data-c="${k}" type="${tipo}" value="${esc(i[k])}"></label>`).join('')}</div>
      ${!i.id || veTodo() ? '<button type="button" class="boton chico" data-fuera>Quitar</button>' : ''}
      ${m ? '<button type="button" class="boton chico" data-salir>Ya no asiste a esta casa</button>' : ''}</details>`;
  };

  // Hoja imprimible con el mismo orden de la boleta en papel
  // Imprime la vista que está en pantalla: un día en vertical, semana y mes en horizontal
  function imprimirCalendario(vista, titulo, dias, delDia, mes) {
    const para = (a) => a.casa || 'General';
    let cuerpo;
    if (vista === 'dia') {
      cuerpo = `<table><tr><th>Hora</th><th>Actividad</th><th>Tipo</th><th>¿Para quién?</th><th>Lugar</th></tr>
        ${delDia(dias[0]).map((a) => `<tr class="alta"><td>${esc(a.hora)}</td><td>${esc(a.titulo)}</td><td>${esc(TIPOS[a.tipo] || a.tipo)}</td><td>${esc(para(a))}</td><td>${esc(a.lugar)}</td></tr>`).join('')
          || '<tr><td colspan="5">No hay actividades este día.</td></tr>'}</table>`;
    } else {
      const casilla = (f) => vista === 'mes' && f.slice(0, 7) !== mes ? '<td></td>'
        : `<td><b>${desdeIso(f).getDate()}</b>${delDia(f).map((a) => `<div class="act">${a.hora ? '<b>' + esc(a.hora) + '</b> ' : ''}${esc(a.titulo)}
            <br><i>${esc(para(a))}${a.lugar ? ' · ' + esc(a.lugar) : ''}</i></div>`).join('')}</td>`;
      const semanas = [];
      for (let i = 0; i < dias.length; i += 7) semanas.push(`<tr>${dias.slice(i, i + 7).map(casilla).join('')}</tr>`);
      cuerpo = `<table class="cal ${vista}"><tr>${DIAS.map((d) => `<th>${d}</th>`).join('')}</tr>${semanas.join('')}</table>`;
    }
    $('#hoja').innerHTML = `<div class="${vista === 'dia' ? 'vertical' : ''}"><h1>CRONOGRAMA RED DE VIDA · ${esc(titulo.toUpperCase())}</h1>${cuerpo}</div>`;
    window.print();
  }

  // Archivo de Excel (.xlsx) sin librerías: un ZIP sin compresión con una hoja por cada tabla
  function libroExcel(hojas) {
    const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
    const crc = (b) => (b.reduce((c, x) => CRC[(c ^ x) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
    const xml = (v) => esc(String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, 32000));
    const celda = (v) => (typeof v === 'number' ? `<c><v>${v}</v></c>` : `<c t="inlineStr"><is><t xml:space="preserve">${xml(v ?? '')}</t></is></c>`);
    const nombres = Object.keys(hojas);
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const archivos = [
      ['[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${nombres.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${nombres.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${nombres.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`],
      ...nombres.map((n, i) => {
        const filas = hojas[n], claves = filas.length ? Object.keys(filas[0]) : [];
        const titulos = claves.map((k) => k[0].toUpperCase() + k.slice(1).replace(/_/g, ' '));
        const todas = filas.length ? [titulos, ...filas.map((f) => claves.map((k) => f[k]))] : [['Sin datos']];
        return [`xl/worksheets/sheet${i + 1}.xml`, `<worksheet xmlns="${ns}"><cols><col min="1" max="20" width="22" customWidth="1"/></cols><sheetData>${todas.map((f) => `<row>${f.map(celda).join('')}</row>`).join('')}</sheetData></worksheet>`];
      })
    ];
    const partes = [], indice = [];
    const bytes = (...campos) => { const v = []; for (const [n, tam] of campos) for (let i = 0; i < tam; i++) v.push((n >>> (8 * i)) & 255); return new Uint8Array(v); };
    let pos = 0;
    for (const [nombre, contenido] of archivos) {
      const n = new TextEncoder().encode(nombre), d = new TextEncoder().encode(contenido);
      const comun = [[20, 2], [0x0800, 2], [0, 2], [0, 2], [0x21, 2], [crc(d), 4], [d.length, 4], [d.length, 4], [n.length, 2], [0, 2]];
      partes.push(bytes([0x04034b50, 4], ...comun), n, d);
      indice.push(bytes([0x02014b50, 4], [20, 2], ...comun, [0, 2], [0, 2], [0, 2], [0, 4], [pos, 4]), n);
      pos += 30 + n.length + d.length;
    }
    const largo = indice.reduce((t, x) => t + x.length, 0);
    return new Blob([...partes, ...indice, bytes([0x06054b50, 4], [0, 4], [archivos.length, 2], [archivos.length, 2], [largo, 4], [pos, 4], [0, 2])],
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  async function descargarRespaldo() {
    const hojas = await api('respaldo');
    // El registro de casa se guarda junto; aquí se reparte en columnas
    const integrantes = [];
    hojas['Registros de casa'] = hojas['Registros de casa'].map(({ datos, ...r }) => {
      const d = JSON.parse(datos);
      for (const i of d.integrantes || []) integrantes.push({ casa: r.casa, anio: r.anio, cuatrimestre: r.cuatrimestre, nombre: i.nombre, telefono: i.telefono,
        ultima_visita: i.visita, leccion: i.leccion, renovarte: i.renovarte, sirve: i.sirve });
      return { ...r, guias: (d.guias || []).map((g) => [g.nombre, g.telefono, g.ministerio].filter(Boolean).join(', ')).join(' / '),
        zona: d.zona, apertura: d.apertura, dia: d.dia, hora: d.hora, canton: d.canton, distrito: d.distrito, direccion: d.direccion,
        anfitrion: d.anfitrion, telefono_anfitrion: d.anfitrion_tel, notas: d.notas };
    });
    hojas['Registro integrantes'] = integrantes;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(libroExcel(hojas));
    a.download = `respaldo-red-de-vida-${iso()}.xlsx`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    aviso('Respaldo descargado');
  }

  // Botones para llamar o escribir. Los números de 8 dígitos son de Costa Rica.
  function contactar(p, mensaje = '¡Qué alegría conocerle! ¿Cómo está?') {
    let n = String(p.telefono || '').replace(/\D/g, '');
    if (n.length === 8) n = '506' + n;
    if (n.length < 10 || n.length > 15) return '';
    const saludo = `Hola ${p.nombre.trim().split(/\s+/)[0]}, le saluda ${yo.nombre.split(' ')[0]} de la Iglesia Casa de Comunión. ${mensaje}`;
    return `<span class="contacto"><a class="boton chico whatsapp" href="https://wa.me/${n}?text=${encodeURIComponent(saludo)}" target="_blank" rel="noopener">WhatsApp</a>
      <a class="boton chico" href="tel:+${n}">Llamar</a></span>`;
  }

  function imprimirRegistro(d, meta) {
    const celda = (t, v, n = 1) => `<td colspan="${n}"><b>${t}:</b> ${esc(v)}</td>`;
    const titulo = (t) => `<tr><th colspan="6">${t}</th></tr>`;
    const filas = [...d.integrantes, ...Array(Math.max(0, 10 - d.integrantes.length)).fill({})];
    $('#hoja').innerHTML = `<h1>REGISTRO DE CASA COMUNIÓN</h1><table>
      <tr>${celda('Fecha de entrega', meta.fecha_entrega, 2)}${celda('Fecha de recibido', meta.fecha_recibido, 2)}${celda('Conectados que recibe', meta.recibe, 2)}</tr>
      ${titulo('Información de los guías')}<tr><th colspan="3">Nombre completo</th><th>Teléfono</th><th colspan="2">Ministerio que sirve</th></tr>
      ${d.guias.map((g, n) => `<tr><td colspan="3">${n + 1}. ${esc(g.nombre)}</td><td>${esc(g.telefono)}</td><td colspan="2">${esc(g.ministerio)}</td></tr>`).join('')}
      ${titulo('Información de la casa comunión')}
      <tr>${celda('Zona', d.zona)}${celda('Fecha de apertura', d.apertura, 2)}${celda('Día', d.dia)}${celda('Hora de inicio', d.hora, 2)}</tr>
      <tr>${celda('Cantón', d.canton)}${celda('Distrito', d.distrito, 2)}${celda('Dirección exacta', d.direccion, 3)}</tr>
      <tr>${celda('Anfitrión', d.anfitrion, 3)}${celda('Teléfono', d.anfitrion_tel, 3)}</tr>
      ${titulo('Integrantes de la casa comunión')}
      <tr><th>Nombre completo</th><th>Teléfono</th><th>Fecha de última visita</th><th>Lección máxima de leche espiritual</th><th>Fecha del último renovarte</th><th>Sirve en alguna área en la iglesia</th></tr>
      ${filas.map((i) => `<tr>${['nombre', 'telefono', 'visita', 'leccion', 'renovarte', 'sirve'].map((k) => `<td>${esc(i[k]) || '&nbsp;'}</td>`).join('')}</tr>`).join('')}
      </table><p><b>Notas:</b> ${esc(d.notas)}</p>`;
    print();
  }

  const consecutivo = (p) => (p.numero ? 'N.º ' + String(p.numero).padStart(4, '0') : '');
  const ESTADOS_PERSONA = { seguimiento: 'En seguimiento', integrada: 'Integrada', retirada: 'No continúa' };

  function imprimirPersona(p, notas) {
    const celda = (t, v, n = 1) => `<td colspan="${n}"><b>${t}:</b> ${esc(v)}</td>`;
    const RESULTADO = { continua: 'Continúa en seguimiento', sin_contacto: 'No se logró contactar', integrada: 'Se integra a la casa', retirada: 'No continúa' };
    const filas = [...notas].reverse();
    while (filas.length < 6) filas.push({});
    $('#hoja').innerHTML = `<div class="vertical"><h1>BOLETA DE PERSONA NUEVA · ${consecutivo(p)}</h1><table>
      <tr>${celda('Nombre completo', p.nombre, 2)}${celda('Teléfono', p.telefono)}</tr>
      <tr>${celda('Dirección o barrio', p.direccion, 3)}</tr>
      <tr>${celda('Actividad en la que llegó', p.actividad, 2)}${celda('Fecha de ingreso', p.fecha_ingreso)}</tr>
      <tr>${celda('Guía', [p.guia, p.guia2].filter(Boolean).join(' y '), 2)}${celda('Reporte antes del', p.fecha_limite)}</tr>
      <tr>${celda('Estado', ESTADOS_PERSONA[p.estado], 2)}${celda('Escuela de Formación desde', p.formacion)}</tr></table>
      <table><tr><th>Fecha</th><th>Visita o llamada</th><th>Qué se hizo y cómo está la persona</th><th>Resultado</th><th>Realizado por</th></tr>
      ${filas.map((n) => `<tr class="alta"><td>${esc(n.fecha)}</td><td>${n.tipo === 'llamada' ? 'Llamada' : n.tipo === 'visita' ? 'Visita' : ''}</td><td>${esc(n.nota)}</td><td>${RESULTADO[n.resultado] || ''}</td><td>${esc(n.autor)}</td></tr>`).join('')}
      </table></div>`;
    print();
  }

  const PARTES_SUPERVISION = [['positivas', 'Anotaciones positivas', 'verde'], ['negativas', 'Anotaciones negativas', 'rojo'], ['mejoras', 'Retroalimentación para mejorar', 'oro']];
  const lineas = (t) => esc(t).replace(/\n/g, '<br>');

  const leidoPor = (s) => s.enterados.map((e) => `${e.nombre} (${new Date(e.fecha).toLocaleDateString('es-CR')})`).join(', ');

  function imprimirSupervision(s, casa) {
    const celda = (t, v) => `<td><b>${t}:</b> ${esc(v)}</td>`;
    $('#hoja').innerHTML = `<div class="vertical"><h1>REPORTE DE SUPERVISIÓN · CASA DE COMUNIÓN</h1><table>
      <tr>${celda('Casa', s.casa)}${celda('Fecha de la visita', s.fecha)}</tr><tr>${celda('Guía', casa?.guia)}${celda('Supervisó', s.autor)}</tr></table>
      <p><b>${s.aprobada ? 'Aprobado por: ' + esc(s.aprobador) : 'PENDIENTE DE APROBACIÓN'}</b></p>
      <table>${PARTES_SUPERVISION.map(([k, t]) => `<tr><th>${t}</th></tr><tr class="alta"><td>${lineas(s[k])}</td></tr>`).join('')}</table>
      ${s.enterados.length ? `<p><b>Enterado:</b> ${esc(leidoPor(s))}</p>` : ''}
      <table><tr class="alta"><td><b>Firma de quien supervisó:</b></td><td><b>Firma de guía(s):</b></td></tr></table></div>`;
    print();
  }

  // Mensaje del reporte para WhatsApp: se elige el chat o grupo al abrirse
  function mensajeReporte(casa, r, gente, marcas, nuevas, seguimientos) {
    const hora = (h) => { const [a, m] = String(h || '').split(':').map(Number); return h && !Number.isNaN(m) ? `${a % 12 || 12}:${String(m).padStart(2, '0')} ${a < 12 ? 'a. m.' : 'p. m.'}` : h || ''; };
    const marcados = gente.filter((i) => marcas[i.id]);
    const presentes = marcados.filter((i) => marcas[i.id].estado === 'presente');
    const ausentes = marcados.filter((i) => marcas[i.id].estado !== 'presente');
    const motivo = ({ estado, motivo: m }) => (estado === 'justificado' ? ` (justificado${m ? ': ' + m : ''})` : m ? ` (${m})` : '');
    const RESULTADO = { continua: 'continúa en seguimiento', sin_contacto: 'no se logró contactar', integrada: 'se integra a la casa', retirada: 'no continúa' };
    const lista = (filas) => (filas.length ? filas.join('\n') : 'Ninguno');
    return [
      `🏠 *${casa.nombre}*`,
      `📅 ${fecha(r.fecha)}`,
      `👥 *Guías:* ${casa.guia || 'Sin asignar'}`,
      `🕖 *Hora:* ${hora(casa.hora) || 'Sin indicar'}`,
      `📍 *Lugar:* ${casa.direccion || 'Sin indicar'}`,
      '', `✅ *Asistencia (${presentes.length})*`, lista(presentes.map((i) => '• ' + i.nombre)),
      '', `❌ *Ausentes (${ausentes.length})*`, lista(ausentes.map((i) => '• ' + i.nombre + motivo(marcas[i.id]))),
      '', `💰 *Corbán:* ${colones(r.ofrenda)}`,
      ...(r.meta == null ? [] : [`🎯 *Meta de Corbán:* ${r.meta ? '✅ Sí se llegó' : '❌ No se llegó'}`]),
      '', '📝 *Notas*', ...[r.tema && 'Tema: ' + r.tema, r.observaciones || (r.tema ? '' : 'Sin notas')].filter(Boolean),
      '', `🙋 *Visitas:* ${r.visitas}`,
      ...(nuevas.length ? [`🌱 *Personas nuevas:* ${nuevas.join(', ')}`] : []),
      ...(seguimientos.length ? ['🤝 *Seguimientos*', ...seguimientos.map((s) => `• ${s.nombre}: ${s.tipo === 'llamada' ? 'llamada' : 'visita'}, ${RESULTADO[s.resultado] || ''}`)] : [])
    ].join('\n');
  }

  function imprimirReporte(casa, r, gente, marcas) {
    const celda = (t, v) => `<td><b>${t}:</b> ${esc(v)}</td>`;
    const ESTADO = { presente: 'Presente', ausente: 'Ausente', justificado: 'Justificado' };
    $('#hoja').innerHTML = `<div class="vertical"><h1>REPORTE DE CASA DE COMUNIÓN</h1><table>
      <tr>${celda('Casa', casa.nombre)}${celda('Fecha de la reunión', r.fecha)}</tr>
      <tr>${celda('Guía', casa.guia)}${celda('Enviado por', r.autor)}</tr>
      <tr>${celda('Ofrenda (Corbán)', colones(r.ofrenda))}${celda('Visitas', r.visitas)}</tr>
      <tr>${celda('Meta de Corbán', r.meta == null ? 'Sin indicar' : r.meta ? 'Sí se llegó' : 'No se llegó')}<td></td></tr>
      <tr><td colspan="2"><b>Tema:</b> ${esc(r.tema)}</td></tr></table>
      <table><tr><th>Integrante</th><th>Asistencia</th><th>Motivo</th></tr>
      ${gente.filter((i) => marcas[i.id]).map((i) => `<tr><td>${esc(i.nombre)}</td><td>${ESTADO[marcas[i.id].estado]}</td><td>${esc(marcas[i.id].motivo)}</td></tr>`).join('')}
      </table><p><b>Observaciones:</b> ${esc(r.observaciones)}</p></div>`;
    print();
  }

  // ---------- Estadísticas del inicio (pastor, secretaría y administrador) ----------
  let rangoStats = 'cuatri';
  const inicioCuatri = () => { const h = new Date(); return iso(new Date(h.getFullYear(), Math.floor(h.getMonth() / 4) * 4, 1)); };

  // El porcentaje es sobre la suma de las barras, salvo que se indique la base (pasos que se incluyen entre sí)
  const barras = (filas, base) => {
    const max = Math.max(1, ...filas.map((f) => f[1]));
    const total = base ?? filas.reduce((s, f) => s + f[1], 0);
    return `<div class="barras">${filas.map(([t, n, tono = '']) => `<div class="barra" title="${esc(t)}: ${n}${total ? ` (${Math.round(n * 100 / total)} %)` : ''}">
      <span>${esc(t)}</span><span class="pista"><i class="${tono}" style="width:${n * 100 / max}%"></i></span><b>${n}</b></div>`).join('')}</div>`;
  };
  const columnas = (filas) => {
    const max = Math.max(1, ...filas.map((f) => f[1]));
    return `<div class="columnas">${filas.map(([t, n]) => `<div class="columna" title="${esc(t)}: ${n}"><b>${n}</b>
      <span class="pista"><i style="height:${n * 100 / max}%"></i></span><span>${esc(t)}</span></div>`).join('')}</div>`;
  };

  function estadisticas(personas, reportes, periodos) {
    const desde = rangoStats === 'cuatri' ? inicioCuatri() : '';
    const gente = personas.filter((p) => p.fecha_ingreso >= desde);
    const vencida = (p) => p.creado && Date.now() > p.creado + 48 * 36e5;
    const abiertas = gente.filter((p) => p.estado === 'seguimiento');
    const con = abiertas.filter((p) => p.contacto);
    const sin = abiertas.filter((p) => !p.contacto);
    const tarde = sin.filter(vencida);
    const integradas = gente.filter((p) => p.estado === 'integrada').length;
    const fuera = gente.filter((p) => p.estado === 'retirada').length;
    const atrasadas = con.filter((p) => p.fecha_limite < iso()).length;
    // Cada paso incluye a quienes ya pasaron al siguiente
    const enEscuela = gente.filter((p) => p.formacion).length;
    const enCasa = gente.filter((p) => p.estado === 'integrada' || p.formacion).length;
    const contactadas = gente.filter((p) => p.contacto || p.estado === 'integrada' || p.formacion).length;
    const cifra = (n, t) => `<div class="tarjeta"><div class="cifra color">${n}</div><div class="suave">${t}</div></div>`;
    const caja = (t, cuerpo) => `<section class="tarjeta"><h3>${t}</h3>${cuerpo}</section>`;

    const meses = [5, 4, 3, 2, 1, 0].map((k) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - k);
      return [d.toLocaleDateString('es-CR', { month: 'short' }), personas.filter((p) => p.fecha_ingreso.slice(0, 7) === iso(d).slice(0, 7)).length]; });
    const semanas = [7, 6, 5, 4, 3, 2, 1, 0].map((k) => { const hasta = mas(iso(), -7 * k), inicio = mas(hasta, -6);
      const filas = reportes.filter((r) => r.fecha >= inicio && r.fecha <= hasta);
      return [desdeIso(inicio).toLocaleDateString('es-CR', { day: 'numeric', month: 'numeric' }), filas.reduce((s, r) => s + (r.presentes || 0), 0)]; });
    const estados = (registros) => [['Recibido', registros.filter((r) => r.fecha_recibido).length, 'bien'],
      ['Entregado', registros.filter((r) => r.fecha_entrega && !r.fecha_recibido && !r.incompleto).length, ''],
      ['Incompleto', registros.filter((r) => r.incompleto && !r.fecha_recibido).length, 'alerta'],
      ['Pendiente', registros.filter((r) => !r.fecha_entrega).length, 'mal']];

    const guias = new Map();
    for (const p of gente) {
      for (const [id, nombre] of [[p.guia_id, p.guia], [p.guia2_id, p.guia2]]) {
        if (!id) continue;
        const g = guias.get(id) || { nombre, total: 0, con: 0, sin: 0, integradas: 0 };
        g.total++;
        if (p.estado === 'integrada') g.integradas++;
        else if (p.estado === 'seguimiento') g[p.contacto ? 'con' : 'sin']++;
        guias.set(id, g);
      }
    }

    return `<div class="rejilla cifras">${cifra(gente.length, 'Personas nuevas')}${cifra(con.length, 'Con seguimiento')}
        ${cifra(sin.length, 'Sin seguimiento')}${cifra(integradas, 'Integradas')}</div>
      <div class="graficos">
        ${caja('Estado de las personas nuevas', barras([['Con seguimiento', con.length, 'bien'], ['Sin contacto, en plazo', sin.length - tarde.length, 'alerta'],
          ['Sin contacto, más de 48 h', tarde.length, 'mal'], ['Integradas', integradas], ['No continúan', fuera, 'neutro']])
          + `<p class="suave">Con seguimiento y fecha límite vencida: ${atrasadas}</p>`)}
        ${caja('Avance de las personas nuevas', barras([['Registradas', gente.length], ['Visitadas o llamadas', contactadas],
          ['Integradas a una casa', enCasa], ['En Escuela de Formación', enEscuela, 'bien']], gente.length))}
        ${caja('Personas nuevas por mes', columnas(meses))}
        ${caja('Asistencia por semana (presentes)', columnas(semanas))}
        ${periodos.map((p) => caja(`Registro de casas · ${NOMBRES_CUATRI[p.n]} ${p.anio}`, barras(estados(p.filas))
          + `<button type="button" class="boton chico ver-registro" data-periodo="${p.anio}|${p.n}">Ver en Registro</button>`)).join('')}
      </div>
      <section class="tarjeta tabla"><h3>Seguimiento por guía</h3>${guias.size ? `<table><thead><tr><th>Guía</th><th>Personas</th><th>Con seguimiento</th><th>Sin seguimiento</th><th>Integradas</th></tr></thead><tbody data-corta="6" data-lista="guias">
        ${[...guias.values()].sort((a, b) => b.sin - a.sin || b.total - a.total).map((g) => `<tr><td>${esc(g.nombre)}</td><td>${g.total}</td><td>${g.con}</td><td>${g.sin}</td><td>${g.integradas}</td></tr>`).join('')}</tbody></table>`
        : '<p class="suave">Todavía no hay personas asignadas a guías en este periodo.</p>'}</section>`;
  }

  // ---------- Asistencia de colaboradores ----------
  const ASISTENCIA = [['presente', 'Presente'], ['tarde', 'Tarde'], ['ausente', 'Ausente'], ['justificado', 'Justificado']];
  let pestana = 'asistencia', eventoAbierto = '';
  const porciento = (p) => { const total = p.presentes + p.tardes + p.ausentes + p.justificados; return total ? Math.round((p.presentes + p.tardes) * 100 / total) + ' %' : '—'; };
  const chips = (x) => `<span class="chip verde">${x.presentes} presentes</span><span class="chip">${x.tardes} tarde</span><span class="chip rojo">${x.ausentes} ausentes</span><span class="chip oro">${x.justificados} justificados</span>`;

  function imprimirAsistencia(evento, gente, marcas) {
    const ESTADO = Object.fromEntries(ASISTENCIA);
    $('#hoja').innerHTML = `<div class="vertical"><h1>ASISTENCIA DE COLABORADORES</h1>
      <p><b>${esc(evento.titulo)}</b> · ${fecha(evento.fecha)} ${esc(evento.hora)}</p>
      <table><tr><th>Colaborador</th><th>Área</th><th>Asistencia</th><th>Motivo</th></tr>
      ${gente.map((p) => `<tr><td>${esc(p.nombre)}</td><td>${esc(p.ministerio)}</td><td>${ESTADO[marcas[p.id]?.estado] || 'Sin marcar'}</td><td>${esc(marcas[p.id]?.motivo)}</td></tr>`).join('')}
      </table></div>`;
    print();
  }
  function imprimirResumen(gente, periodoTexto) {
    $('#hoja').innerHTML = `<div class="vertical"><h1>RESUMEN DE ASISTENCIA DE COLABORADORES</h1><p>${esc(periodoTexto)}</p>
      <table><tr><th>Colaborador</th><th>Área</th><th>Presente</th><th>Tarde</th><th>Ausente</th><th>Justificado</th><th>Asistencia</th></tr>
      ${gente.map((p) => `<tr><td>${esc(p.nombre)}</td><td>${esc(p.ministerio)}</td><td>${p.presentes}</td><td>${p.tardes}</td><td>${p.ausentes}</td><td>${p.justificados}</td><td>${porciento(p)}</td></tr>`).join('')}
      </table></div>`;
    print();
  }

  const pestanas = () => `<div class="estados pestanas">${[['asistencia', 'Asistencia por evento'], ['banco', 'Banco de colaboradores']]
    .map(([k, t]) => `<button data-pestana="${k}" aria-pressed="${k === pestana}">${t}</button>`).join('')}</div>`;
  const enlazarPestanas = (el) => alClic(el, 'pestana', (p) => { pestana = p; eventoAbierto = ''; return pintar(); });

  async function vistaEvento() {
    const [{ evento, marcas: filas }, todos] = await Promise.all([api('eventos/' + eventoAbierto), api('colaboradores')]);
    const marcas = Object.fromEntries(filas.map((x) => [x.colaborador_id, x]));
    // Quien ya no está activo solo aparece si tiene marca en este evento
    const gente = todos.filter((p) => p.activo || marcas[p.id]);
    const cuenta = () => { const n = { presentes: 0, tardes: 0, ausentes: 0, justificados: 0 };
      for (const p of gente) { const e = marcas[p.id]?.estado; if (e) n[e + 's']++; }
      return chips(n) + `<span class="chip">${gente.filter((p) => !marcas[p.id]).length} sin marcar</span>`; };
    return [`${cabeza(esc(evento.titulo), '<button class="boton" data-volver="1">‹ Eventos</button><button class="boton" data-imprimir="1">Imprimir / PDF</button>')}
      <p class="suave">${fecha(evento.fecha)} ${esc(evento.hora)} · ${esc(TIPOS[evento.tipo] || evento.tipo)}. Cada marca se guarda al tocarla.</p>
      <p class="resumen" data-cuenta>${cuenta()}</p>
      ${gente.length ? buscador('asistencia', 'Buscar por nombre o área') : vacio('Primero agregue personas en el Banco de colaboradores.')}
      <div class="filas">${gente.map((p) => `<div class="fila" data-persona="${p.id}" data-buscar="${esc(p.nombre + ' | ' + p.ministerio)}">
        <div><b>${esc(p.nombre)}</b><div class="suave">${esc(p.ministerio)}</div></div>
        <div class="estados">${ASISTENCIA.map(([e, t]) => `<button type="button" data-e="${e}" aria-pressed="${marcas[p.id]?.estado === e}">${t}</button>`).join('')}</div>
        <input data-motivo placeholder="Motivo (opcional)" aria-label="Motivo" value="${esc(marcas[p.id]?.motivo)}"
          ${['tarde', 'ausente', 'justificado'].includes(marcas[p.id]?.estado) ? '' : 'hidden'}></div>`).join('')}</div>
      <div class="acciones">${gente.length ? '<button class="boton" data-faltantes="1">Marcar ausentes a los que faltan</button>' : ''}
        <button class="boton" data-borrar="1">Eliminar evento</button></div>`,
    (el) => {
      enlazarBuscador(el);
      // Las marcas se envían una tras otra para que gane siempre la última
      let cola = Promise.resolve();
      $$('[data-persona]', el).forEach((f) => {
        const id = f.dataset.persona, motivo = $('[data-motivo]', f);
        const mostrar = () => {
          const e = marcas[id]?.estado;
          $$('button[data-e]', f).forEach((x) => x.setAttribute('aria-pressed', x.dataset.e === e));
          motivo.hidden = !e || e === 'presente';
          $('[data-cuenta]', el).innerHTML = cuenta();
        };
        const guardar = (estado) => {
          const previa = marcas[id];
          if (estado) marcas[id] = { estado, motivo: motivo.value }; else delete marcas[id];
          mostrar();
          cola = cola.then(() => api(`eventos/${evento.id}/marcar`, 'POST', { colaborador_id: id, estado, motivo: motivo.value }))
            .catch((err) => { if (previa) marcas[id] = previa; else delete marcas[id]; mostrar(); aviso('No se guardó: ' + err.message); });
        };
        // Tocar otra vez la misma opción quita la marca
        $$('button[data-e]', f).forEach((b) => (b.onclick = () => guardar(marcas[id]?.estado === b.dataset.e ? '' : b.dataset.e)));
        motivo.onchange = () => guardar(marcas[id].estado);
      });
      alClic(el, 'volver', () => { eventoAbierto = ''; return pintar(); });
      alClic(el, 'imprimir', () => imprimirAsistencia(evento, gente, marcas));
      alClic(el, 'faltantes', async () => {
        if (!confirm('¿Marcar como ausentes a todos los que no tienen marca?')) return;
        await cola; await api(`eventos/${evento.id}/faltantes`, 'POST', {}); await pintar();
      });
      alClic(el, 'borrar', async () => {
        if (!confirm('¿Eliminar este evento y toda su asistencia? No se puede deshacer.')) return;
        await api('eventos/' + evento.id, 'DELETE'); eventoAbierto = ''; aviso('Evento eliminado'); await pintar();
      });
    }];
  }

  async function vistaEventos() {
    const [eventos, cronograma] = await Promise.all([api('eventos'), api(`actividades?desde=${mas(iso(), -7)}&hasta=${mas(iso(), 7)}`)]);
    // Las actividades generales de estos días se pueden tomar sin escribirlas de nuevo
    const generales = cronograma.filter((a) => !a.casa_id);
    const nuevo = () => {
      const deHoy = generales.find((a) => a.fecha === iso());
      const form = ventana('Pasar asistencia',
        (generales.length ? lista('origen', 'Tomar del cronograma', [['', 'Escribir otro evento'], ...generales.map((a) => [a.id, `${a.titulo} · ${fecha(a.fecha)} ${a.hora}`])], deHoy?.id) : '')
        + lista('tipo', 'Tipo', Object.entries(TIPOS), deHoy?.tipo || 'colaboradores')
        + campo('titulo', 'Nombre del evento', deHoy?.titulo || '', 'required')
        + `<div class="dos"><div>${campo('fecha', 'Fecha', deHoy?.fecha || iso(), 'type="date" required')}</div>
           <div>${campo('hora', 'Hora', deHoy?.hora || '', 'type="time"')}</div></div>`,
        async (d) => { eventoAbierto = (await api('eventos', 'POST', d)).id; });
      const origen = $('[name=origen]', form);
      if (origen) origen.onchange = () => {
        const a = generales.find((x) => x.id === origen.value);
        if (a) for (const k of ['tipo', 'titulo', 'fecha', 'hora']) $(`[name=${k}]`, form).value = a[k];
      };
    };
    return [`${cabeza('Colaboradores', '<button class="boton lleno" data-nuevo="1">Pasar asistencia</button>')}${pestanas()}
      <div class="filas columnas2" data-corta="6" data-lista="eventos">${eventos.map((e) => `<div class="fila"><div><b>${esc(e.titulo)}</b><div class="suave">${fecha(e.fecha)} ${esc(e.hora)}</div></div>
        ${chips(e)}<button class="boton chico" data-abrir="${e.id}">Abrir</button></div>`).join('') || vacio('Todavía no se ha pasado asistencia.')}</div>`,
    (el) => {
      enlazarPestanas(el);
      alClic(el, 'nuevo', nuevo);
      alClic(el, 'abrir', (id) => { eventoAbierto = id; scrollTo(0, 0); return pintar(); });
    }];
  }

  // Lista para WhatsApp: activos agrupados por área, sin teléfonos (puede terminar en un grupo)
  function mensajeColaboradores(activos) {
    const areas = {};
    for (const p of activos) (areas[p.ministerio?.trim() || 'Sin área'] ||= []).push(p.nombre.trim());
    const orden = Object.keys(areas).sort((a, b) => (a === 'Sin área') - (b === 'Sin área') || a.localeCompare(b, 'es'));
    return [`*Colaboradores · Iglesia Casa de Comunión*`, `${activos.length} ${activos.length === 1 ? 'persona activa' : 'personas activas'} · ${fecha(iso())}`,
      ...orden.map((a) => `\n*${a}* (${areas[a].length})\n${areas[a].sort((x, y) => x.localeCompare(y, 'es')).map((n) => `• ${n}`).join('\n')}`)].join('\n');
  }

  async function vistaBanco() {
    const gente = await api('colaboradores?desde=' + inicioCuatri());
    const periodoTexto = `${NOMBRES_CUATRI[Math.floor(new Date().getMonth() / 4)]} ${new Date().getFullYear()}`;
    const editar = (p = {}) => ventana(p.id ? 'Editar colaborador' : 'Nuevo colaborador',
      campo('nombre', 'Nombre completo', p.nombre, 'required') + campo('telefono', 'Teléfono', p.telefono, 'type="tel"')
      + campo('ministerio', 'Área o ministerio en que sirve', p.ministerio, 'placeholder="Ej: Alabanza"')
      + (p.id ? lista('activo', 'Estado', [['1', 'Activo'], ['0', 'Ya no colabora']], String(p.activo)) : ''),
      async (d) => {
        const r = await api(p.id ? 'colaboradores/' + p.id : 'colaboradores', 'POST', { ...d, activo: d.activo !== '0' });
        if (!p.id && !r.agregados) throw new Error('Esa persona ya está en el banco.');
      });
    const varios = () => {
      const form = ventana('Agregar varios colaboradores',
        '<p class="suave">Una persona por renglón: nombre, teléfono, área. El teléfono y el área son opcionales.</p>'
        + '<label for="c_texto">Lista</label><textarea id="c_texto" name="texto" rows="12" required placeholder="Ana Mora, 8888-0000, Alabanza&#10;Luis Rojas, , Ujieres"></textarea>',
        async (d) => {
          const lista = d.texto.split('\n').map((r) => { const [nombre, telefono, ...resto] = r.split(/[,;\t]/).map((x) => x.trim()); return { nombre, telefono, ministerio: resto.filter(Boolean).join(', ') }; }).filter((x) => x.nombre);
          const r = await api('colaboradores', 'POST', { lista });
          setTimeout(() => aviso(`Agregados: ${r.agregados}${r.repetidos ? `. Ya estaban: ${r.repetidos}` : ''}`), 100);
        });
      return form;
    };
    const activos = gente.filter((p) => p.activo);
    return [`${cabeza('Colaboradores', '<button class="boton whatsapp" data-compartir="1">Compartir por WhatsApp</button><button class="boton" data-imprimir="1">Imprimir resumen</button><button class="boton" data-varios="1">Agregar varios</button><button class="boton lleno" data-nuevo="1">Nuevo colaborador</button>')}${pestanas()}
      <p class="suave" style="margin-bottom:12px">${activos.length} activos. La asistencia se cuenta de ${periodoTexto}.</p>
      ${gente.length ? buscador('banco', 'Buscar por nombre, teléfono o área') : ''}
      <div class="filas columnas2" data-corta="12" data-lista="banco">${[...gente].sort((a, b) => !!b.activo - !!a.activo).map((p) => ficha(
        `data-buscar="${esc([p.nombre, p.telefono, p.ministerio].join(' | '))}"`,
        `<b>${esc(p.nombre)}</b><div class="suave">${esc(p.ministerio || 'Sin área')}</div>`,
        p.activo ? `<span class="chip verde">Asistencia ${porciento(p)}</span>` : '<span class="chip">Ya no colabora</span>',
        `${p.telefono ? `<span class="suave">${esc(p.telefono)}</span>` : ''}<span class="chip">${p.tardes} tarde</span><span class="chip rojo">${p.ausentes} ausencias</span>
        ${p.activo ? contactar(p, '¿Cómo está?') : ''}<button class="boton chico" data-editar="${p.id}">Editar</button><button class="boton chico" data-eliminar="${p.id}">Eliminar</button>`)).join('') || vacio('El banco está vacío. Agregue a sus colaboradores.')}</div>`,
    (el) => {
      enlazarPestanas(el);
      enlazarBuscador(el);
      alClic(el, 'nuevo', () => editar());
      alClic(el, 'varios', varios);
      alClic(el, 'editar', (id) => editar(gente.find((p) => p.id === id)));
      alClic(el, 'eliminar', async (id) => {
        const p = gente.find((x) => x.id === id);
        if (!confirm(`¿Eliminar a ${p.nombre}? Se borra también toda su asistencia y no se puede deshacer. Si solo dejó de colaborar, use Editar y marque "Ya no colabora".`)) return;
        await api('colaboradores/' + id, 'DELETE'); aviso('Colaborador eliminado'); await pintar();
      });
      alClic(el, 'compartir', () => {
        if (!activos.length) return aviso('No hay colaboradores activos para compartir.');
        open('https://wa.me/?text=' + encodeURIComponent(mensajeColaboradores(activos)), '_blank', 'noopener');
      });
      alClic(el, 'imprimir', () => imprimirResumen(activos, periodoTexto));
    }];
  }

  // ---------- Congregación: un solo banco con todas las personas de la iglesia ----------
  // Edad aproximada por rangos: nunca se guarda la fecha de nacimiento
  const EDADES = [['0-5', '0 a 5 años'], ['6-11', '6 a 11 años'], ['12-17', '12 a 17 años'], ['18-25', '18 a 25 años'], ['26-59', '26 a 59 años'], ['60+', '60 años o más']];
  // Códigos que usa la Secretaría para saber cada cuánto asiste la persona
  const CODIGOS = [['R', 'Asiste regularmente'], ['M', 'Una vez al mes'], ['4', 'Cada cuatro meses'], ['A', 'Una vez al año'], ['P', 'Primera visita'], ['O', 'Otra situación']];
  const CODIGOS_TEXTO = CODIGOS.map(([k, t]) => [k, `${k} · ${t}`]);
  const GRUPOS = [['ninos', '👧', 'Niños'], ['jovenes', '🧑', 'Jóvenes'], ['mujeres', '👩', 'Mujeres adultas'], ['hombres', '👨', 'Hombres adultos']];
  const grupoDe = (p) => {
    if (!p.sexo || !p.edad) return null;
    const i = EDADES.findIndex(([k]) => k === p.edad);
    return i <= 1 ? 'ninos' : i <= 3 ? 'jovenes' : p.sexo === 'F' ? 'mujeres' : 'hombres';
  };
  const textoEdad = (k) => EDADES.find(([x]) => x === k)?.[1] || '';
  const nombreGrupo = (p) => GRUPOS.find(([k]) => k === grupoDe(p))?.[2] || 'Falta completar';
  const textoSexo = (p) => (p.sexo === 'F' ? 'Mujer' : p.sexo === 'M' ? 'Hombre' : 'Falta completar sexo');
  const chipsPersona = (p) => `${p.edad ? `<span class="chip">${esc(textoEdad(p.edad))}</span> ` : ''}${p.codigo ? `<span class="chip verde">Código ${esc(p.codigo)}</span>` : ''}`;
  // Sale de la casa sin salir de la iglesia: pasa a "solo asiste a la iglesia"
  const salirDeCasa = async (id, nombre) => {
    if (!confirm(`¿${nombre} ya no asiste a esta casa?\n\nNo se borra de la iglesia: pasa a "solo asiste a la iglesia" y la Secretaría lo verá en Congregación.`)) return false;
    await api(`integrantes/${id}/salir`, 'POST'); aviso(`${nombre} ya no asiste a esta casa`); return true;
  };
  const lugarDe = (p) => (p.tipo === 'casa' ? p.casa : 'Solo asiste a la iglesia');
  let filtrosCenso = { q: '', lugar: '', codigo: '', edad: '' };

  function resumenCenso(casas, iglesia) {
    const gente = [...casas, ...iglesia], n = {};
    for (const p of gente) { const g = grupoDe(p) || 'sin'; n[g] = (n[g] || 0) + 1; }
    const cifra = (x, t) => `<div class="tarjeta"><div class="cifra color">${x}</div><div class="suave">${t}</div></div>`;
    const cuenta = (f) => gente.filter(f).length;
    return `<div class="rejilla cifras censo">${cifra(gente.length, 'Personas en la iglesia')}${GRUPOS.map(([k, i, t]) => cifra(n[k] || 0, i + ' ' + t)).join('')}</div>
      <div class="rejilla cifras censo dos-cifras">${cifra(casas.length, '🏠 Van a una Casa de Comunión')}${cifra(iglesia.length, '⛪ Solo asisten a la iglesia')}</div>
      ${n.sin ? `<p class="suave">${n.sin === 1 ? 'A 1 persona le falta' : `A ${n.sin} personas les falta`} el sexo o la edad: ya ${n.sin === 1 ? 'cuenta' : 'cuentan'} en el total, pero todavía no en los grupos.</p>` : ''}
      <p class="suave">Niños: 0 a 11 años. Jóvenes: 12 a 25. Adultos: 26 en adelante.</p>
      <div class="graficos">
        <section class="tarjeta"><h3>Por edad</h3>${barras(EDADES.map(([k, t]) => [t, cuenta((p) => p.edad === k)]), gente.length)}</section>
        <section class="tarjeta"><h3>Por código de asistencia</h3>${barras([...CODIGOS_TEXTO.map(([k, t]) => [t, cuenta((p) => p.codigo === k)]), ['Sin clasificar', cuenta((p) => !p.codigo), 'alerta']], gente.length)}</section>
      </div>`;
  }
  const opcionesCenso = (lista, actual, vacia) => `<option value="">${vacia}</option>${lista.map(([k, t]) => `<option value="${esc(k)}" ${k === actual ? 'selected' : ''}>${esc(t)}</option>`).join('')}`;

  async function vistaCongregacion() {
    const { casas, iglesia: todos, casasLista = [] } = await api('censo');
    const todo = veTodo();
    casas.forEach((p) => (p.tipo = 'casa'));
    todos.forEach((p) => (p.tipo = 'iglesia'));
    const iglesia = todos.filter((p) => p.revisado), porRevisar = todos.filter((p) => !p.revisado);
    const banco = [...casas, ...iglesia].sort((a, b) => !!grupoDe(a) - !!grupoDe(b) || a.nombre.localeCompare(b.nombre, 'es'));
    const porNombre = new Map(banco.map((p) => [p.id, p]));
    const textoFaltan = () => {
      const faltan = banco.filter((p) => !grupoDe(p)).length, sinCodigo = banco.filter((p) => !p.codigo).length;
      if (!banco.length) return '';
      return [faltan ? `Faltan ${faltan} por completar (sexo o edad).` : '✅ Todos tienen sexo y edad.', sinCodigo ? `${sinCodigo} sin clasificar.` : '✅ Todos están clasificados.'].join(' ');
    };
    // ¿Ya está en una casa? Se comparan nombre (sin importar orden, tildes ni si falta un apellido), teléfono y edad aproximada
    const PARTICULAS = ['de', 'del', 'la', 'las', 'los', 'y', 'e'];
    const palabras = (t) => llano(t).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !PARTICULAS.includes(w));
    const tel8 = (t) => { const n = String(t || '').replace(/\D/g, ''); return n.length >= 8 ? n.slice(-8) : ''; };
    const rango = (p) => EDADES.findIndex(([k]) => k === p.edad);
    // 0 = no se parecen, 1 = posible, 2 = muy probable
    const semejanza = (a, b) => {
      const A = palabras(a.nombre), B = palabras(b.nombre), [corto, largo] = A.length <= B.length ? [A, B] : [B, A];
      if (!corto.length || !corto.every((w) => largo.includes(w)) || (corto.length < 2 && A.length !== B.length)) return 0;
      // Mismo nombre pero edades muy distintas: casi seguro padre e hijo, no la misma persona
      const dif = rango(a) >= 0 && rango(b) >= 0 ? Math.abs(rango(a) - rango(b)) : null;
      if (dif !== null && dif > 1) return 0;
      return (tel8(a.telefono) && tel8(a.telefono) === tel8(b.telefono)) || (corto.length === largo.length && dif === 0) ? 2 : 1;
    };
    // La coincidencia más fuerte: primero entre las casas y, si se pide, entre lo que ya llegó al censo
    const parecida = (p, conCenso = true) => {
      let mejor = null;
      for (const x of [...casas, ...(conCenso ? todos.filter((t) => t.id !== p.id) : [])]) {
        const n = semejanza(p, x);
        if (n && (!mejor || n > mejor.nivel)) mejor = { nivel: n, quien: x, donde: x.tipo };
      }
      if (!mejor) return null;
      const lugar = mejor.donde === 'casa' ? 'de ' + mejor.quien.casa : 'ya anotada en el censo';
      return { ...mejor, texto: `${mejor.nivel === 2 ? 'Muy probable' : 'Posible'}: ${mejor.donde === 'casa' ? 'es' : 'repetida con'} ${mejor.quien.nombre}, ${lugar}` };
    };
    const etiqueta = (p, conCenso = true) => { const c = parecida(p, conCenso); return c ? `<span class="chip ${c.nivel === 2 ? 'rojo' : 'oro'}">${esc(c.texto)}</span>` : ''; };
    const editar = (p = {}) => ventana(p.id ? 'Editar persona' : 'Agregar persona que solo asiste a la iglesia',
      campo('nombre', 'Nombre completo', p.nombre, 'required')
      + lista('sexo', '¿Mujer u hombre?', [['', 'Elija…'], ['F', 'Mujer'], ['M', 'Hombre']], p.sexo)
      + lista('edad', 'Edad aproximada', [['', 'Elija…'], ...EDADES], p.edad)
      + lista('codigo', 'Código de asistencia', [['', 'Sin clasificar'], ...CODIGOS_TEXTO], p.codigo)
      + campo('telefono', 'Teléfono (opcional)', p.telefono, 'type="tel"')
      + (p.id && !p.revisado ? '<p class="suave" style="margin-top:12px">Al guardar queda aprobada y empieza a contar.</p>' : ''),
      (d) => api('censo/' + (p.id || 'nueva'), 'POST', d));
    const bandeja = !porRevisar.length ? '' : `<h2 style="margin:28px 0 6px">Llegaron por el formulario (${porRevisar.length} por revisar)</h2>
      <p class="suave" style="margin-bottom:12px">No cuentan hasta que las apruebe.</p>
      <div class="filas" data-corta="8" data-lista="censo-revisar">${porRevisar.map((p) => `<div class="fila"><div><b>${esc(p.nombre)}</b> ${etiqueta(p)}
        <div class="suave">${textoSexo(p)} · ${textoEdad(p.edad) || 'Falta completar edad'} · ${esc(p.telefono)}</div></div>
        ${parecida(p)?.donde === 'casa' ? `<button class="boton chico lleno" data-fusionar="${p.id}|${parecida(p).quien.id}">Es la misma persona</button>` : ''}
        <button class="boton chico ${parecida(p) ? '' : 'lleno'}" data-aprobar="${p.id}">Aprobar</button><button class="boton chico" data-editar="${p.id}">Editar</button><button class="boton chico" data-eliminar="${p.id}">${parecida(p)?.donde === 'iglesia' ? 'Quitar repetida' : 'Eliminar'}</button></div>`).join('')}</div>
      ${porRevisar.filter((p) => !parecida(p)).length > 1 ? '<div class="acciones"><button class="boton" data-todas="1">Aprobar todas las que no parecen repetidas</button></div>' : ''}`;
    // Quienes ya aparecen en una casa (por ejemplo, su guía los agregó después de que se anotaron como oyentes)
    const yaEnCasa = iglesia.filter((p) => parecida(p, false)?.nivel === 2);
    const filaBanco = (p) => `<div class="fila censo-fila" data-persona="${p.id}">
      <div><b>${esc(p.nombre)}</b><div class="suave">${p.tipo === 'casa' && permitida('casas') ? `<button type="button" class="enlace" data-vercasa="${esc(p.casa)}" title="Abrir esta casa">${esc(p.casa)}</button>` : `<span>${esc(lugarDe(p))}</span>`}<span data-clasifico>${p.codigo && p.codigo_por ? ' · Clasificó: ' + esc(p.codigo_por) : ''}</span></div>${p.tipo === 'iglesia' ? etiqueta(p, false) : ''}</div>
      <select data-k="sexo" aria-label="¿Mujer u hombre?">${opcionesCenso([['F', 'Mujer'], ['M', 'Hombre']], p.sexo, 'Sexo')}</select>
      <select data-k="edad" aria-label="Edad aproximada">${opcionesCenso(EDADES, p.edad, 'Edad')}</select>
      <select data-k="codigo" aria-label="Código de asistencia">${opcionesCenso(CODIGOS_TEXTO, p.codigo, 'Sin clasificar')}</select>
      <span class="chip ${grupoDe(p) ? 'verde' : 'oro'}" data-grupo>${nombreGrupo(p)}</span>
      ${p.tipo === 'iglesia' && todo ? `<div class="censo-acciones">${parecida(p, false) ? `<button class="boton chico lleno" data-fusionar="${p.id}|${parecida(p, false).quien.id}">Es la misma persona</button>` : ''}
        ${contactar(p, 'Nos alegra que nos acompañe en la iglesia. ¿Le gustaría conocer una Casa de Comunión?')}<button class="boton chico" data-editar="${p.id}">Editar</button>${casasLista.length ? `<button class="boton chico" data-asignar="${p.id}">Asignar a una casa</button>` : ''}<button class="boton chico" data-eliminar="${p.id}">Eliminar</button></div>` : ''}</div>`;
    const lugares = [...new Map(casas.map((p) => [p.casa_id, p.casa])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'));
    const bancoHtml = `<h2 style="margin:28px 0 6px">${todo ? 'Banco de personas' : 'Personas de su Casa de Comunión'}</h2>
      ${banco.length ? `<p class="suave"><b data-faltan>${textoFaltan()}</b> Elija mujer u hombre, la edad aproximada y el código. Todo se guarda solo.</p>
        ${yaEnCasa.length ? `<p class="suave" style="margin-top:8px">⚠️ ${yaEnCasa.length === 1 ? '1 persona parece' : yaEnCasa.length + ' personas parecen'} estar ya en una Casa de Comunión. Búsquela abajo y únala para que no se cuente dos veces.</p>` : ''}
        <div class="censo-filtros">
          <input type="search" data-f="q" placeholder="Buscar persona" aria-label="Buscar" value="${esc(filtrosCenso.q)}">
          <select data-f="lugar" aria-label="Lugar"><option value="">Todos los lugares</option>${todo ? '<option value="_iglesia">Solo asisten a la iglesia</option>' : ''}${lugares.map(([id, t]) => `<option value="${esc(id)}">${esc(t)}</option>`).join('')}</select>
          <select data-f="codigo" aria-label="Código"><option value="">Todos los códigos</option><option value="_">Sin clasificar</option>${CODIGOS_TEXTO.map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join('')}</select>
          <select data-f="edad" aria-label="Edad"><option value="">Todas las edades</option>${EDADES.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
        </div>
        <p class="suave" data-cuenta></p>
        <div class="filas" data-corta="15" data-lista="censo-banco">${banco.map(filaBanco).join('')}</div>`
      : vacio(todo ? 'Todavía no hay personas. Muestre el código QR un domingo o agregue personas.' : 'No tiene integrantes en su casa todavía. Agréguelos en la sección Registro.')}`;
    return [`${cabeza('Congregación', todo ? '<a class="boton" href="/censo-qr" target="_blank" rel="noopener">Código QR</a><button class="boton" data-imprimir="1">Imprimir / PDF</button><button class="boton lleno" data-nueva="1">Agregar persona</button>' : '')}
      ${todo ? `<div data-resumen>${resumenCenso(casas, iglesia)}</div>` : ''}${todo ? bandeja : ''}${bancoHtml}`,
    (el) => {
      const caja = $('[data-lista=censo-banco]', el);
      // Buscar y filtrar a la vez. Lo que se edita no desaparece al instante: el filtro se aplica al cambiarlo
      const filtrar = () => {
        const palabras = llano(filtrosCenso.q).split(/\s+/).filter(Boolean);
        let vistas = 0;
        for (const f of $$('[data-persona]', caja)) {
          const p = porNombre.get(f.dataset.persona), x = filtrosCenso;
          const ok = (!x.lugar || x.lugar === (p.tipo === 'casa' ? p.casa_id : '_iglesia')) && (!x.codigo || (x.codigo === '_' ? !p.codigo : x.codigo === p.codigo))
            && (!x.edad || x.edad === p.edad) && palabras.every((w) => llano(`${p.nombre} ${p.telefono || ''} ${lugarDe(p)}`).includes(w));
          f.hidden = !ok; if (ok) vistas++;
        }
        caja.classList.toggle('buscando', !!(filtrosCenso.q || filtrosCenso.lugar || filtrosCenso.codigo || filtrosCenso.edad));
        $('[data-cuenta]', el).textContent = vistas === banco.length ? `${banco.length} ${banco.length === 1 ? 'persona' : 'personas'}` : `Mostrando ${vistas} de ${banco.length}`;
      };
      if (caja) {
        for (const c of $$('[data-f]', el)) {
          c.value = filtrosCenso[c.dataset.f] || '';
          if (c.value !== (filtrosCenso[c.dataset.f] || '')) { c.value = ''; filtrosCenso[c.dataset.f] = ''; }
          c.oninput = c.onchange = () => { filtrosCenso[c.dataset.f] = c.value; filtrar(); };
        }
        filtrar();
        // Cada cambio se guarda por separado y en orden, sin redibujar para no interrumpir a quien va llenando la lista
        let cola = Promise.resolve();
        $$('[data-persona]', caja).forEach((f) => {
          const p = porNombre.get(f.dataset.persona);
          $$('select[data-k]', f).forEach((sel) => {
            sel.onchange = () => {
              const k = sel.dataset.k, valor = sel.value;
              if (k !== 'codigo' && !valor) { sel.value = p[k] || ''; return; }
              cola = cola.then(() => api(`censo/${p.id}/ficha`, 'POST', { tipo: p.tipo, [k]: valor })).then((r) => {
                p[k] = valor || null;
                if (k === 'codigo') p.codigo_por = r.por;
                const chip = $('[data-grupo]', f); chip.className = 'chip ' + (grupoDe(p) ? 'verde' : 'oro'); chip.textContent = nombreGrupo(p);
                $('[data-clasifico]', f).textContent = p.codigo && p.codigo_por ? ' · Clasificó: ' + p.codigo_por : '';
                $('[data-faltan]', el).textContent = textoFaltan();
                if (todo) $('[data-resumen]', el).innerHTML = resumenCenso(casas, iglesia);
              }).catch((e) => { sel.value = p[k] || ''; aviso('No se guardó: ' + e.message); });
            };
          });
        });
      }
      alClic(el, 'nueva', () => editar());
      alClic(el, 'editar', (id) => editar(todos.find((p) => p.id === id)));
      alClic(el, 'vercasa', (nombre) => { buscado.casas = nombre; if (location.hash === '#casas') pintar(); else location.hash = '#casas'; });
      alClic(el, 'asignar', (id) => {
        const p = todos.find((x) => x.id === id), m = $('#modal');
        m.innerHTML = `<div role="dialog" aria-modal="true" aria-label="Asignar a una casa"><h2>Asignar a una casa</h2><form>
          <p><b>${esc(p.nombre)}</b> pasará a ser integrante de esa casa. Conserva su sexo, edad y código.</p>
          ${lista('casa_id', 'Casa de Comunión', [['', 'Elija una casa…'], ...casasLista.map((c) => [c.id, c.nombre])])}
          <div class="acciones"><button type="button" class="boton" data-cerrar>Cancelar</button><button class="boton lleno">Confirmar</button></div></form></div>`;
        m.hidden = false;
        $('[data-cerrar]', m).onclick = cerrar;
        const form = $('form', m);
        form.onsubmit = intentar(async (e) => {
          e.preventDefault();
          const casa = form.casa_id.value;
          if (!casa) throw new Error('Elija una casa.');
          const b = $('.lleno', form); b.disabled = true;
          try { await api(`censo/${id}/asignar`, 'POST', { casa_id: casa }); } finally { b.disabled = false; }
          cerrar(); aviso(`${p.nombre} ahora es integrante de ${casasLista.find((c) => c.id === casa)?.nombre || 'la casa'}`); await pintar();
        });
      });
      alClic(el, 'aprobar', async (id) => { await api('censo/aprobar', 'POST', { ids: [id] }); aviso('Aprobada'); await pintar(); });
      alClic(el, 'todas', async () => {
        const ids = porRevisar.filter((p) => !parecida(p)).map((p) => p.id);
        if (!confirm(`¿Aprobar ${ids.length} personas? Empezarán a contar en el censo.`)) return;
        await api('censo/aprobar', 'POST', { ids }); aviso('Aprobadas'); await pintar();
      });
      alClic(el, 'fusionar', async (v) => {
        const [id, integrante] = v.split('|'), c = casas.find((x) => x.id === integrante);
        if (!confirm(`¿${todos.find((p) => p.id === id).nombre} es la misma persona que ${c.nombre}, de ${c.casa}? Se quita del censo de oyentes y se completan sus datos en la casa. No se puede deshacer.`)) return;
        await api(`censo/${id}/fusionar`, 'POST', { integrante_id: integrante }); aviso('Unidas en una sola persona'); await pintar();
      });
      alClic(el, 'eliminar', async (id) => {
        if (!confirm(`¿Eliminar a ${todos.find((p) => p.id === id).nombre} del censo? No se puede deshacer.`)) return;
        await api('censo/' + id, 'DELETE'); aviso('Eliminada'); await pintar();
      });
      alClic(el, 'imprimir', () => {
        // Solo cifras: la hoja impresa no lleva nombres
        const tabla = (titulo, columnas, filas) => `<h2>${titulo}</h2><table><tr><th></th>${columnas.map(([t]) => `<th>${t}</th>`).join('')}<th>Total</th></tr>
          ${filas.map(([t, gente]) => `<tr><td>${esc(t)}</td>${columnas.map(([, f]) => `<td>${gente.filter(f).length}</td>`).join('')}<td><b>${gente.length}</b></td></tr>`).join('')}</table>`;
        const nombres = [...new Set(casas.map((p) => p.casa))].sort((a, b) => a.localeCompare(b, 'es'));
        const filas = [...nombres.map((c) => [c, casas.filter((p) => p.casa === c)]), ['Solo asisten a la iglesia', iglesia], ['TOTAL', [...casas, ...iglesia]]];
        $('#hoja').innerHTML = `<div class="vertical"><h1>CENSO DE LA IGLESIA CASA DE COMUNIÓN</h1><p>Generado el ${fecha(iso())}</p>
          ${tabla('Por grupo', [...GRUPOS.map(([k, , t]) => [t, (p) => grupoDe(p) === k]), ['Sin completar', (p) => !grupoDe(p)]], filas)}
          ${tabla('Por edad', EDADES.map(([k, t]) => [t, (p) => p.edad === k]), filas)}
          ${tabla('Por código de asistencia', [...CODIGOS_TEXTO.map(([k, t]) => [t, (p) => p.codigo === k]), ['Sin clasificar', (p) => !p.codigo]], filas)}</div>`;
        print();
      });
    }];
  }

  // ---------- Mensajes y avisos ----------
  // Se consultan al arrancar, al abrir la vista y tras enviar o leer; sin temporizador para no renovar la sesión por inactividad
  let buzon = { recibidos: [], enviados: [], sinLeer: 0 }, pestanaMsg = 'recibidos', msgElegido = null;
  const cuandoMsg = (t) => new Date(t).toLocaleString('es-CR', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const conSaltos = (t) => esc(t).replace(/\n/g, '<br>');

  // ---- Texto con formato: saneador de lista blanca (mismo criterio que el servidor) ----
  const TAGS_OK = new Set(['P', 'DIV', 'BR', 'SPAN', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'UL', 'OL', 'LI', 'H2', 'H3', 'BLOCKQUOTE', 'A']);
  const TAGS_FUERA = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT', 'SVG', 'MATH', 'HEAD', 'TITLE']);
  const TAMANOS = [12, 14, 16, 18, 20, 24, 28, 32, 36];
  const aHex = (c) => {
    c = String(c || '').trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(c)) return c;
    if (/^#[0-9a-f]{3}$/.test(c)) return '#' + [...c.slice(1)].map((x) => x + x).join('');
    const m = c.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/);
    return m ? '#' + [m[1], m[2], m[3]].map((x) => Math.min(255, +x).toString(16).padStart(2, '0')).join('') : '';
  };
  const estiloLimpio = (n, tam, color) => {
    const s = n.style || {}, p = [];
    if (['left', 'center', 'right', 'justify'].includes(s.textAlign)) p.push('text-align:' + s.textAlign);
    const px = tam || (/^(\d+)px$/.test(s.fontSize || '') ? +RegExp.$1 : 0);
    if (TAMANOS.includes(px)) p.push('font-size:' + px + 'px');
    const col = aHex(color || s.color);
    if (col) p.push('color:' + col);
    if (/^(bold|[6-9]00)$/.test(s.fontWeight || '')) p.push('font-weight:bold');
    if (s.fontStyle === 'italic') p.push('font-style:italic');
    const dec = (s.textDecorationLine || s.textDecoration || '');
    if (/underline/.test(dec)) p.push('text-decoration:underline');
    else if (/line-through/.test(dec)) p.push('text-decoration:line-through');
    return p.join(';');
  };
  const enlaceSeguro = (h) => {
    h = String(h || '').trim();
    if (/^www\./i.test(h)) h = 'https://' + h;
    return /^(https?:\/\/|mailto:|tel:)[^\s"<>]+$/i.test(h) ? h : '';
  };
  // Devuelve un nodo <div> con el contenido ya depurado
  function sanearNodo(html, paraVer) {
    const doc = new DOMParser().parseFromString('<!doctype html><body>' + html, 'text/html');
    const salida = document.createElement('div');
    const copiar = (de, a) => {
      for (const n of de.childNodes) {
        if (n.nodeType === 3) { a.append(document.createTextNode(n.nodeValue)); continue; }
        if (n.nodeType !== 1) continue;
        const t = n.tagName.toUpperCase();
        if (TAGS_FUERA.has(t)) continue;
        if (t === 'FONT') {
          const e = document.createElement('span'), est = estiloLimpio(n, 0, n.getAttribute('color'));
          if (est) e.setAttribute('style', est);
          copiar(n, e); a.append(e);
        } else if (TAGS_OK.has(t)) {
          const e = document.createElement(t.toLowerCase()), est = t === 'BR' ? '' : estiloLimpio(n);
          if (est) e.setAttribute('style', est);
          if (t === 'A') {
            const h = enlaceSeguro(n.getAttribute('href'));
            if (!h) { copiar(n, a); continue; }
            e.setAttribute('href', h);
            if (paraVer) { e.target = '_blank'; e.rel = 'noopener noreferrer'; }
          }
          if (t !== 'BR') copiar(n, e);
          a.append(e);
        } else copiar(n, a);
      }
    };
    copiar(doc.body, salida);
    return salida;
  }
  const sanear = (html, paraVer) => sanearNodo(html, paraVer).innerHTML;
  // Muestra el texto de un mensaje o aviso según su formato (0 = texto plano, 1 = HTML saneado)
  const textoVisible = (texto, formato) => (Number(formato) === 1 ? sanear(texto, true) : conSaltos(texto));
  // Texto sin formato (para extractos y citas)
  const soloTexto = (texto, formato) => {
    if (Number(formato) !== 1) return String(texto ?? '');
    const d = sanearNodo(String(texto ?? ''));
    d.querySelectorAll('br,p,div,li,h2,h3,blockquote').forEach((x) => x.append(' '));
    return d.textContent.replace(/\s+/g, ' ').trim();
  };

  // ---- Editor de texto enriquecido ----
  const ICONO_ALINEAR = (l) => `<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="currentColor">${l.map(([x, w], i) => `<rect x="${x}" y="${3 + i * 4.5}" width="${w}" height="2" rx="1"/>`).join('')}</svg>`;
  const PALETA = ['#e5484d', '#f76b15', '#c98a00', '#2fa36b', '#12a5b3', '#3b82f6', '#8b5cf6', '#e0489a', '#8a8f9e'];
  const BOTONES_RICO = [
    ['negrita', 'bold', '<b>N</b>', 'Negrita (Ctrl+B)'], ['cursiva', 'italic', '<i>K</i>', 'Cursiva (Ctrl+I)'],
    ['subrayado', 'underline', '<u>S</u>', 'Subrayado (Ctrl+U)'], ['tachado', 'strikeThrough', '<s>T</s>', 'Tachado'], '|',
    ['izquierda', 'justifyLeft', ICONO_ALINEAR([[2, 16], [2, 10], [2, 16], [2, 12]]), 'Alinear a la izquierda'],
    ['centro', 'justifyCenter', ICONO_ALINEAR([[2, 16], [5, 10], [2, 16], [4, 12]]), 'Centrar'],
    ['derecha', 'justifyRight', ICONO_ALINEAR([[2, 16], [8, 10], [2, 16], [6, 12]]), 'Alinear a la derecha'],
    ['justificado', 'justifyFull', ICONO_ALINEAR([[2, 16], [2, 16], [2, 16], [2, 16]]), 'Justificar'], '|',
    ['tamano'], ['color'], '|',
    ['titulo', 'h2', 'Título', 'Título grande'], ['subtitulo', 'h3', 'Subtítulo', 'Subtítulo'], ['cita', 'blockquote', '❝', 'Cita'],
    ['viñetas', 'insertUnorderedList', '• Lista', 'Lista con viñetas'], ['numeros', 'insertOrderedList', '1. Lista', 'Lista numerada'], '|',
    ['enlace', 'link', '🔗', 'Insertar enlace'], ['deshacer', 'undo', '↶', 'Deshacer'], ['rehacer', 'redo', '↷', 'Rehacer'], ['limpiar', 'limpiar', 'Quitar formato', 'Quitar formato de la selección']
  ];
  let idRico = 0;
  function editorRico({ max = 2000, valorInicial = '', etiqueta = 'Mensaje', ayuda = 'Escriba aquí', alto = '' } = {}) {
    const id = ++idRico, caja = document.createElement('div');
    caja.className = 'rico' + (alto ? ' ' + alto : '');
    caja.innerHTML = `<div class="rico-barra" role="toolbar" aria-label="Formato del texto">${BOTONES_RICO.map((b) => {
      if (b === '|') return '<span class="rico-sep" aria-hidden="true"></span>';
      if (b[0] === 'tamano') return `<select class="rico-tam" data-r="tamano" aria-label="Tamaño de letra" title="Tamaño de letra"><option value="">Tamaño</option>${TAMANOS.map((t) => `<option value="${t}">${t} px</option>`).join('')}</select>`;
      if (b[0] === 'color') return `<span class="rico-color"><button type="button" class="rico-b" data-r="color" aria-label="Color del texto" aria-haspopup="true" aria-expanded="false" title="Color del texto"><b>A</b><i class="rico-muestra"></i></button>
        <span class="rico-paleta" hidden>${PALETA.map((c) => `<button type="button" class="rico-sw" data-color="${c}" style="background:${c}" aria-label="Color ${c}"></button>`).join('')}<label class="rico-otro" title="Otro color">+<input type="color" value="#3b82f6" aria-label="Elegir otro color"></label></span></span>`;
      return `<button type="button" class="rico-b ${b[1].length > 2 && b[2].length > 3 && !b[2].startsWith('<') ? 'ancho' : ''}" data-r="${b[1]}" aria-label="${esc(b[3])}" title="${esc(b[3])}">${b[2]}</button>`;
    }).join('')}</div>
      <div class="rico-area" id="rico${id}" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${esc(etiqueta)}" data-ph="${esc(ayuda)}" spellcheck="true"></div>
      <div class="suave contador" aria-live="polite">0 / ${max}</div>`;
    const ed = $('.rico-area', caja), cont = $('.contador', caja), barra = $('.rico-barra', caja), paleta = $('.rico-paleta', caja);
    if (valorInicial) ed.innerHTML = sanear(valorInicial);
    let rango = null, tamPend = 0;
    const dentro = () => { const s = getSelection(); return s.rangeCount && ed.contains(s.anchorNode); };
    const guardar = () => { if (dentro()) rango = getSelection().getRangeAt(0).cloneRange(); };
    const restaurar = () => {
      ed.focus();
      if (rango) { const s = getSelection(); s.removeAllRanges(); s.addRange(rango); }
    };
    const largo = () => ed.textContent.length;
    // execCommand deja <font>: se cambia por <span style> con los tamaños y colores permitidos
    const arreglarFuentes = () => {
      $$('font', ed).forEach((f) => {
        const sp = document.createElement('span'), est = estiloLimpio(f, f.getAttribute('size') === '7' ? tamPend : 0, f.getAttribute('color'));
        if (est) sp.setAttribute('style', est);
        while (f.firstChild) sp.append(f.firstChild);
        f.replaceWith(sp);
      });
    };
    const ejecutar = (cmd, valor) => { restaurar(); document.execCommand('styleWithCSS', false, false); document.execCommand(cmd, false, valor); arreglarFuentes(); guardar(); estados(); contar(); };
    function contar() {
      if (!ed.textContent && !ed.querySelector('li,blockquote,h2,h3')) { if (ed.innerHTML) ed.innerHTML = ''; }
      const n = largo();
      cont.textContent = `${n} / ${max}`;
      cont.classList.toggle('excede', n > max);
    }
    function estados() {
      if (!dentro()) return;
      for (const b of $$('[data-r]', barra)) {
        const c = b.dataset.r;
        let on = false;
        try {
          if (['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList', 'justifyLeft', 'justifyCenter', 'justifyRight', 'justifyFull'].includes(c)) on = document.queryCommandState(c);
          else if (['h2', 'h3', 'blockquote'].includes(c)) { let n = getSelection().anchorNode; while (n && n !== ed) { if (n.nodeType === 1 && n.tagName.toLowerCase() === c) { on = true; break; } n = n.parentNode; } }
        } catch { /* comando no disponible */ }
        if (b.matches('button')) b.setAttribute('aria-pressed', on);
      }
      let n = getSelection().anchorNode;
      if (n && n.nodeType === 3) n = n.parentNode;
      const px = n && ed.contains(n) ? Math.round(parseFloat(getComputedStyle(n).fontSize)) : 0;
      $('.rico-tam', barra).value = TAMANOS.includes(px) && n !== ed ? String(px) : '';
    }
    let visto = false;
    const alSeleccionar = () => {
      if (!caja.isConnected) { if (visto) document.removeEventListener('selectionchange', alSeleccionar); return; }
      visto = true;
      if (dentro()) { guardar(); estados(); }
    };
    document.addEventListener('selectionchange', alSeleccionar);
    barra.addEventListener('mousedown', (e) => { if (!e.target.closest('select, input')) e.preventDefault(); });
    barra.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.color) { paleta.hidden = true; $('[data-r=color]', barra).setAttribute('aria-expanded', 'false'); ejecutar('foreColor', b.dataset.color); $('.rico-muestra', barra).style.background = b.dataset.color; return; }
      const c = b.dataset.r;
      if (c === 'color') { paleta.hidden = !paleta.hidden; b.setAttribute('aria-expanded', !paleta.hidden); return; }
      if (['h2', 'h3', 'blockquote'].includes(c)) {
        const activo = b.getAttribute('aria-pressed') === 'true';
        return ejecutar('formatBlock', activo ? 'div' : c);
      }
      if (c === 'link') {
        guardar();
        const url = prompt('Escriba la dirección del enlace (por ejemplo www.ejemplo.com):', 'https://');
        if (url === null) return;
        const h = enlaceSeguro(/^[a-z][a-z0-9+.-]*:/i.test(url.trim()) || /^www\./i.test(url.trim()) ? url : 'https://' + url.trim());
        if (!h) return aviso('Ese enlace no es válido. Use una dirección web, correo o teléfono.');
        restaurar();
        if (rango && rango.collapsed) document.execCommand('insertHTML', false, `<a href="${esc(h)}">${esc(h)}</a>`);
        else document.execCommand('createLink', false, h);
        arreglarFuentes(); guardar(); contar(); return;
      }
      if (c === 'limpiar') {
        restaurar();
        document.execCommand('removeFormat'); document.execCommand('unlink');
        document.execCommand('justifyLeft'); document.execCommand('formatBlock', false, 'div');
        // Los tamaños que quedan como <span style> se desenvuelven dentro de la selección
        const s = getSelection();
        if (s.rangeCount) $$('span[style]', ed).filter((x) => s.getRangeAt(0).intersectsNode(x)).forEach((x) => { while (x.firstChild) x.before(x.firstChild); x.remove(); });
        guardar(); estados(); contar(); return;
      }
      ejecutar(c);
    });
    $('[data-r=tamano]', barra).addEventListener('change', (e) => {
      const t = Number(e.target.value);
      if (!TAMANOS.includes(t)) return;
      tamPend = t; ejecutar('fontSize', '7');
    });
    $('input[type=color]', barra).addEventListener('change', (e) => {
      const c = aHex(e.target.value);
      if (c) { paleta.hidden = true; ejecutar('foreColor', c); $('.rico-muestra', barra).style.background = c; }
    });
    ed.addEventListener('paste', (e) => {
      e.preventDefault();
      const t = (e.clipboardData || window.clipboardData).getData('text/plain');
      if (t) document.execCommand('insertText', false, t);
    });
    ed.addEventListener('input', () => { arreglarFuentes(); contar(); });
    ed.addEventListener('keyup', estados);
    ed.addEventListener('blur', guardar);
    contar();
    return {
      el: caja, area: ed, enfocar: () => ed.focus(),
      obtener() {
        const d = sanearNodo(ed.innerHTML);
        // Quita saltos y bloques vacíos del final
        const vacioFinal = (n) => n && ((n.nodeType === 3 && !n.nodeValue.trim()) || (n.nodeType === 1 && (n.tagName === 'BR' || (['DIV', 'P'].includes(n.tagName) && !n.textContent.trim() && !n.querySelector('li,img')))));
        while (vacioFinal(d.lastChild)) d.lastChild.remove();
        const texto = d.textContent;
        return { html: texto.trim() ? d.innerHTML : '', texto: texto.trim(), largo: texto.length, excede: texto.length > max || d.innerHTML.length > 20000 };
      }
    };
  }
  const marcarSinLeer = (n) => $$('.insignia-msg').forEach((b) => { b.textContent = n > 99 ? '99+' : n; b.hidden = !n; });
  async function revisarMensajes() {
    if (!yo || yo.debeCambiar || !yo.terminos) return;
    try { buzon = await api('mensajes'); marcarSinLeer(buzon.sinLeer); } catch { /* no debe romper el arranque */ }
  }
  async function cargarAvisosPendientes() {
    const caja = $('#pendientes');
    if (!caja || !yo) return;
    try {
      const lista = await api('avisos');
      if (!Array.isArray(lista) || !lista.length) { caja.innerHTML = ''; return; }
      caja.innerHTML = lista.map((a) => `<section class="aviso-tarjeta" aria-label="Aviso">
        <div class="suave">📢 Aviso de ${esc(a.autor || 'la iglesia')}${a.autor_rol ? ' · ' + esc(ROLES[a.autor_rol] || a.autor_rol) : ''} · ${cuandoMsg(a.creado)}</div>
        <h2>${esc(a.titulo)}</h2><div class="texto-rico">${textoVisible(a.texto, a.formato)}</div>
        <button type="button" class="boton lleno" data-enterado="${esc(a.id)}">Enterado</button></section>`).join('');
      alClic(caja, 'enterado', async (id) => {
        await api(`avisos/${id}/enterado`, 'POST', {});
        $$('[data-enterado]', caja).find((b) => b.dataset.enterado === id)?.closest('.aviso-tarjeta')?.remove();
      });
    } catch { /* sin avisos si falla la red */ }
  }

  async function vistaMensajes() {
    const gestion = veTodo();
    if (pestanaMsg === 'avisos' && !gestion) pestanaMsg = 'recibidos';
    const [b, ga] = await Promise.all([api('mensajes'), pestanaMsg === 'avisos' ? api('avisos/gestion') : null]);
    buzon = b; marcarSinLeer(b.sinLeer);
    const tabs = [['recibidos', 'Recibidos' + (b.sinLeer ? ` (${b.sinLeer})` : '')], ['enviados', 'Enviados'], ...(gestion ? [['avisos', 'Avisos']] : [])];
    const pest = `<div class="estados pestanas">${tabs.map(([k, t]) => `<button type="button" data-pestana="${k}" aria-pressed="${k === pestanaMsg}">${esc(t)}</button>`).join('')}</div>`;
    const fila = (m, enviado) => `<button type="button" class="fila msg ${!enviado && !m.leido ? 'sin-leer' : ''}" data-ver="${esc(m.id)}">
      <div><strong>${esc(m.asunto)}</strong><div class="suave">${enviado ? 'Para' : 'De'}: ${esc(m.nombre)} · ${cuandoMsg(m.creado)}</div></div>
      ${enviado ? `<span class="chip ${m.leido ? 'verde' : ''}">${m.leido ? 'Leído' : 'No leído'}</span>` : m.leido ? '' : '<span class="chip oro">Nuevo</span>'}</button>`;
    let cuerpo;
    if (pestanaMsg === 'avisos') {
      const total = (a) => (a.enterados || 0) + (a.faltan || 0);
      cuerpo = `<div class="tarjeta formulario-aviso"><h2>Publicar un aviso</h2>
        <p class="suave">Todas las personas lo verán arriba al entrar a la app, hasta que toquen «Enterado».</p>
        <div class="dos-aviso"><div><label for="av_titulo">Título</label><input id="av_titulo" maxlength="100" autocomplete="off"></div>
        <div><label for="av_vence">Vence (opcional)</label><input id="av_vence" type="date" min="${iso()}"></div></div>
        <label>Texto</label><div id="av_editor"></div>
        <div class="acciones"><button type="button" class="boton lleno" data-publicar="1">Publicar aviso</button></div></div>
        <h2 class="subtitulo">Avisos publicados</h2>
        ${ga.length ? `<div class="filas columnas2" data-corta="8" data-lista="avisosg">${ga.map((a) => `<div class="fila aviso-gestion">
          <div><strong>${esc(a.titulo)}</strong><div class="suave">${esc(a.autor)} · ${cuandoMsg(a.creado)}${/^\d{4}-\d{2}-\d{2}/.test(String(a.vence || '')) ? ' · vence ' + fecha(String(a.vence).slice(0, 10)) : ''}</div>
          <div class="texto-aviso texto-rico">${textoVisible(a.texto, a.formato)}</div></div>
          <span class="chip ${!a.activo || a.vencido ? '' : a.faltan ? 'oro' : 'verde'}">${!a.activo ? 'Retirado' : a.vencido ? 'Vencido' : 'Activo'}</span>
          <span class="chip">${a.enterados || 0} de ${total(a)} enterados${a.faltan ? ` · faltan ${a.faltan}` : ''}</span>
          ${a.activo ? `<button type="button" class="boton chico" data-retirar="${esc(a.id)}">Retirar</button>` : ''}</div>`).join('')}</div>` : vacio('Todavía no ha publicado avisos.')}`;
    } else {
      const l = pestanaMsg === 'enviados' ? b.enviados : b.recibidos;
      cuerpo = l.length ? `<div class="filas" data-corta="12" data-lista="msg-${pestanaMsg}">${l.map((m) => fila(m, pestanaMsg === 'enviados')).join('')}</div>`
        : vacio(pestanaMsg === 'enviados' ? 'Todavía no ha enviado mensajes.' : 'No tiene mensajes.');
    }
    const conPanel = pestanaMsg !== 'avisos';
    if (conPanel) cuerpo = `<div class="correo"><div class="lista-msg">${cuerpo}</div><section class="lectura" id="lectura" aria-label="Lectura del mensaje" aria-live="polite"><div class="vacio">Elija un mensaje de la lista para leerlo aquí.</div></section></div>`;
    return [`<div class="mensajes">${cabeza('Mensajes', '<button type="button" class="boton lleno" data-nuevo="1">✉️ Nuevo mensaje</button>')}${pest}${cuerpo}</div>`, (c) => {
      const lista = () => (pestanaMsg === 'enviados' ? b.enviados : b.recibidos);
      const ancho = () => matchMedia('(min-width: 1000px)').matches;
      const mostrarEn = (m) => {
        const enviado = pestanaMsg === 'enviados';
        $$('[data-ver]', c).forEach((f) => f.classList.toggle('elegida', String(f.dataset.ver) === String(m.id)));
        abrirMensaje(m, enviado, $('#lectura', c), (m2) => {
          const f = $$('[data-ver]', c).find((x) => String(x.dataset.ver) === String(m2.id));
          f?.classList.remove('sin-leer'); $('.chip.oro', f || document.createElement('i'))?.remove();
          const t = $('[data-pestana=recibidos]', c); if (t) t.textContent = 'Recibidos' + (buzon.sinLeer ? ` (${buzon.sinLeer})` : '');
        });
      };
      if (conPanel && ancho() && msgElegido) { const m = lista().find((x) => String(x.id) === String(msgElegido)); if (m) mostrarEn(m); else msgElegido = null; }
      alClic(c, 'pestana', (p) => { pestanaMsg = p; msgElegido = null; return pintar(); });
      alClic(c, 'nuevo', () => nuevoMensaje());
      alClic(c, 'ver', (id) => {
        const m = lista().find((x) => String(x.id) === id);
        if (!m) return;
        msgElegido = id;
        if (ancho()) { mostrarEn(m); $('#lectura', c)?.scrollIntoView?.({ block: 'nearest' }); return; }
        return abrirMensaje(m, pestanaMsg === 'enviados');
      });
      const edAviso = $('#av_editor', c) ? editorRico({ max: 1000, etiqueta: 'Texto del aviso', ayuda: 'Escriba el aviso', alto: 'rico-aviso' }) : null;
      if (edAviso) $('#av_editor', c).replaceWith(edAviso.el);
      alClic(c, 'publicar', async () => {
        const titulo = $('#av_titulo', c).value.trim(), vence = $('#av_vence', c).value, r = edAviso.obtener();
        if (!titulo || !r.texto) throw new Error('Escriba el título y el texto del aviso.');
        if (r.excede) throw new Error('El texto del aviso es demasiado largo (máximo 1000 letras).');
        const texto = r.html;
        await api('avisos', 'POST', vence ? { titulo, texto, vence, html: true } : { titulo, texto, html: true });
        aviso('Aviso publicado'); await pintar();
      });
      alClic(c, 'retirar', async (id) => {
        if (!confirm('¿Retirar este aviso? Dejará de mostrarse a todos.')) return;
        await api('avisos/' + id, 'DELETE'); aviso('Aviso retirado'); await pintar();
      });
    }];
  }

  // Sin panel: se abre en pantalla completa. Con panel (pantallas anchas): se lee a un lado de la lista, como en el correo.
  async function abrirMensaje(m, enviado, panel, alLeer) {
    if (!m) return;
    const cabecera = `<p class="suave">${enviado ? 'Para' : 'De'}: <b>${esc(m.nombre)}</b> · ${esc(ROLES[m.rol] || m.rol || '')} · ${cuandoMsg(m.creado)}</p>
      <div class="cuerpo-msg texto-rico">${textoVisible(m.texto, m.formato)}</div>`;
    let acc;
    if (panel) { panel.innerHTML = `<h2 class="lectura-asunto">${esc(m.asunto)}</h2>${cabecera}<div class="acciones"></div>`; acc = $('.acciones', panel); }
    else { ventana(m.asunto, cabecera); acc = $('#modal .acciones'); }
    const quitar = document.createElement('button');
    quitar.type = 'button'; quitar.className = 'boton'; quitar.textContent = '🗑️ Eliminar';
    quitar.onclick = intentar(async () => {
      if (!confirm('¿Eliminar este mensaje? Solo se borra de su buzón.')) return;
      await api('mensajes/' + m.id, 'DELETE'); if (!panel) cerrar(); msgElegido = null; aviso('Mensaje eliminado'); await pintar();
    });
    acc.prepend(quitar);
    if (!enviado && m.puedeEscribirle) {
      const resp = document.createElement('button');
      resp.type = 'button'; resp.className = 'boton lleno'; resp.textContent = '↩️ Responder';
      resp.onclick = () => {
        if (!panel) cerrar();
        const cita = soloTexto(m.texto, m.formato).slice(0, 600);
        nuevoMensaje({ para: m.usuario_id, asunto: /^re:/i.test(m.asunto) ? m.asunto : ('Re: ' + m.asunto).slice(0, 120), cita: cita ? { nombre: m.nombre, texto: cita } : null });
      };
      acc.append(resp);
    }
    if (!enviado && !m.leido) {
      m.leido = true;
      try { await api(`mensajes/${m.id}/leer`, 'POST', {}); if (panel) { await revisarMensajes(); alLeer?.(m); } else await pintar(); } catch { m.leido = false; }
    }
  }

  async function nuevoMensaje(previo = {}) {
    let gente;
    try { gente = await api('mensajes/destinatarios'); } catch (e) { return aviso(e.message); }
    const todos = veTodo();
    const m = $('#modal');
    m.innerHTML = `<div role="dialog" aria-modal="true" aria-label="Nuevo mensaje"><h2>Nuevo mensaje</h2><form class="form-msg">
      <section class="para"><label for="d_buscar">Para</label>
      <input id="d_buscar" type="search" placeholder="Buscar por nombre" autocomplete="off">
      ${todos ? '<label class="destino todos"><input type="checkbox" id="d_todos"><span><b>Todos</b> (todas las personas de la app)</span></label>' : ''}
      <div class="destinos" id="d_lista">${gente.map((g) => `<label class="destino" data-nombre="${esc(llano(g.nombre))}"><input type="checkbox" value="${esc(g.id)}" ${String(g.id) === String(previo.para) ? 'checked' : ''}><span>${esc(g.nombre)} <span class="suave">· ${esc(ROLES[g.rol] || g.rol)}</span></span></label>`).join('') || vacio('No hay a quién escribir.')}</div>
      <p class="suave" id="d_cuenta"></p></section>
      <label for="d_asunto">Asunto</label><input id="d_asunto" maxlength="120" required autocomplete="off" value="${esc(previo.asunto || '')}">
      <label id="d_etiqueta">Mensaje</label><div id="d_editor" class="rico-hueco"></div>
      <p class="suave">A cada persona le llegará un correo avisándole que tiene un mensaje.</p>
      <p class="error" role="alert"></p>
      <div class="acciones"><button type="button" class="boton" data-cerrar>Cancelar</button><button class="boton lleno">Enviar</button></div></form></div>`;
    m.hidden = false;
    $('[data-cerrar]', m).onclick = cerrar;
    const form = $('form', m), cajas = $$('#d_lista input', m), uno = $('#d_todos', m);
    const resumir = () => {
      const n = cajas.filter((x) => x.checked).length;
      $('#d_cuenta', m).textContent = uno?.checked ? 'Se enviará a todos.' : n ? `${n} seleccionada${n === 1 ? '' : 's'}` : 'Marque al menos una persona.';
      cajas.forEach((x) => (x.disabled = !!uno?.checked));
    };
    cajas.forEach((x) => (x.onchange = resumir));
    if (uno) uno.onchange = resumir;
    resumir();
    $('#d_buscar', m).oninput = (e) => {
      const q = llano(e.target.value).split(/\s+/).filter(Boolean);
      $$('#d_lista .destino', m).forEach((l) => (l.hidden = !q.every((p) => l.dataset.nombre.includes(p))));
    };
    const editor = editorRico({ max: 2000, etiqueta: 'Mensaje', ayuda: 'Escriba su mensaje', alto: 'rico-mensaje',
      valorInicial: previo.cita ? `<p><br></p><blockquote>${esc(previo.cita.nombre)} escribió: ${esc(previo.cita.texto)}</blockquote><p><br></p>` : '' });
    $('#d_editor', m).replaceWith(editor.el);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const boton = $('.lleno', form), err = $('.error', form);
      err.textContent = '';
      const para = uno?.checked ? 'todos' : cajas.filter((x) => x.checked).map((x) => x.value);
      if (para !== 'todos' && !para.length) { err.textContent = 'Elija a quién enviarlo.'; return; }
      const cuerpo = editor.obtener();
      if (!cuerpo.texto) { err.textContent = 'Escriba el mensaje.'; editor.enfocar(); return; }
      if (cuerpo.excede) { err.textContent = 'El mensaje es demasiado largo (máximo 2000 letras).'; return; }
      boton.disabled = true;
      try {
        const r = await api('mensajes', 'POST', { para, asunto: $('#d_asunto', m).value.trim(), texto: cuerpo.html, html: true });
        cerrar();
        const n = r.enviados ?? (para === 'todos' ? gente.length : para.length);
        aviso(`Mensaje enviado a ${n} persona${n === 1 ? '' : 's'}. Le llegará un correo avisándole.`);
        pestanaMsg = 'enviados';
        await revisarMensajes(); await pintar();
      } catch (x) { err.textContent = x.message; boton.disabled = false; }
    };
    if (previo.cita) { editor.enfocar(); getSelection().collapse(editor.area, 0); } else $('#d_asunto', m).focus();
  }

  let casaSupervisada = '';
  const PINTORES = {
    congregacion: vistaCongregacion,
    mensajes: vistaMensajes,
    colaboradores: () => (eventoAbierto ? vistaEvento() : pestana === 'banco' ? vistaBanco() : vistaEventos()),
    async avisos() {
      const { notificaciones, sinLeer } = await api('notificaciones');
      contar(sinLeer);
      const cuando = (t) => new Date(t).toLocaleString('es-CR', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
      const html = cabeza('Notificaciones', sinLeer ? '<button class="boton" data-leidas="1">Marcar todas como leídas</button>' : '')
        + (notificaciones.length ? `<div class="filas columnas2" data-corta="6" data-lista="avisos">${notificaciones.map((n) => ficha(
            `data-aviso="${esc(n.id)}"`,
            `<strong>${esc(n.asunto)}</strong><div class="suave">${cuando(n.creado)}</div>`,
            n.leida ? '' : '<span class="chip oro">Nueva</span>',
            `<div class="suave">${esc(n.texto).replace(/\n/g, '<br>')}</div>${VISTAS[n.vista] ? `<button class="boton chico" data-nota="${esc(n.id)}">Ir a verlo</button>` : ''}`)).join('')}</div>`
          : vacio('Todavía no tiene notificaciones.'));
      return [html, (c) => {
        alClic(c, 'leidas', async () => { await api('notificaciones', 'POST', {}); await pintar(); });
        // Al abrir una notificación queda como leída
        $$('[data-aviso]', c).forEach((d) => (d.ontoggle = intentar(async () => {
          const n = notificaciones.find((x) => x.id === d.dataset.aviso);
          if (!d.open || n.leida) return;
          n.leida = 1;
          $('summary .chip', d)?.remove();
          await api('notificaciones/' + n.id, 'POST', {});
          contar((await api('notificaciones')).sinLeer);
        })));
        alClic(c, 'nota', async (id) => {
          await api('notificaciones/' + id, 'POST', {});
          const destino = notificaciones.find((n) => n.id === id).vista;
          if (VISTAS[destino]) location.hash = permitida(destino) ? destino : 'registro';
        });
      }];
    },
    async inicio() {
      const [casas, personas, reportes, ausentes] = await Promise.all([api('casas'), api('personas'), api('reportes'), api('inasistencias')]);
      const semana = mas(iso(), -6);
      const recientes = reportes.filter((r) => r.fecha >= semana);
      const activas = casas.filter((c) => c.activa);
      const pendientes = activas.filter((c) => !recientes.some((r) => r.casa_id === c.id));
      const sinVisita = (p) => p.creado && !p.contacto && Date.now() > p.creado + 48 * 36e5;
      const vencidas = personas.filter((p) => p.estado === 'seguimiento' && (p.fecha_limite < iso() || sinVisita(p)));
      const cifra = (n, t) => `<div class="tarjeta"><div class="cifra color">${n}</div><div class="suave">${t}</div></div>`;
      const resumen = veTodo();
      const n = Math.floor(new Date().getMonth() / 4);
      // El cuatrimestre en curso y, desde 45 días antes de que termine, también el siguiente (el que ya abre Registro)
      const anio = new Date().getFullYear(), actual = anio * 3 + n;
      const cerca = new Date(anio, n * 4 + 4, 1) - new Date() < 45 * 864e5;
      const periodos = resumen ? await Promise.all((cerca ? [actual, actual + 1] : [actual]).map(async (t) => {
        const p = { anio: Math.floor(t / 3), n: t % 3 };
        return { ...p, filas: await api(`registros?anio=${p.anio}&cuatri=${p.n}`) };
      })) : [];
      const panel = resumen ? estadisticas(personas, reportes, periodos) : '';
      return [`${cabeza('Hola, <span class="color">' + esc(yo.nombre.split(' ')[0]) + '</span>', resumen
        ? `<button class="boton" data-rango="cuatri" aria-pressed="${rangoStats === 'cuatri'}">Este cuatrimestre</button>
          <button class="boton" data-rango="todo" aria-pressed="${rangoStats === 'todo'}">Todo</button>
          <button class="boton" data-imprimir="1">Imprimir / PDF</button>
          ${yo.rol === 'gestor' ? '' : '<button class="boton" data-respaldo="1">Descargar respaldo</button>'}` : '')}
        <div class="rejilla resumen-inicio">${cifra(activas.length, 'Casas de Comunión')}${cifra(recientes.length, 'Reportes en los últimos 7 días')}
          ${cifra(personas.filter((p) => p.estado === 'seguimiento').length, 'Personas en seguimiento')}</div>
        <h2 style="margin:28px 0 12px">Reportes pendientes</h2>
        <div class="filas columnas2" data-corta="4" data-lista="pendientes">${pendientes.map((c) => `<div class="fila"><div><b>${esc(c.nombre)}</b><div class="suave">${esc(c.guia || 'Sin guía')}</div></div>
          ${c.reporta ? `<button class="boton chico lleno" data-reportar="${c.id}">Hacer reporte</button>` : '<span class="chip oro">Pendiente</span>'}</div>`).join('') || vacio('No hay reportes pendientes.')}</div>
        <h2 style="margin:28px 0 12px">No están llegando</h2>
        <div class="filas columnas2" data-corta="4" data-lista="ausentes">${ausentes.map((i) => `<div class="fila"><div><b>${esc(i.nombre)}</b>
          <div class="suave">${esc(i.casa)} · ${i.faltas} reuniones seguidas, desde ${fecha(i.desde)}${i.justificadas ? ` · ${i.justificadas} ${i.justificadas === 1 ? 'justificada' : 'justificadas'}` : ''}</div></div>
          ${contactar(i, 'Le hemos extrañado en la casa de comunión. ¿Cómo está?')}</div>`).join('') || vacio('Nadie ha faltado 3 reuniones seguidas.')}</div>
        <h2 style="margin:28px 0 12px">Seguimientos vencidos</h2>
        <div class="filas columnas2" data-corta="4" data-lista="vencidas">${vencidas.map((p) => `<a class="fila" href="#personas" style="color:inherit;text-decoration:none"><div><b>${esc(p.nombre)}</b>
          <div class="suave">${esc([p.guia, p.guia2].filter(Boolean).join(' y ') || 'Sin guía')} · ${sinVisita(p) ? 'sin primera visita en 48 horas' : 'venció ' + fecha(p.fecha_limite)}</div></div><span class="chip rojo">Vencido</span></a>`).join('') || vacio('Ningún seguimiento vencido.')}</div>
        ${panel ? `<details class="estadisticas" ${matchMedia('(min-width: 861px)').matches ? 'open' : ''}><summary class="boton">Estadísticas y gráficos</summary>${panel}</details>` : ''}`,
      (c) => {
        alClic(c, 'reportar', (id) => { casaElegida = id; fechaElegida = iso(); location.hash = 'reportes'; });
        alClic(c, 'rango', (r) => { rangoStats = r; return pintar(); });
        alClic(c, 'respaldo', descargarRespaldo);
        alClic(c, 'periodo', (v) => { const [anio, n] = v.split('|').map(Number); periodo = { anio, n }; location.hash = 'registro'; });
        alClic(c, 'imprimir', () => {
          $('#hoja').innerHTML = `<div class="vertical informe"><h1>ESTADÍSTICAS DE RED DE VIDA</h1>
            <p>${rangoStats === 'cuatri' ? `${NOMBRES_CUATRI[n]} ${new Date().getFullYear()}` : 'Todo el historial'} · generado el ${fecha(iso())}</p>${panel}</div>`;
          print();
        });
      }];
    },

    async casas() {
      const [casas, equipo] = await Promise.all([api('casas'), api('equipo')]);
      const personas = (vacia) => [['', vacia], ...equipo.map((u) => [u.id, `${u.nombre} (${ROLES[u.rol]})`])];
      const editar = (c = {}) => ventana(c.id ? 'Editar casa' : 'Nueva Casa de Comunión',
        campo('nombre', 'Nombre', c.nombre, 'required')
        + lista('sede', 'Sede', [['San Isidro', 'San Isidro'], ['San Martín', 'San Martín']], c.sede)
        + lista('guia_id', 'Guía', personas('Sin asignar'), c.guia_id)
        + lista('guia2_id', 'Segundo guía (opcional)', personas('Ninguno'), c.guia2_id)
        + lista('encargado_id', 'Encargado', personas('Sin asignar'), c.encargado_id)
        + `<div class="dos"><div>${lista('dia', 'Día', DIAS.map((d) => [d, d]), c.dia)}</div>
           <div>${campo('hora', 'Hora', c.hora, 'type="time"')}</div></div>`
        + campo('direccion', 'Dirección', c.direccion)
        + lista('activa', 'Estado', [['1', 'Activa'], ['0', 'Inactiva']], c.activa === 0 ? '0' : '1'),
        (d) => api(c.id ? 'casas/' + c.id : 'casas', 'POST', { ...d, activa: d.activa === '1' }));
      const integrantes = async (casa) => {
        const gente = await api(`casas/${casa.id}/integrantes`);
        const form = ventana('Integrantes de ' + casa.nombre,
          `<div class="filas columnas2" style="margin-top:14px" data-corta="6" data-lista="integrantes">${gente.map((i) => `<div class="fila"><div>${esc(i.nombre)}<div class="suave">${esc(i.telefono)}</div><div>${chipsPersona(i)}</div></div>
            <button type="button" class="boton chico" data-salir="${i.id}">Ya no asiste a esta casa</button>
            ${veTodo() ? `<button type="button" class="boton chico" data-quitar="${i.id}">Quitar</button>` : ''}</div>`).join('') || vacio('Sin integrantes todavía.')}</div>`
          + campo('nombre', 'Agregar integrante', '', 'required placeholder="Nombre completo"') + campo('telefono', 'Teléfono', '', 'type="tel"'),
          (d) => api(`casas/${casa.id}/integrantes`, 'POST', d));
        alClic(form, 'salir', async (id) => {
          if (await salirDeCasa(id, gente.find((i) => i.id === id).nombre)) { await integrantes(casa); await pintar(); }
        });
        alClic(form, 'quitar', async (id) => {
          if (!confirm('¿Quitar a esta persona de la casa?')) return;
          await api('integrantes/' + id, 'DELETE'); await integrantes(casa); await pintar();
        });
      };
      return [`${cabeza('Casas de Comunión', veTodo() ? '<button class="boton lleno" data-nueva="1">Nueva casa</button>' : '')}
        ${casas.length ? buscador('casas', 'Buscar casa, guía, integrante o dirección') : ''}
        <div class="rejilla" data-corta="9" data-lista="casas">${casas.map((c) => `<article class="tarjeta" data-buscar="${esc([c.nombre, c.sede, c.dia, c.guia, c.encargado, c.direccion, c.miembros].join(' | '))}"><h2>${esc(c.nombre)}</h2>
          <p class="suave">${esc(c.sede)} · ${esc(c.dia)} ${esc(c.hora)}</p><p class="suave">Guía: ${esc(c.guia || 'sin asignar')}</p>
          <p class="suave" data-hallado="${esc(c.miembros)}" hidden></p>
          <p style="margin:10px 0"><span class="chip">${c.total} integrantes</span> ${c.activa ? '' : '<span class="chip rojo">Inactiva</span>'}</p>
          <button class="boton chico" data-gente="${c.id}">Integrantes</button>
          ${veTodo() ? `<button class="boton chico" data-editar="${c.id}">Editar</button>` : ''}</article>`).join('')}</div>
        ${casas.length ? '' : vacio(veTodo() ? 'Todavía no hay casas. Cree la primera.' : 'Aún no tiene una casa asignada.')}`,
      (el) => {
        alClic(el, 'nueva', () => editar());
        alClic(el, 'editar', (id) => editar(casas.find((c) => c.id === id)));
        alClic(el, 'gente', (id) => integrantes(casas.find((c) => c.id === id)));
        enlazarBuscador(el);
      }];
    },

    async registro() {
      const casas = await api('casas');
      if (!casas.length) return [cabeza('Registro de Casa de Comunión') + vacio('Necesita una Casa de Comunión asignada.')];
      if (!periodo) {
        // A menos de 45 días del siguiente cuatrimestre se propone llenar ese
        const hoy = new Date(), n = Math.floor(hoy.getMonth() / 4);
        const cerca = new Date(hoy.getFullYear(), n * 4 + 4, 1) - hoy < 45 * 864e5;
        const t = hoy.getFullYear() * 3 + n + (cerca ? 1 : 0);
        periodo = { anio: Math.floor(t / 3), n: t % 3 };
      }
      if (!casas.some((c) => c.id === casaElegida)) casaElegida = casas[0].id;
      const qs = `anio=${periodo.anio}&cuatri=${periodo.n}`;
      const [estado, info] = await Promise.all([api('registros?' + qs), api(`registros?${qs}&casa=${casaElegida}`)]);
      const { registro, anterior, casa, miembros, editable } = info;
      const base = registro?.datos || anterior || {};
      const d = { canton: 'Siquirres', ...base, dia: base.dia || casa.dia, hora: base.hora || casa.hora, direccion: base.direccion || casa.direccion,
        guias: info.guias,
        integrantes: registro ? base.integrantes : miembros.map((m) => ({ ...(anterior?.integrantes.find((x) => x.id === m.id) || {}), id: m.id, nombre: m.nombre, telefono: m.telefono })) };
      const chip = (r) => r.fecha_recibido ? '<span class="chip verde">Recibido</span>' : r.incompleto ? '<span class="chip rojo">Incompleto</span>' : r.fecha_entrega ? '<span class="chip oro">Entregado</span>' : '<span class="chip rojo">Pendiente</span>';
      const guia = (n) => `<div class="tres">${[['nombre', 'Nombre completo'], ['telefono', 'Teléfono'], ['ministerio', 'Ministerio que sirve']].map(([k, t]) =>
        campo(`g${n}_${k}`, `Guía ${n + 1}: ${t.toLowerCase()}`, d.guias[n]?.[k], !editable[n] ? 'readonly' : k === 'nombre' && (n === 0 || !editable[0]) ? 'required' : '')).map((x) => `<div>${x}</div>`).join('')}</div>`;
      return [`${cabeza('Registro de Casa de Comunión', `<button class="boton" data-mover="-1" aria-label="Cuatrimestre anterior">‹</button>
          <span class="chip">${NOMBRES_CUATRI[periodo.n]} ${periodo.anio}</span><button class="boton" data-mover="1" aria-label="Cuatrimestre siguiente">›</button>`)}
        <div class="rejilla" style="margin-bottom:18px">${estado.map((r) => `<button class="fila ${r.id === casaElegida ? 'elegida' : ''}" data-casa="${r.id}"><b>${esc(r.nombre)}</b>${chip(r)}</button>`).join('')}</div>
        <form class="tarjeta" id="reg">
          ${registro ? `<p><span class="chip oro">Entregado el ${fecha(registro.fecha_entrega)} por ${esc(registro.enviado)}</span>
            ${registro.fecha_recibido ? `<span class="chip verde">Recibido el ${fecha(registro.fecha_recibido)} por ${esc(registro.recibe)}</span>` : ''}</p>` : ''}
          ${estado.find((x) => x.id === casaElegida)?.incompleto ? '<p><span class="chip rojo">Incompleto: falta el teléfono de un guía</span></p>' : ''}
          <h2 style="margin-top:12px">Información de los guías</h2>${editable.every(Boolean) ? '' : '<p class="suave">Cada guía completa y modifica únicamente sus propios datos.</p>'}${guia(0)}${guia(1)}
          <h2 style="margin-top:24px">Información de la casa</h2>
          <div class="tres"><div>${campo('zona', 'Zona', d.zona)}</div><div>${campo('apertura', 'Fecha de apertura', d.apertura, 'type="date"')}</div>
            <div>${lista('dia', 'Día', DIAS.map((x) => [x, x]), d.dia)}</div><div>${campo('hora', 'Hora de inicio', d.hora, 'type="time"')}</div>
            <div>${campo('canton', 'Cantón', d.canton)}</div><div>${campo('distrito', 'Distrito', d.distrito)}</div>
            <div>${campo('anfitrion', 'Anfitrión', d.anfitrion)}</div><div>${campo('anfitrion_tel', 'Teléfono del anfitrión', d.anfitrion_tel, 'type="tel"')}</div></div>
          ${campo('direccion', 'Dirección exacta', d.direccion)}
          <h2 style="margin:24px 0 10px">Integrantes</h2>
          <p class="suave" style="margin-bottom:10px">Toque un nombre para ver o completar sus datos.</p>
          <div class="filas" id="miembros">${(d.integrantes.length ? d.integrantes : [{}]).map((i) => filaIntegrante(i, miembros.find((m) => m.id === i.id))).join('')}</div>
          <button type="button" class="boton chico" data-agregar="1" style="margin-top:10px">Agregar integrante</button>
          ${area('notas', 'Notas', d.notas)}
          <div class="acciones">
            ${registro ? '<button type="button" class="boton" data-imprimir="1">Imprimir / PDF</button>' : ''}
            ${registro && !registro.fecha_recibido && veTodo() ? '<button type="button" class="boton" data-recibido="1">Marcar como recibido</button>' : ''}
            <button class="boton lleno">${registro ? 'Actualizar registro' : 'Entregar registro'}</button></div>
        </form>`,
      (el) => {
        alClic(el, 'mover', (paso) => { const t = periodo.anio * 3 + periodo.n + Number(paso); periodo = { anio: Math.floor(t / 3), n: t % 3 }; return pintar(); });
        alClic(el, 'casa', (id) => { casaElegida = id; return pintar(); });
        const form = $('#reg', el);
        const quitar = () => $$('[data-fuera]', form).forEach((b) => (b.onclick = () => b.closest('[data-miembro]').remove()));
        quitar();
        alClic(el, 'agregar', () => { $('#miembros', form).insertAdjacentHTML('beforeend', filaIntegrante()); quitar(); });
        $$('[data-salir]', form).forEach((b) => (b.onclick = intentar(async () => {
          const f = b.closest('[data-miembro]');
          if (await salirDeCasa(f.dataset.miembro, miembros.find((m) => m.id === f.dataset.miembro).nombre)) await pintar();
        })));
        alClic(el, 'imprimir', () => imprimirRegistro(registro.datos, registro));
        alClic(el, 'recibido', async () => { await api(`registros/${registro.id}/recibido`, 'POST', {}); aviso('Marcado como recibido'); await pintar(); });
        const leer = () => {
          const v = Object.fromEntries(new FormData(form));
          return { ...v,
            guias: [0, 1].map((n) => ({ nombre: v[`g${n}_nombre`], telefono: v[`g${n}_telefono`], ministerio: v[`g${n}_ministerio`] })),
            integrantes: $$('[data-miembro]', form).map((f) => ({ id: f.dataset.miembro, ...Object.fromEntries($$('[data-c]', f).map((x) => [x.dataset.c, x.value])) })) };
        };
        // setTimeout: el formulario todavía se está colocando en la página
        let original;
        setTimeout(() => (original = leer()));
        form.onsubmit = intentar(async (e) => {
          e.preventDefault();
          await api('registros', 'POST', { casa_id: casaElegida, anio: periodo.anio, cuatri: periodo.n, datos: leer(), original });
          aviso('Registro entregado'); await pintar();
        });
      }];
    },

    async reportes() {
      const [casas, historial] = await Promise.all([api('casas'), api('reportes')]);
      if (!casas.length) return [cabeza('Reporte semanal') + vacio('Necesita una Casa de Comunión asignada para hacer reportes.')];
      if (!casas.some((c) => c.id === casaElegida)) casaElegida = casas[0].id;
      const [gente, { reporte, asistencias, nuevas, seguimientos }] = await Promise.all([
        api(`casas/${casaElegida}/integrantes`), api(`reportes?casa=${casaElegida}&fecha=${fechaElegida}`)]);
      const marcas = Object.fromEntries(asistencias.map((a) => [a.integrante_id, a]));
      const r = reporte || {};
      // Quien no es guía de la casa solo consulta (salvo el pastor y el administrador)
      const puede = casas.find((c) => c.id === casaElegida).reporta;
      return [`${cabeza('Reporte de Casa de Comunión')}
        <form class="tarjeta" id="rep">
          <div class="dos"><div>${lista('casa_id', 'Casa', casas.map((c) => [c.id, c.nombre]), casaElegida)}</div>
          <div>${campo('fecha', 'Fecha de la reunión', fechaElegida, 'type="date" required')}</div></div>
          ${reporte ? `<p style="margin-top:14px"><span class="chip oro">Ya enviado por ${esc(reporte.autor)}.${puede ? ' Al guardar se actualiza el mismo reporte.' : ''}</span></p>` : ''}
          ${puede ? '' : `<p class="suave" style="margin-top:14px">Solo consulta: el reporte de esta casa lo envían sus guías o el Pastor.${reporte ? '' : ' Todavía no hay reporte de esta fecha.'}</p>`}
          <div data-cuerpo ${puede || reporte ? '' : 'hidden'}>
          <h2 style="margin:22px 0 10px">Asistencia</h2>
          <div class="filas">${gente.map((i) => `<div class="fila" data-persona="${i.id}"><div><b>${esc(i.nombre)}</b></div>
            <div class="estados">${[['presente', 'Presente'], ['ausente', 'Ausente'], ['justificado', 'Justificado']].map(([e, t]) =>
              `<button type="button" data-e="${e}" aria-pressed="${marcas[i.id]?.estado === e}">${t}</button>`).join('')}</div>
            <input data-motivo placeholder="Motivo de la ausencia" aria-label="Motivo" value="${esc(marcas[i.id]?.motivo)}"
              ${['ausente', 'justificado'].includes(marcas[i.id]?.estado) ? '' : 'hidden'}></div>`).join('')
            || vacio(`Agregue integrantes en la sección ${permitida('casas') ? 'Casas' : 'Registro'}.`)}</div>
          <div class="dos"><div>${campo('ofrenda', 'Ofrenda (Corbán) en colones', r.ofrenda ?? '', 'type="number" min="0" step="1" inputmode="numeric"')}</div>
          <div>${campo('visitas', 'Cantidad de visitas', r.visitas ?? '', 'type="number" min="0" step="1" inputmode="numeric"')}</div></div>
          <fieldset class="meta"><legend>¿Se llegó a la meta de Corbán?</legend>${[[1, 'Sí se llegó'], [0, 'No se llegó']].map(([v, t]) =>
            `<label><input type="radio" name="meta" value="${v}" ${r.meta === v ? 'checked' : ''} ${reporte && r.meta == null ? '' : 'required'}>${t}</label>`).join('')}</fieldset>
          ${campo('tema', 'Tema compartido', r.tema)}${area('observaciones', 'Observaciones', r.observaciones)}
          <div class="acciones">${reporte ? '<button type="button" class="boton whatsapp" data-compartir="1">Compartir por WhatsApp</button><button type="button" class="boton" data-imprimir="1">Imprimir / PDF</button>' : ''}${puede ? `<button class="boton lleno">${reporte ? 'Actualizar reporte' : 'Enviar reporte'}</button>` : ''}</div>
          </div>
        </form>
        <h2 style="margin:28px 0 12px">Reportes anteriores</h2>
        <div class="filas columnas2" data-corta="4" data-lista="historial">${historial.map((h) => `<div class="fila"><div><b>${esc(h.casa)}</b><div class="suave">${fecha(h.fecha)}</div></div>
          <span class="chip verde">${h.presentes || 0} presentes</span><span class="chip rojo">${h.ausentes || 0} ausentes</span>
          <span class="chip oro">${h.justificados || 0} justificados</span><span class="chip">${h.visitas} visitas</span><b>${colones(h.ofrenda)}</b>${h.meta == null ? '' : `<span class="chip ${h.meta ? 'verde' : 'rojo'}">${h.meta ? 'Meta cumplida' : 'Meta no cumplida'}</span>`}
          <button class="boton chico" data-abrir="${h.casa_id}|${h.fecha}">Abrir</button></div>`).join('') || vacio('Todavía no hay reportes.')}</div>`,
      (el) => {
        const form = $('#rep', el);
        $('[name=casa_id]', form).onchange = (e) => { casaElegida = e.target.value; pintar(); };
        $('[name=fecha]', form).onchange = (e) => { if (e.target.value) { fechaElegida = e.target.value; pintar(); } };
        $$('[data-persona]', form).forEach((f) => $$('button[data-e]', f).forEach((b) => (b.onclick = () => {
          $$('button[data-e]', f).forEach((x) => x.setAttribute('aria-pressed', x === b));
          $('[data-motivo]', f).hidden = b.dataset.e === 'presente';
        })));
        if (!puede) $$('[data-cuerpo] input, [data-cuerpo] textarea, [data-e]', form).forEach((x) => (x.disabled = true));
        alClic(el, 'compartir', () => { open('https://wa.me/?text=' + encodeURIComponent(mensajeReporte(casas.find((c) => c.id === casaElegida), reporte, gente, marcas, nuevas, seguimientos)), '_blank', 'noopener'); });
        alClic(el, 'imprimir', () => imprimirReporte(casas.find((c) => c.id === casaElegida), reporte, gente, marcas));
        alClic(el, 'abrir', (v) => { [casaElegida, fechaElegida] = v.split('|'); scrollTo(0, 0); return pintar(); });
        form.onsubmit = intentar(async (e) => {
          e.preventDefault();
          const marcados = $$('[data-persona]', form).map((f) => ({
            integrante_id: f.dataset.persona, estado: $('[aria-pressed=true]', f)?.dataset.e, motivo: $('[data-motivo]', f).value
          }));
          if (marcados.some((m) => !m.estado)) throw new Error('Falta marcar la asistencia de alguien.');
          await api('reportes', 'POST', { ...Object.fromEntries(new FormData(form)), asistencias: marcados });
          aviso('Reporte guardado'); await pintar();
        });
      }];
    },

    async personas() {
      const [gente, equipo, casas, solicitudes] = await Promise.all([api('personas'), api('equipo'), api('casas'), veTodo() ? api('solicitudes') : []]);
      const llegada = (s) => new Date(s.creado).toLocaleDateString('es-CR', { day: 'numeric', month: 'short' });
      const porContactar = solicitudes.filter((s) => !s.atendida).length;
      const bandeja = !solicitudes.length ? '' : `<h2 style="margin-bottom:12px">Solicitudes desde la página (${porContactar} por contactar)</h2>
        <div class="filas columnas2" data-corta="0" data-lista="solicitudes">${solicitudes.map((s) => `<div class="fila" ${s.atendida ? '' : 'data-vital'}><div><b>${esc(s.nombre)}</b> ${s.atendida ? '<span class="chip verde">Contactada</span>' : '<span class="chip oro">Por contactar</span>'}
          <div class="suave">${esc([s.telefono, s.barrio, s.interes, llegada(s)].filter(Boolean).join(' · '))}</div>${s.mensaje ? `<div class="suave">${esc(s.mensaje)}</div>` : ''}</div>
          ${contactar(s, 'Recibimos su solicitud para integrarse a un grupo. ¿Cuándo podemos conversar?')}
          ${s.atendida ? '' : `<button class="boton chico lleno" data-atender="${s.id}">Ya la contacté</button>`}
          <button class="boton chico" data-registrar="${s.id}">Registrar como persona nueva</button>
          <button class="boton chico" data-descartar="${s.id}">Eliminar</button></div>`).join('')}</div><div style="height:28px"></div>`;
      // El otro guía de la casa donde sirve cada guía
      const pareja = (id) => { const c = casas.find((x) => x.guia_id && x.guia2_id && [x.guia_id, x.guia2_id].includes(id));
        if (!c) return null;
        const otro = c.guia_id === id ? c.guia2_id : c.guia_id;
        return { id: otro, nombre: equipo.find((u) => u.id === otro)?.nombre || 'El otro guía' }; };
      const guias = (vacia) => [['', vacia], ...equipo.map((u) => [u.id, u.nombre])];
      const editar = (p = {}) => {
        const mia = pareja(yo.id);
        const form = ventana(p.id ? 'Editar persona ' + consecutivo(p) : 'Registrar persona nueva',
        campo('nombre', 'Nombre completo', p.nombre, 'required') + campo('telefono', 'Teléfono', p.telefono, 'type="tel"')
        + campo('direccion', 'Dirección o barrio', p.direccion)
        + campo('actividad', '¿En qué actividad llegó?', p.actividad, 'placeholder="Ej: Feria Familiar"')
        + `<div class="dos"><div>${campo('fecha_ingreso', 'Fecha de ingreso', p.fecha_ingreso || iso(), 'type="date" required')}</div>
           <div>${campo('fecha_limite', 'Reporte de seguimiento antes del', p.fecha_limite || mas(iso(), 30), 'type="date" required')}</div></div>`
        + (veTodo() ? lista('guia_id', 'Guía asignado', guias('Sin asignar'), p.guia_id) + lista('guia2_id', 'Segundo guía (opcional)', guias('Ninguno'), p.guia2_id)
          : !p.id && mia ? lista('guia2_id', 'Compartir con el otro guía de la casa', [[mia.id, mia.nombre], ['', 'Solo conmigo']], mia.id) : '')
        + lista('estado', 'Estado', [['seguimiento', 'En seguimiento'], ['integrada', 'Integrada'], ['retirada', 'No continúa']], p.estado)
        + campo('formacion', 'Inició la Escuela de Formación (dejar vacío si aún no)', p.formacion || '', `type="date" max="${iso()}"`),
          async (d) => {
            await api(p.id ? 'personas/' + p.id : 'personas', 'POST', d);
            // Registrada desde una solicitud de la página: queda como contactada
            if (p.solicitud) await api('solicitudes/' + p.solicitud, 'POST', { atendida: true });
          });
        // Al elegir un guía se propone el otro guía de su casa
        const primero = $('[name=guia_id]', form);
        if (primero) primero.onchange = () => { $('[name=guia2_id]', form).value = pareja(primero.value)?.id || ''; };
      };
      const notas = async (p) => {
        const anteriores = await api(`personas/${p.id}/notas`);
        const abierta = p.estado === 'seguimiento';
        const RESULTADOS = { continua: 'Continúa en seguimiento', sin_contacto: 'No se logró contactar', integrada: 'Se integra a la casa', retirada: 'No continúa' };
        ventana((abierta ? 'Reporte de seguimiento: ' : 'Historial de ') + p.nombre,
          (abierta ? `<div class="dos"><div>${lista('tipo', '¿Visita o llamada?', [['visita', 'Visita'], ['llamada', 'Llamada']])}</div>
             <div>${campo('fecha', 'Fecha', iso(), `type="date" max="${iso()}" required`)}</div></div>`
            + area('nota', '¿Qué se hizo y cómo está la persona?') + lista('resultado', 'Resultado', Object.entries(RESULTADOS)) : '')
          + `<h2 style="margin:24px 0 10px">Reportes anteriores</h2><div class="filas columnas2" data-corta="3" data-lista="notas">${anteriores.map((n) => `<div class="fila"><div>${esc(n.nota)}
            <div class="suave">${fecha(n.fecha)} · ${n.tipo === 'llamada' ? 'Llamada' : n.tipo === 'visita' ? 'Visita' : 'Nota'} · ${esc(n.autor)}${n.resultado ? ' · ' + RESULTADOS[n.resultado] : ''}</div></div></div>`).join('') || vacio('Todavía no hay reportes.')}</div>`,
          abierta ? (d) => api(`personas/${p.id}/notas`, 'POST', d) : null);
      };
      const cuando = (t) => new Date(t).toLocaleString('es-CR', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
      const chip = (p) => p.estado === 'seguimiento' && p.creado && !p.contacto
        ? (Date.now() > p.creado + 48 * 36e5 ? '<span class="chip rojo">Primera visita vencida</span>' : `<span class="chip oro">Visitar o llamar antes del ${cuando(p.creado + 48 * 36e5)}</span>`)
        : p.estado === 'integrada' ? '<span class="chip verde">Integrada</span>'
        : p.estado === 'retirada' ? '<span class="chip">No continúa</span>'
        : p.fecha_limite < iso() ? '<span class="chip rojo">Vencido</span>' : '<span class="chip oro">En seguimiento</span>';
      return [`${cabeza('Personas nuevas', '<button class="boton lleno" data-nueva="1">Registrar persona</button>')}
        ${bandeja}${gente.length ? buscador('personas', 'Buscar por nombre, teléfono, guía o número') : ''}
        <div class="filas columnas2" data-corta="10" data-lista="personas">${gente.map((p) => ficha(
          `data-buscar="${esc([consecutivo(p), p.nombre, p.telefono, p.direccion, p.actividad, p.guia, p.guia2].join(' | '))}" ${chip(p).includes('rojo') ? 'data-vital' : ''}`,
          `<span class="suave">${consecutivo(p)}</span> <b>${esc(p.nombre)}</b><div class="suave">${esc([p.guia, p.guia2].filter(Boolean).join(' y ') || 'Sin guía')}</div>`,
          chip(p),
          `<div class="suave">${esc(p.telefono || 'Sin teléfono')} · límite ${fecha(p.fecha_limite)} · ${p.notas} ${p.notas === 1 ? 'reporte' : 'reportes'}</div>${p.formacion ? '<span class="chip verde">Escuela de Formación</span>' : ''}
          ${p.estado === 'retirada' ? '' : contactar(p)}
          <button class="boton chico ${p.estado === 'seguimiento' ? 'lleno' : ''}" data-notas="${p.id}">${p.estado === 'seguimiento' ? 'Enviar reporte' : 'Historial'}</button>
          <button class="boton chico" data-editar="${p.id}">Editar</button>
          <button class="boton chico" data-imprimir="${p.id}">Imprimir</button>`)).join('') || vacio('No hay personas registradas.')}</div>`,
      (el) => {
        alClic(el, 'nueva', () => editar());
        alClic(el, 'editar', (id) => editar(gente.find((p) => p.id === id)));
        alClic(el, 'imprimir', async (id) => imprimirPersona(gente.find((p) => p.id === id), await api(`personas/${id}/notas`)));
        alClic(el, 'notas', (id) => notas(gente.find((p) => p.id === id)));
        alClic(el, 'atender', async (id) => { await api('solicitudes/' + id, 'POST', { atendida: true }); await pintar(); });
        alClic(el, 'registrar', (id) => { const s = solicitudes.find((x) => x.id === id);
          editar({ nombre: s.nombre, telefono: s.telefono, direccion: s.barrio, actividad: 'Formulario de la página', solicitud: s.id }); });
        alClic(el, 'descartar', async (id) => {
          if (!confirm('¿Eliminar esta solicitud? No se puede deshacer.')) return;
          await api('solicitudes/' + id, 'DELETE'); await pintar();
        });
        enlazarBuscador(el);
      }];
    },

    async supervision() {
      const [casas, notas] = await Promise.all([api('casas'), api('supervisiones')]);
      const puede = veTodo();
      // Salvo el pastor, nadie supervisa la casa donde es guía
      const supervisables = casas.filter((c) => c.activa && (yo.rol === 'pastor' || (c.guia_id !== yo.id && c.guia2_id !== yo.id)));
      if (casaSupervisada && !casas.some((c) => c.id === casaSupervisada)) casaSupervisada = '';
      const visibles = notas.filter((s) => !casaSupervisada || s.casa_id === casaSupervisada);
      const apruebo = yo.rol === 'pastor' || notas.some((s) => s.porAprobar);
      const editar = (s = {}) => ventana(s.id ? 'Editar supervisión: ' + s.casa : 'Nueva supervisión',
        `<p class="suave">${apruebo ? 'Al guardar queda aprobada y los guías la podrán ver.' : 'Los guías la verán cuando el Pastor la apruebe.'}</p>`
        + (s.id ? '' : lista('casa_id', 'Casa de Comunión', supervisables.map((c) => [c.id, c.nombre]), s.casa_id))
        + campo('fecha', 'Fecha de la visita', s.fecha || iso(), `type="date" max="${iso()}" required`)
        + PARTES_SUPERVISION.map(([k, t]) => area(k, t, s[k])).join(''),
        (d) => api(s.id ? 'supervisiones/' + s.id : 'supervisiones', 'POST', d));
      const ultima = (c) => notas.find((s) => s.casa_id === c.id)?.fecha;
      return [`${cabeza('Supervisión', puede && supervisables.length ? '<button class="boton lleno" data-nueva="1">Nueva supervisión</button>' : '')}
        ${casas.length > 1 || puede ? `<div class="rejilla" style="margin-bottom:18px">${casas.filter((c) => c.activa).map((c) => `<button class="fila ${c.id === casaSupervisada ? 'elegida' : ''}" data-casa="${c.id}">
          <b>${esc(c.nombre)}</b>${ultima(c) ? `<span class="chip verde">${fecha(ultima(c))}</span>` : '<span class="chip">Sin supervisar</span>'}</button>`).join('')}</div>` : ''}
        <div class="filas" data-corta="5" data-lista="supervisiones">${visibles.map((s) => `<details class="tarjeta informe-casa" ${s.porConfirmar || s.porAprobar ? 'open data-vital' : visibles.length === 1 ? 'open' : ''}><summary><div><h2>${esc(s.casa)}</h2><p class="suave">${fecha(s.fecha)} · Supervisó: ${esc(s.autor)}</p></div>${s.porConfirmar ? '<span class="chip oro">Falta su Enterado</span>' : s.porAprobar ? '<span class="chip oro">Por aprobar</span>' : ''}</summary>
          ${s.aprobada ? (puede ? `<p style="margin-top:8px"><span class="chip verde">Aprobada por ${esc(s.aprobador)}</span></p>` : '') : '<p style="margin-top:8px"><span class="chip oro">Pendiente de aprobación: los guías aún no la ven</span></p>'}
          ${PARTES_SUPERVISION.filter(([k]) => s[k]).map(([k, t, tono]) => `<p style="margin:14px 0 4px"><span class="chip ${tono}">${t}</span></p><p>${lineas(s[k])}</p>`).join('')}
          ${s.enterados.length ? `<p style="margin-top:14px"><span class="chip verde">Enterado: ${esc(leidoPor(s))}</span></p>` : ''}
          ${s.sinLeer.length ? `<p style="margin-top:8px"><span class="chip">Falta confirmar: ${esc(s.sinLeer.join(', '))}</span></p>` : ''}
          <p style="margin-top:14px">${s.porConfirmar ? `<button class="boton chico lleno" data-enterado="${s.id}">Enterado</button> ` : ''}${s.porAprobar ? `<button class="boton chico lleno" data-aprobar="${s.id}">Aprobar</button> ` : ''}${s.editable ? `<button class="boton chico" data-editar="${s.id}">${s.porAprobar ? 'Modificar y aprobar' : 'Editar'}</button> ` : ''}<button class="boton chico" data-imprimir="${s.id}">Imprimir / PDF</button></p></details>`).join('')
          || vacio(puede ? 'Todavía no hay supervisiones registradas.' : 'Todavía no hay supervisiones de su casa.')}</div>`,
      (el) => {
        alClic(el, 'nueva', () => editar({ casa_id: casaSupervisada }));
        alClic(el, 'casa', (id) => { casaSupervisada = casaSupervisada === id ? '' : id; return pintar(); });
        alClic(el, 'editar', (id) => editar(notas.find((s) => s.id === id)));
        alClic(el, 'aprobar', async (id) => {
          if (!confirm('¿Aprobar este reporte? Los guías lo podrán ver.')) return;
          await api(`supervisiones/${id}/aprobar`, 'POST', {}); aviso('Aprobada'); await pintar();
        });
        alClic(el, 'enterado', async (id) => { await api(`supervisiones/${id}/enterado`, 'POST', {}); aviso('Confirmado'); await pintar(); });
        alClic(el, 'imprimir', (id) => { const s = notas.find((x) => x.id === id); imprimirSupervision(s, casas.find((c) => c.id === s.casa_id)); });
      }];
    },

    async cronograma() {
      calDia = calDia || iso();
      const vista = ['dia', 'semana', 'mes'].includes(preferencia('calendario')) ? preferencia('calendario') : 'mes';
      const base = desdeIso(calDia);
      const lunes = (s) => mas(s, -((desdeIso(s).getDay() + 6) % 7));
      // El mes se muestra en semanas completas, de lunes a domingo
      const primero = iso(new Date(base.getFullYear(), base.getMonth(), 1));
      const ultimo = iso(new Date(base.getFullYear(), base.getMonth() + 1, 0));
      const desde = vista === 'dia' ? calDia : lunes(vista === 'semana' ? calDia : primero);
      const hasta = vista === 'dia' ? calDia : vista === 'semana' ? mas(desde, 6) : mas(lunes(ultimo), 6);
      const [actividades, casas] = await Promise.all([api(`actividades?desde=${desde}&hasta=${hasta}`), api('casas')]);
      const nueva = (a = {}) => {
        const destinos = [...(veTodo() ? [['', 'Toda la Red de Vida']] : []), ...casas.map((c) => [c.id, c.nombre])];
        if (!destinos.length) throw new Error('Necesita una casa asignada.');
        ventana(a.id ? 'Editar actividad' : 'Nueva actividad',
          lista('casa_id', '¿Para quién?', destinos, a.casa_id) + lista('tipo', 'Tipo', Object.entries(TIPOS), a.tipo)
          + campo('titulo', 'Título', a.titulo, 'required')
          + `<div class="dos"><div>${campo('fecha', 'Fecha', a.fecha || calDia, 'type="date" required')}</div>
             <div>${campo('hora', 'Hora', a.hora, 'type="time"')}</div></div>` + campo('lugar', 'Lugar', a.lugar)
          + (veTodo() ? lista('publica', 'Página principal de la iglesia', [['1', 'Mostrar a los visitantes'], ['0', 'No mostrar']], a.oculta ? '0' : '1')
            + '<p class="suave">Solo aparecen las actividades de toda la Red de Vida. Las reuniones de guías y colaboradores, los cumpleaños y las actividades de una casa nunca se publican. No escriba nombres de personas en el título.</p>' : '')
          + (a.id ? '' : '<label><input type="checkbox" name="semanal">Repetir cada semana hasta que termine el cuatrimestre</label>'),
          (d) => {
            const fechas = [d.fecha];
            const d0 = desdeIso(d.fecha);
            const fin = iso(new Date(d0.getFullYear(), Math.floor(d0.getMonth() / 4) * 4 + 4, 0));
            if (d.semanal) for (let f = mas(d.fecha, 7); f <= fin; f = mas(f, 7)) fechas.push(f);
            calDia = d.fecha;
            return api(a.id ? 'actividades/' + a.id : 'actividades', 'POST', { ...d, fechas });
          });
      };

      const delDia = (f) => actividades.filter((a) => a.fecha === f);
      const dias = [];
      for (let f = desde; f <= hasta; f = mas(f, 1)) dias.push(f);
      const texto = (f, o) => desdeIso(f).toLocaleDateString('es-CR', o);
      const corto = { day: 'numeric', month: 'short' };
      const titulo = vista === 'dia' ? texto(calDia, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        : vista === 'semana' ? `${texto(desde, corto)} – ${texto(hasta, { ...corto, year: 'numeric' })}`
        : texto(calDia, { month: 'long', year: 'numeric' });
      const evento = (a) => `<span class="evento ${a.casa_id ? '' : 'general'}" title="${esc(a.titulo)} · ${esc(a.casa || 'General')}">${a.hora ? '<b>' + esc(a.hora) + '</b> ' : ''}${esc(a.titulo)}</span>`;
      const casilla = (f) => `<button class="casilla ${f === iso() ? 'hoy' : ''} ${vista === 'mes' && f.slice(0, 7) !== calDia.slice(0, 7) ? 'fuera' : ''}" data-dia="${f}"
          aria-label="${texto(f, { weekday: 'long', day: 'numeric', month: 'long' })}, ${delDia(f).length} actividades">
          <span class="numero">${vista === 'semana' ? texto(f, { weekday: 'short' }) + ' ' : ''}${desdeIso(f).getDate()}</span>${delDia(f).map(evento).join('')}</button>`;
      const filaDia = (a) => `<div class="fila"><div><b>${esc(a.titulo)}</b>
          <div class="suave">${esc(a.hora || 'Sin hora')} ${a.lugar ? '· ' + esc(a.lugar) : ''}</div></div>
          <span class="chip oro">${esc(TIPOS[a.tipo] || a.tipo)}</span><span class="chip">${esc(a.casa || 'General')}</span>
          ${a.editable ? `<button class="boton chico" data-cambiar="${a.id}">Editar</button><button class="boton chico" data-borrar="${a.id}">Eliminar</button>` : ''}</div>`;
      const cuerpo = vista === 'dia'
        ? `<div class="filas">${delDia(calDia).map(filaDia).join('') || vacio('No hay actividades este día.')}</div>`
        : `<div class="calendario ${vista}">${vista === 'mes' ? DIAS.map((d) => `<div class="semana-dia">${d.slice(0, 3)}</div>`).join('') : ''}${dias.map(casilla).join('')}</div>`;

      return [`${cabeza('Cronograma', '<button class="boton" data-imprimir="1">Imprimir / PDF</button> <button class="boton lleno" data-nueva="1">Agregar actividad</button>')}
        <div class="barra">
          <div class="herramientas"><button class="boton chico" data-mover="-1" aria-label="Anterior">‹</button>
            <button class="boton chico" data-hoy="1">Hoy</button><button class="boton chico" data-mover="1" aria-label="Siguiente">›</button>
            <h2>${titulo}</h2></div>
          <div class="estados">${[['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes']].map(([k, t]) =>
            `<button data-vista="${k}" aria-pressed="${k === vista}">${t}</button>`).join('')}</div>
        </div>${cuerpo}`,
      (el) => {
        alClic(el, 'nueva', () => nueva());
        alClic(el, 'imprimir', () => imprimirCalendario(vista, titulo, dias, delDia, calDia.slice(0, 7)));
        alClic(el, 'cambiar', (id) => nueva(actividades.find((x) => x.id === id)));
        alClic(el, 'vista', (v) => { preferencia('calendario', v); return pintar(); });
        alClic(el, 'dia', (f) => { calDia = f; preferencia('calendario', 'dia'); return pintar(); });
        alClic(el, 'hoy', () => { calDia = iso(); return pintar(); });
        alClic(el, 'mover', (paso) => {
          const n = Number(paso);
          calDia = vista === 'mes' ? iso(new Date(base.getFullYear(), base.getMonth() + n, 1)) : mas(calDia, vista === 'semana' ? 7 * n : n);
          return pintar();
        });
        alClic(el, 'borrar', async (id) => {
          if (!confirm('¿Eliminar esta actividad?')) return;
          await api('actividades/' + id, 'DELETE'); await pintar();
        });
      }];
    },

    async usuarios() {
      const usuarios = await api('usuarios');
      const editar = (u = {}) => ventana(u.id ? 'Editar usuario' : 'Nuevo usuario',
        campo('nombre', 'Nombre completo', u.nombre, 'required') + campo('correo', 'Correo', u.correo, 'type="email" required')
        + lista('rol', 'Rol', Object.entries(ROLES), u.rol || 'guia')
        + campo('clave', u.id ? 'Nueva contraseña temporal (solo si desea cambiarla)' : 'Contraseña temporal', '',
          `type="password" minlength="8" autocomplete="new-password" ${u.id ? '' : 'required'}`)
        + (u.id ? lista('activo', 'Acceso', [['1', 'Activo'], ['0', 'Bloqueado']], String(u.activo)) : ''),
        (d) => api(u.id ? 'usuarios/' + u.id : 'usuarios', 'POST', { ...d, activo: d.activo !== '0' }));
      return [`${cabeza('Usuarios', '<button class="boton" data-probar="1">Probar correo</button><button class="boton lleno" data-nuevo="1">Nuevo usuario</button>')}
        <div class="filas columnas2" data-corta="12" data-lista="usuarios">${usuarios.map((u) => `<div class="fila"><div><b>${esc(u.nombre)}</b><div class="suave">${esc(u.correo)}</div></div>
          <span class="chip oro">${ROLES[u.rol]}</span>${u.activo ? '' : '<span class="chip rojo">Bloqueado</span>'}
          <button class="boton chico" data-editar="${u.id}">Editar</button></div>`).join('')}</div>`,
      (el) => {
        alClic(el, 'probar', async () => { await api('probar-correo', 'POST', {}); aviso('Prueba en cola: llega en unos 5 minutos'); });
        alClic(el, 'nuevo', () => editar());
        alClic(el, 'editar', (id) => editar(usuarios.find((u) => u.id === id)));
      }];
    }
  };

  const tokenDeEnlace = () => location.hash.match(/^#recuperar=([\w-]+)$/)?.[1];
  addEventListener('hashchange', () => { if (tokenDeEnlace()) return location.reload(); cerrar(); pintar(); });
  (async () => {
    if (tokenDeEnlace()) return pantallaRestablecer(tokenDeEnlace());
    try {
      yo = (await api('yo')).usuario;
      if (inactiva()) return await cerrarPorInactividad();
      marcarActividad(); return await arrancar();
    } catch (e) { yo = null; }
    try { (await api('estado')).sinUsuarios ? pantallaInicial() : pantallaAcceso(); }
    catch (e) { $('#app').innerHTML = `<div class="acceso">${vacio(e.message)}</div>`; }
  })();
})();
