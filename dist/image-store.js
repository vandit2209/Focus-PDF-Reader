/** Answer images, kept in IndexedDB beside the marks that refer to them. If the
 * browser refuses storage they live in memory, so they can still be saved to the PDF. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg'];
const MAX_SIDE = 4000, MAX_BYTES = 12e6;

export function createImageStore({ newId, onMemoryOnly, library = async () => null }) {
  const memory = new Map(), urls = new Map(), kept = new Set();
  let database, warned = false;
  function connect() {
    return database ??= new Promise((resolve, reject) => {
      // A blocked database must never hang an answer.
      const timer = setTimeout(() => reject(Error('Image storage did not respond.')), 3000);
      const request = indexedDB.open('margin-answer-images', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('images', { keyPath: 'id' });
      request.onsuccess = () => { clearTimeout(timer); resolve(request.result); };
      request.onerror = () => { clearTimeout(timer); reject(request.error); };
    });
  }
  async function run(mode, action) {
    const db = await connect();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('images', mode);
      const request = action(transaction.objectStore('images'));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
  }
  async function put(id, blob, document) {
    memory.set(id, blob);
    kept.add(id);
    try {
      const disk = await library();
      if (disk) { await disk.putImage(id, blob); return; }
    } catch { /* The server stopped; the browser can hold it for now. */ }
    try {
      // Plain bytes rather than a Blob: some private windows cannot store Blobs.
      const bytes = await blob.arrayBuffer();
      await run('readwrite', store => store.put({ id, bytes, type: blob.type, document, addedAt: Date.now() }));
    } catch {
      if (!warned) onMemoryOnly();
      warned = true;
    }
  }
  async function get(id) {
    if (memory.has(id)) return memory.get(id);
    try {
      const blob = await (await library())?.getImage(id);
      if (blob) { memory.set(id, blob); return blob; }
    } catch { /* Not on disk; it may be in this browser. */ }
    try {
      const record = await run('readonly', store => store.get(id));
      if (record) memory.set(id, new Blob([record.bytes], { type: record.type }));
    } catch { /* Reported as missing by the caller. */ }
    return memory.get(id) || null;
  }
  async function decode(blob) {
    const url = URL.createObjectURL(blob), image = new Image();
    try { image.src = url; await image.decode(); return image; }
    catch { throw Error('this image format could not be read'); }
    finally { setTimeout(() => URL.revokeObjectURL(url), 10000); }
  }
  return {
    get, put,
    /** Keep in memory only: these bytes are already inside the open PDF. */
    hold(id, blob) { memory.set(id, blob); },
    /** Make sure images that unsaved marks rely on outlive this page. */
    keep(ids, document) { for (const id of ids) if (memory.has(id) && !kept.has(id)) void put(id, memory.get(id), document); },
    /** Normalize to PNG or JPEG of a sensible size, so every PDF can carry it.
     * `compact` is for pictures from the web, which only need to fit the panel. */
    async add(file, document, { compact = false } = {}) {
      const image = await decode(file);
      const natural = { width: image.naturalWidth || 1200, height: image.naturalHeight || 900 };
      let blob = file, { width, height } = natural;
      const shrink = Math.min(1, (compact ? 1400 : MAX_SIDE) / Math.max(width, height));
      if (!IMAGE_TYPES.includes(file.type) || shrink < 1 || file.size > MAX_BYTES) {
        width = Math.max(1, Math.round(width * shrink)); height = Math.max(1, Math.round(height * shrink));
        const canvas = Object.assign(window.document.createElement('canvas'), { width, height });
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        const jpeg = file.type === 'image/jpeg' || file.size > MAX_BYTES || (compact && /webp|avif/.test(file.type));
        if (jpeg) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); }
        ctx.drawImage(image, 0, 0, width, height);
        blob = await new Promise(resolve => canvas.toBlob(resolve, jpeg ? 'image/jpeg' : 'image/png', .92));
        canvas.width = canvas.height = 0;
        if (!blob) throw Error('there is not enough memory for this image');
      }
      const id = newId();
      await put(id, blob, document);
      return { id, name: (file.name || 'image').slice(0, 120), type: blob.type, width, height };
    },
    async url(id) {
      if (!urls.has(id)) {
        const blob = await get(id);
        if (!blob) return null;
        urls.set(id, URL.createObjectURL(blob));
      }
      return urls.get(id);
    },
    forget() {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
      memory.clear();
      kept.clear();
    },
    /** Drop old images of this document that nothing refers to any more. */
    async sweep(document, used) {
      try {
        const records = await run('readonly', store => store.getAllKeys());
        for (const id of records) {
          if (used.has(id)) continue;
          const record = await run('readonly', store => store.get(id));
          if (record?.document === document && Date.now() - record.addedAt > 14 * 864e5)
            await run('readwrite', store => store.delete(id));
        }
      } catch { /* Housekeeping only. */ }
    },
  };
}
