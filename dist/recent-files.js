const LIMIT = 10;
const LOCAL_LOCATION = 'On this device · saved in this browser';

/** Keep at most ten reopenable PDF copies in this browser's persistent library. */
export function createRecentFiles({ onOpen, onOpenOnDisk, onError, library = async () => null }) {
  let database;
  function connect() {
    database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('margin-recent-files', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('files', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => { database = null; throw error; });
    return database;
  }
  async function list() {
    const db = await connect();
    return new Promise((resolve, reject) => {
      const request = db.transaction('files').objectStore('files').getAll();
      request.onsuccess = () => resolve(request.result.sort((a, b) => b.openedAt - a.openedAt));
      request.onerror = () => reject(request.error);
    });
  }
  async function remember(file, metadata = {}) {
    // The file itself is on disk, so this browser needs no copy of it.
    if (metadata.onDisk) { await forget(file, metadata.id); return null; }
    const location = metadata.location || file.webkitRelativePath || LOCAL_LOCATION;
    const db = await connect();
    let id = metadata.id;
    // A file saved in place changes size and date, but is still the same document.
    if (!id && metadata.handle) for (const record of await list())
      if (record.handle && await record.handle.isSameEntry?.(metadata.handle).catch(() => false)) { id = record.id; break; }
    id ||= JSON.stringify([file.name, file.size, file.lastModified, location]);
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('files', 'readwrite');
      const store = transaction.objectStore('files');
      const request = store.getAll();
      request.onsuccess = () => {
        const records = request.result;
        const openedAt = Math.max(Date.now(), ...records.map(record => record.openedAt + 1));
        // A handle leads back to the file itself, so no copy of the PDF is kept here.
        const entry = { id, name: file.name, location, openedAt,
          ...(metadata.handle ? { handle: metadata.handle, location: 'Your file, reopened with permission' } : { file }) };
        const ordered = [entry, ...records.filter(record => record.id !== id)
          .sort((a, b) => b.openedAt - a.openedAt)];
        try { store.put(entry); }
        catch { delete entry.handle; store.put({ ...entry, location, file }); } // Handles are not storable everywhere.
        for (const record of ordered.slice(LIMIT)) store.delete(record.id);
      };
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error || Error('Recent files could not be saved.'));
    });
    return id;
  }

  /** Drop the browser's copies of a document now opened from disk. */
  async function forget(file, id) {
    const doomed = (await list()).filter(record => record.id === id ||
      (record.name === file.name && record.file?.size === file.size && record.id !== 'built-in-sample'));
    if (!doomed.length) return;
    const store = (await connect()).transaction('files', 'readwrite').objectStore('files');
    for (const record of doomed) store.delete(record.id);
  }
  async function everything() {
    const disk = await library().then(found => found?.list()).catch(() => null);
    const copies = await list().catch(error => { if (disk) return []; throw error; });
    return [...(disk || []).map(entry => ({ ...entry, onDisk: true })), ...copies]
      .sort((a, b) => b.openedAt - a.openedAt).slice(0, LIMIT);
  }
  const dialog = document.getElementById('recentsDialog');
  const search = document.getElementById('recentSearch');
  const results = document.getElementById('recentList');
  const message = document.getElementById('recentMessage');
  let entries = [];
  function render() {
    const query = search.value.trim().toLocaleLowerCase();
    const matches = entries.filter(entry => `${entry.name}\n${entry.location}`.toLocaleLowerCase().includes(query));
    results.replaceChildren();
    message.textContent = entries.length === 0 ? 'Your recently opened PDFs will appear here.'
      : matches.length === 0 ? 'No PDFs match your search.'
      : `${matches.length} of ${entries.length} recent PDFs`;
    for (const entry of matches) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.className = 'recent-file';
      const name = document.createElement('strong');
      name.textContent = entry.name;
      const location = document.createElement('span');
      location.className = 'recent-location';
      location.textContent = entry.onDisk && !entry.etag ? `Moved or deleted · ${entry.location}` : entry.location;
      button.disabled = Boolean(entry.onDisk && !entry.etag);
      button.append(name, location);
      button.onclick = async () => {
        // File bytes are retained with the entry, so reopening needs no file-picker grant.
        dialog.close();
        try {
          if (entry.onDisk) { await onOpenOnDisk(entry.id); return; }
          let { file, handle } = entry;
          if (handle) {
            // One question covers reading now and saving back later.
            const allowed = await handle.queryPermission({ mode: 'readwrite' }) === 'granted'
              || await handle.requestPermission({ mode: 'readwrite' }) === 'granted'
              || await handle.queryPermission({ mode: 'read' }) === 'granted';
            if (allowed) file = await handle.getFile().catch(() => { throw Error('It may have been moved or deleted.'); });
            else if (!file) throw Error('The browser was not given permission to read it.');
          }
          await onOpen(file, { id: entry.id, location: entry.location, handle: entry.handle });
        }
        catch (error) { onError(`${entry.name} could not be reopened. ${/^(It|The) /.test(error.message) ? error.message : ''} Please choose it with Open PDF.`); }
      };
      item.append(button);
      results.append(item);
    }
  }
  document.getElementById('recentsButton').onclick = async () => {
    entries = [];
    search.value = '';
    results.replaceChildren();
    message.textContent = 'Loading recent PDFs…';
    dialog.showModal();
    search.focus();
    try { entries = await everything(); render(); }
    catch { message.textContent = 'Recent files are unavailable because browser storage could not be accessed.'; }
  };
  document.getElementById('closeRecents').onclick = () => dialog.close();
  search.addEventListener('input', render);
  return { remember };
}
