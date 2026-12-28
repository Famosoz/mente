// Sincronização com a conta Google (Firebase). O aparelho continua sendo a cópia de trabalho:
// cada nota, pasta, quadro, meta, evento e dia do diário vira um documento em usuarios/{uid}/itens, e só o que mudou é enviado.
// Quem protege os dados são as regras do Firestore; os valores abaixo são públicos por natureza.
const FIREBASE = {
  apiKey: 'AIzaSyCMnt-eEIbH-Mb89Kl2pKE2ah01tmVIiGU',
  authDomain: 'mente-a68f42.firebaseapp.com',
  projectId: 'mente-a68f42',
  appId: '1:744718920896:web:d18a7a3dac8fefbba99125'
};
const LISTS = {n:'notes', f:'folders', b:'boards', g:'goals', e:'agenda', d:'diary', l:'locks', t:'topics', m:'media', r:'routine', c:'market', p:'buys', k:'mkcfg'};

const pipe = (blob, stream) => new Response(blob.stream().pipeThrough(stream));
const pack = async text => new Uint8Array(await pipe(new Blob([text]), new CompressionStream('gzip')).arrayBuffer());
const unpack = blob => pipe(blob, new DecompressionStream('gzip')).text();

// write(chave, documento) devolve uma promessa que termina quando a nuvem confirma
function createSync(uid, write, onError = () => {}){
  if (data.sync?.uid !== uid) data.sync = {uid, sent:{}};
  const sent = data.sync.sent, flying = {};
  const find = key => data[LISTS[key[0]]].find(x => x.id === key.slice(2));
  const json = x => x ? JSON.stringify(x) : null; // null = não existe (ou foi excluído)

  function send(key){
    const value = json(find(key));
    if (flying[key] === value || (sent[key] ?? null) === value) return;
    flying[key] = value;
    write(key, value === null ? {deleted:true, updated:Date.now()} : {deleted:false, json:value, updated:Date.now()})
      .then(() => { if (value === null) delete sent[key]; else sent[key] = value; if (flying[key] === value) delete flying[key]; persist(); })
      .catch(e => { delete flying[key]; onError(e); });
  }
  function push(){
    const keys = new Set([...Object.keys(sent), ...Object.keys(flying)]);
    for (const [k, list] of Object.entries(LISTS))
      for (const x of data[list]) if (!(k === 'n' && isBlank(x))) keys.add(k + '_' + x.id);
    keys.forEach(send);
  }
  // recebe um documento da nuvem; devolve true se mudou algo neste aparelho
  function incoming(key, doc){
    const list = data[LISTS[key[0]]]; if (!list) return false;
    const local = find(key), mine = json(local), theirs = doc.deleted ? null : doc.json;
    const known = sent[key] ?? null;
    const remember = () => { if (theirs === null) delete sent[key]; else sent[key] = theirs; };
    if (mine === theirs){ remember(); return false; }
    // este aparelho tem mudança ainda não enviada: vale a mais recente
    if (mine !== known){
      const theirTime = theirs === null ? doc.updated : JSON.parse(theirs).updated;
      if (theirs === known || !(theirTime > (local?.updated ?? Date.now()))) return false;
    }
    remember();
    const i = list.findIndex(x => x.id === key.slice(2));
    if (theirs === null){ if (i >= 0) list.splice(i, 1); }
    else if (i >= 0) list[i] = JSON.parse(theirs);
    else list.push(JSON.parse(theirs));
    return true;
  }
  return {push, incoming};
}
async function startSync(){
  await dataReady; // só sincroniza depois de ler o que já está no aparelho
  const base = 'https://www.gstatic.com/firebasejs/12.6.0/firebase-';
  const [{initializeApp}, A, F] = await Promise.all(['app','auth','firestore'].map(m => import(base + m + '.js')));
  const app = initializeApp(FIREBASE), auth = A.getAuth(app), db = F.getFirestore(app);
  const avatar = document.getElementById('avatar');
  let stop = () => {}, timer = null, stale = false;

  const typing = () => document.activeElement?.matches('input, textarea, [contenteditable="plaintext-only"]') || drag;
  const refresh = () => { if (typing()){ stale = true; return; } stale = false; render(); };
  document.addEventListener('focusout', () => setTimeout(() => { if (stale) refresh(); }, 100));

  const signIn = async () => {
    try { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); }
    catch (e) { if (!['auth/popup-closed-by-user','auth/cancelled-popup-request'].includes(e.code)) alert('Não consegui entrar: ' + e.code); }
  };

  A.onAuthStateChanged(auth, user => {
    stop(); onSave = () => {}; remotePhotos = null; remoteCopies = null;
    avatar.title = user ? 'Sincronizando como ' + user.email : 'Perfil';
    account = {ready:true, user, signIn, signOut:() => A.signOut(auth)};
    if (page === 'perfil') render();
    avatar.classList.toggle('on', !!user);
    if (!user) return;
    const photo = id => F.doc(db, 'usuarios', user.uid, 'fotos', id);
    remotePhotos = {
      put: (id, src) => F.setDoc(photo(id), {src}),
      get: async id => (await F.getDoc(photo(id))).data()?.src,
      del: id => F.deleteDoc(photo(id))
    };
    // cópias na nuvem: o resumo fica em "copias" e o conteúdo (compactado, em pedaços) em "copiasDados"
    const meta = id => F.doc(db, 'usuarios', user.uid, 'copias', id);
    const part = (id, i) => F.doc(db, 'usuarios', user.uid, 'copiasDados', id + '_' + i);
    const list = async () => (await F.getDocsFromServer(F.collection(db, 'usuarios', user.uid, 'copias'))).docs.map(d => ({id:d.id, ...d.data()}));
    remoteCopies = {
      list,
      put: async (id, info, body) => {
        const bytes = await pack(body), size = 900000, parts = Math.ceil(bytes.length / size);
        for (let i = 0; i < parts; i++) await F.setDoc(part(id, i), {b:F.Bytes.fromUint8Array(bytes.slice(i * size, (i + 1) * size))});
        await F.setDoc(meta(id), {...info, parts}); // o resumo vai por último: cópia pela metade não aparece
        const all = (await list()).sort((a, b) => a.id < b.id ? -1 : 1), keep = copiesToKeep(all.map(c => c.id));
        for (const c of all) if (!keep.has(c.id)){ await F.deleteDoc(meta(c.id)); for (let i = 0; i < c.parts; i++) await F.deleteDoc(part(c.id, i)); }
      },
      get: async id => {
        const info = (await F.getDoc(meta(id))).data(); if (!info) return null;
        const chunks = [];
        for (let i = 0; i < info.parts; i++) chunks.push((await F.getDoc(part(id, i))).data().b.toUint8Array());
        return {...info, body:await unpack(new Blob(chunks))};
      }
    };
    cloudCopyLast();
    uploadPhotos(); loadPhotos();
    const items = F.collection(db, 'usuarios', user.uid, 'itens');
    const fail = e => {
      if (e.code === 'permission-denied'){ alert('Essa conta Google não tem acesso à sincronização do MENTE.'); A.signOut(auth); }
      else console.warn('Sincronização:', e.code || e.message);
    };
    const sync = createSync(user.uid, (key, doc) => F.setDoc(F.doc(items, key), doc), fail);
    const send = async () => { await persist(); sync.push(); }; // junta antes o que outra cópia do app gravou: nunca envia dado velho
    const later = () => { clearTimeout(timer); timer = setTimeout(send, 1500); };
    let first = true;
    const unsubscribe = F.onSnapshot(items, {includeMetadataChanges:true}, async snap => {
      // sem resposta do servidor ainda, não dá para saber o que já existe na nuvem
      if (first && snap.metadata.fromCache) return;
      await persist();
      const before = contentCopy(), count = () => Object.values(LISTS).reduce((n, k) => n + data[k].length, 0), had = count();
      let changed = false;
      snap.docChanges().forEach(c => { if (!c.doc.metadata.hasPendingWrites && c.type !== 'removed') changed = sync.incoming(c.doc.id, c.doc.data()) || changed; });
      if (first){ first = false; snap.docs.forEach(d => { changed = sync.incoming(d.id, d.data()) || changed; }); onSave = later; sync.push(); }
      if (changed) keepCopy('antes de sincronizar', count() < had ? 0 : 120000, before); // o que a nuvem trocou ainda dá para buscar
      persist(); undoReset(); // o que veio da nuvem não entra no desfazer
      if (changed) refresh();
    }, fail);
    const leave = () => { if (document.visibilityState === 'hidden' && !first) send(); };
    document.addEventListener('visibilitychange', leave);
    stop = () => { unsubscribe(); clearTimeout(timer); document.removeEventListener('visibilitychange', leave); };
  });
}
if (location.protocol.startsWith('http')){
  const begin = () => startSync().catch(e => console.warn('Sincronização indisponível:', e.message));
  const later = () => setTimeout(begin, 1500);
  document.readyState === 'complete' ? later() : addEventListener('load', later);
}
