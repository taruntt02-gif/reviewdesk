// ReviewDesk dev only: a small in-memory stand-in for the claude.ai page runtime (db, user, assets, comments),
// so the desk can be tried from a local file. Never publish this file.
(() => {
  const cols = new Map();               // collection path -> Map(id -> data)
  const subs = [];                      // {path, next, prev: Map}
  const col = p => { if (!cols.has(p)) cols.set(p, new Map()); return cols.get(p); };
  const snapOf = (id, data) => ({id, exists: data != null, data: () => (data == null ? undefined : JSON.parse(JSON.stringify(data))), metadata: {fromCache: false, hasPendingWrites: false}});
  function deliver(s) {
    const cur = col(s.path); const changes = [];
    for (const [id, d] of cur) { const was = s.prev.get(id); if (was === undefined) changes.push({type: 'added', doc: snapOf(id, d)}); else if (JSON.stringify(was) !== JSON.stringify(d)) changes.push({type: 'modified', doc: snapOf(id, d)}); }
    for (const [id, d] of s.prev) if (!cur.has(id)) changes.push({type: 'removed', doc: snapOf(id, d)});
    s.prev = new Map([...cur].map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
    if (!changes.length && s.sent) return; s.sent = true;
    const docs = [...cur].map(([id, d]) => snapOf(id, d));
    s.next({docs, size: docs.length, empty: !docs.length, docChanges: () => changes, metadata: {fromCache: false, hasPendingWrites: false}});
  }
  const notify = path => setTimeout(() => subs.filter(s => s.path === path).forEach(deliver), 5);
  const docRef = (path, id) => ({
    id, path: path + '/' + id,
    get: async () => snapOf(id, col(path).get(id)),
    set: async d => { col(path).set(id, JSON.parse(JSON.stringify(d))); window.__writes.push(['set', path, id]); notify(path); },
    update: async d => { const c = col(path); if (!c.has(id)) throw {code: 'invalid_argument', message: 'no such document'}; c.set(id, {...c.get(id), ...JSON.parse(JSON.stringify(d))}); window.__writes.push(['update', path, id, Object.keys(d)]); notify(path); },
    delete: async () => { col(path).delete(id); window.__writes.push(['delete', path, id]); notify(path); }
  });
  const db = {
    collection: path => ({path, doc: id => docRef(path, id || Math.random().toString(36).slice(2)),
      onSnapshot: (next) => { const s = {path, next, prev: new Map()}; subs.push(s); setTimeout(() => deliver(s), 20); return () => subs.splice(subs.indexOf(s), 1); }})
  };
  window.__writes = []; window.__sent = [];
  window.__db = {put: (path, id, d) => { col(path).set(id, d); notify(path); }, get: (path) => Object.fromEntries(col(path))};
  const caps = {
    db,
    user: {id: async () => 'u_test', me: async () => ({id: 'u_test', name: 'Tester'}), profiles: async ids => Object.fromEntries(ids.map(i => [i, {name: i === 'u_test' ? 'Tester' : 'Teammate'}])), isOwner: async () => true, canEdit: async () => true, can: async () => true},
    assets: {upload: async blob => { const id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''); return {id, url: '/_blob/' + id, sizeBytes: blob.size, contentType: blob.type}; }},
    comments: {canSendToClaude: async () => 'available', anchorFor: async () => ({path: 'body', x: 0, y: 0}), sendToClaude: async t => { window.__sent.push(t); return {threadId: 't1', commentId: 'c1'}; }}
  };
  window.claude = {use: async n => { await new Promise(r => setTimeout(r, 30)); return caps[n] || null; }};
})();
