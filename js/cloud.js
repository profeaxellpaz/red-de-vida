// cloud.js — Capa de datos en la nube (Firebase Firestore).
// Expone el MISMO objeto `DB` que usaba la versión anterior con Supabase,
// para que app.js no cambie su forma de pedir/guardar datos.

const db = firebase.firestore();

const DB = (() => {
  function docData(d) {
    return d.exists ? d.data() : null;
  }
  function snapData(snap) {
    return snap.docs.map((d) => d.data());
  }

  async function all(store) {
    return snapData(await db.collection(store).get());
  }
  async function get(store, id) {
    return docData(await db.collection(store).doc(id).get());
  }
  async function put(store, obj) {
    await db.collection(store).doc(obj.id).set(obj);
    return obj.id;
  }
  async function del(store, id) {
    await db.collection(store).doc(id).delete();
  }
  async function byIndex(store, index, value) {
    let q = db.collection(store);
    if (index === 'eventoId') q = q.where('eventoId', '==', value);
    else if (index === 'colaboradorId') q = q.where('colaboradorId', '==', value);
    else if (index === 'evento_colab') q = q.where('eventoId', '==', value[0]).where('colaboradorId', '==', value[1]);
    else if (index === 'fecha') q = q.where('fecha', '==', value);
    else if (index === 'activo') q = q.where('activo', '==', value);
    return snapData(await q.get());
  }
  async function byRange(store, index, lower, upper) {
    return snapData(await db.collection(store).where(index, '>=', lower).where(index, '<=', upper).get());
  }
  async function clear(store) {
    const snap = await db.collection(store).get();
    if (snap.empty) return;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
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
      app: 'Red de Vida', version: 'firebase',
      exportado: new Date().toISOString(),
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
