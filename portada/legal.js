// Banner de cookies: se usa en la página de la iglesia, en las páginas legales y en la plataforma
(() => {
  const OPCIONALES = ['tema', 'menu', 'calendario'];
  const leer = () => { try { return localStorage.getItem('cookies'); } catch { return null; } };
  let banner;
  const cerrar = () => { banner?.remove(); banner = null; document.body.style.paddingBottom = ''; };
  function elegir(valor) {
    try {
      localStorage.setItem('cookies', valor);
      if (valor === 'rechazadas') OPCIONALES.forEach((k) => localStorage.removeItem(k));
    } catch { /* sin almacenamiento, se pregunta de nuevo */ }
    cerrar();
  }
  function mostrar() {
    cerrar();
    banner = document.createElement('div');
    banner.className = 'cookies';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'Consentimiento de cookies');
    banner.innerHTML = '<p>Usamos una cookie necesaria para el ingreso. Con su permiso, también guardamos sus preferencias (tema, menú y calendario). No usamos publicidad ni rastreo. <a href="/privacidad">Política de Privacidad</a></p>'
      + '<div><button type="button" data-valor="rechazadas">Rechazar</button><button type="button" data-valor="aceptadas">Aceptar</button></div>';
    banner.querySelectorAll('button').forEach((b) => (b.onclick = () => elegir(b.dataset.valor)));
    document.body.append(banner);
    document.body.style.paddingBottom = banner.offsetHeight + 'px';
  }
  addEventListener('click', (e) => { if (e.target.closest('[data-cookies]')) { e.preventDefault(); mostrar(); } });
  if (!leer()) mostrar();
})();
