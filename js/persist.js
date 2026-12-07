// Guarda el archivo SQLite completo en IndexedDB, para que los datos queden en el celular.

const DB_NAME = 'control-servicios';
const STORE = 'archivos';
const KEY = 'principal';
let dbPromise = null;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Los datos están bloqueados. Cierra otras ventanas de la app.'));
    });
  }
  return dbPromise;
}

export async function load() {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).get(KEY);
    req.onsuccess = () => {
      const v = req.result;
      resolve(v?.bytes ? new Uint8Array(v.bytes) : null);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function save(bytes) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    // Se guarda un ArrayBuffer propio (no una vista de la memoria de SQLite).
    tx.objectStore(STORE).put({ bytes: bytes.slice().buffer, guardado: new Date().toISOString() }, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('No se pudo guardar'));
  });
}
