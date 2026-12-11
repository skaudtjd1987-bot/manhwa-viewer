// The page and module workers address the same installed files by their original URL.
globalThis.luneraModelStorage = (() => {
  function kind(key) {
    const url = typeof key === 'string' ? key : key?.url;
    const match = /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/main\/(?:[\w.-]+\/)*[\w.-]+\.(json|onnx)$/.exec(url);
    return match?.[1];
  }
  async function transaction(mode, operation, name = "lunera-model-json-v1") {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('files');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('files', mode);
        const req = operation(tx.objectStore('files'));
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error || Error('모델 저장 중단'));
        tx.onerror = () => reject(tx.error || req.error);
      });
    } finally { db.close(); }
  }
  function localKey(url) {
    return location.origin + '/.lunera-model-files/v1/' + encodeURIComponent(url);
  }
  async function read(key) {
    const url = typeof key === 'string' ? key : key?.url;
    if (kind(url) === 'onnx') {
      let blob;
      try { blob = await transaction('readonly', s => s.get(url)); } catch (_) {}
      if (blob instanceof Blob && blob.size) {
        return new Response(blob, {headers: {
          'Content-Type': blob.type || 'application/octet-stream', 'Content-Length': String(blob.size)
        }});
      }
      return (await caches.open('lmp-ml-files-v1')).match(localKey(url));
    }
    if (kind(url) !== 'json') return;
    const bytes = await transaction('readonly', s => s.get(url));
    if (bytes) return new Response(bytes, { headers: { 'Content-Type': 'application/json', 'Content-Length': String(bytes.byteLength) } });
  }
  async function write(url, response) {
    if (kind(url) === 'onnx') {
      const expected = Number(response.headers.get('Content-Length'));
      if (!Number.isSafeInteger(expected) || expected <= 0) throw Error('ONNX 저장 크기 오류');
      const validBlob = async blob => blob instanceof Blob && blob.size === expected &&
        new Uint8Array(await blob.slice(0, 1).arrayBuffer())[0] === 8;
      if (expected <= 128 * 1024 * 1024) {
        // WebKit can acknowledge CacheStorage.put while match returns an
        // unusable binary response. Commit standard packs in IndexedDB.
        const blob = await response.blob();
        if (!await validBlob(blob)) throw Error('ONNX 저장 크기 또는 헤더 오류');
        await transaction('readwrite', s => s.put(blob, url));
        if (!await validBlob(await transaction('readonly', s => s.get(url)))) {
          await transaction('readwrite', s => s.delete(url));
          throw Error('ONNX 저장 재확인 실패');
        }
        return;
      }
      const cache = await caches.open('lmp-ml-files-v1'), key = localKey(url);
      await cache.put(key, response);
      const saved = await cache.match(key);
      let verified = false;
      if (saved?.status === 200 && saved.body) {
        const reader = saved.body.getReader();
        try {
          const {value} = await reader.read();
          verified = Number(saved.headers.get('Content-Length')) === expected && value?.[0] === 8;
        } finally { await reader.cancel().catch(() => {}); }
      }
      if (!verified) {
        await cache.delete(key);
        throw Error('ONNX 저장 재확인 실패');
      }
      return;
    }
    const bytes = await response.arrayBuffer();
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== 'object') throw Error('모델 JSON 형식 오류');
    await transaction('readwrite', s => s.put(bytes, url));
    const saved = await transaction('readonly', s => s.get(url));
    const expected = new Uint8Array(bytes), actual = new Uint8Array(saved);
    if (actual.length !== expected.length || expected.some((v, i) => actual[i] !== v)) throw Error('모델 JSON 저장 재확인 실패');
  }
  async function remove(url) {
    if (kind(url) === 'json') await transaction('readwrite', s => s.delete(url));
    if (kind(url) === 'onnx') {
      try { await transaction('readwrite', s => s.delete(url)); }
      finally { await (await caches.open('lmp-ml-files-v1')).delete(localKey(url)); }
    }
  }
  const runtimeDB = "lunera-ai-runtime-v1";
  const runtime = {
    async get(key) { return transaction('readonly', store => store.get(key), runtimeDB); },
    async put(key, value) { await transaction('readwrite', store => store.put(value, key), runtimeDB); },
    async keys() { return transaction('readonly', store => store.getAllKeys(), runtimeDB); }
  };
  return {kind, read, write, remove, runtime};
})();
