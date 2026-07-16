// cloud.js — Capa de datos en la nube (Firebase Firestore).
// Caché en memoria: la primera carga de cada colección va a Firebase;
// las siguientes lecturas son instantáneas (filtros en memoria).
// Al escribir o borrar se invalida el caché de esa colección.

const db = firebase.firestore();

const _cache = {};
function _inv(store) { delete _cache[store]; }
function _snap(snap) { return snap.docs.map((d) => d.data()); }

const DB = (() => {
  async function all(store) {
    if (!_cache[store]) _cache[store] = _snap(await db.collection(store).get());
    return _cache[store];
  }
  async function get(store, id) {
    return (await all(store)).find((o) => o.id === id) ?? null;
  }
  async function put(store, obj) {
    await db.collection(store).doc(obj.id).set(obj);
    _inv(store);
    return obj.id;
  }
  async function del(store, id) {
    await db.collection(store).doc(id).delete();
    _inv(store);
  }
  async function byIndex(store, index, value) {
    const data = await all(store);
    if (index === 'eventoId')      return data.filter((r) => r.eventoId === value);
    if (index === 'colaboradorId') return data.filter((r) => r.colaboradorId === value);
    if (index === 'evento_colab')  return data.filter((r) => r.eventoId === value[0] && r.colaboradorId === value[1]);
    if (index === 'fecha')         return data.filter((r) => r.fecha === value);
    if (index === 'activo')        return data.filter((r) => r.activo === value);
    return data;
  }
  async function byRange(store, index, lower, upper) {
    return (await all(store)).filter((r) => r[index] >= lower && r[index] <= upper);
  }
  async function clear(store) {
    const snap = await db.collection(store).get();
    if (!snap.empty) {
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    _inv(store);
  }

  async function getConfig() {
    const snap = await db.collection('config').get();
    const c = {};
    snap.docs.forEach((d) => { c[d.id] = d.data().valor; });
    return c;
  }
  async function setConfig(clave, valor) {
    await db.collection('config').doc(clave).set({ valor: String(valor) });
  }

  async function exportAll() {
    const [colaboradores, eventos, registros, cfg] = await Promise.all([
      all('colaboradores'), all('eventos'), all('registros'), getConfig()
    ]);
    return {
      app: 'Red de Vida', version: 'firebase', exportado: new Date().toISOString(),
      colaboradores, eventos, registros,
      config: Object.entries(cfg).map(([clave, valor]) => ({ clave, valor }))
    };
  }
  async function importAll(data, { reemplazar = true } = {}) {
    if (!data || data.app !== 'Red de Vida') throw new Error('Archivo de respaldo no válido.');
    if (reemplazar) {
      await clear('registros'); await clear('eventos'); await clear('colaboradores');
    }
    for (const c of data.colaboradores || []) await put('colaboradores', c);
    for (const ev of data.eventos || []) await put('eventos', ev);
    for (const r of data.registros || []) await put('registros', r);
    for (const k of data.config || []) await setConfig(k.clave, k.valor);
  }

  return { all, get, put, del, byIndex, byRange, clear, getConfig, setConfig, exportAll, importAll };
})();
