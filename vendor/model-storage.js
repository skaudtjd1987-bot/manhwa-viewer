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
  const partDB = "lunera-onnx-parts-v1";
  const partTx = (mode, operation) => transaction(mode, operation, partDB);
  const partKey = (manifest, i) => manifest.prefix + ":" + i;
  async function clearParts(manifest) {
    if (manifest?.format !== 1) return;
    await partTx('readwrite', store => {
      let request;
      for (let i = 0; i < manifest.sizes.length; i++) request = store.delete(partKey(manifest, i));
      return request;
    });
  }
  async function writeChunks(url, sizes, readChunk, type) {
    if (kind(url) !== 'onnx' || !sizes.length ||
        sizes.some(n => !Number.isSafeInteger(n) || n <= 0)) throw Error('ONNX 조각 정보 오류');
    const old = await partTx('readonly', store => store.get(url));
    const manifest = {format:1, prefix:url+"::"+crypto.randomUUID(), sizes,
      bytes:sizes.reduce((a,b)=>a+b,0), type:type||'application/octet-stream'};
    try {
      for (let i = 0; i < sizes.length; i++) {
        const value = await readChunk(i);
        const blob = value instanceof Blob ? value : new Blob([value]);
        if (blob.size !== sizes[i] || (i === 0 && new Uint8Array(await blob.slice(0,1).arrayBuffer())[0] !== 8)) {
          throw Error('ONNX 조각 검증 실패');
        }
        const k = partKey(manifest, i);
        await partTx('readwrite', store => store.put(blob, k));
        const saved = await partTx('readonly', store => store.get(k));
        if (saved?.size !== sizes[i]) throw Error('ONNX 조각 재확인 실패: '+i);
      }
      await partTx('readwrite', store => store.put(manifest, url));
    } catch (error) {
      await clearParts(manifest).catch(() => {});
      throw error;
    }
    await clearParts(old).catch(() => {});
  }
  async function readChunks(url) {
    const manifest = await partTx('readonly', store => store.get(url));
    if (manifest?.format !== 1) return;
    let i = 0;
    const stream = new ReadableStream({async pull(controller) {
      if (i >= manifest.sizes.length) { controller.close(); return; }
      try {
        const part = await partTx('readonly', store => store.get(partKey(manifest, i)));
        if (part?.size !== manifest.sizes[i++]) throw Error('ONNX 저장 조각 누락');
        controller.enqueue(new Uint8Array(await part.arrayBuffer()));
      } catch (error) { controller.error(error); }
    }}, {highWaterMark:1});
    return new Response(stream, {headers: {
      'Content-Type':manifest.type, 'Content-Length':String(manifest.bytes)
    }});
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
      const chunks = await readChunks(url).catch(() => null);
      if (chunks) return chunks;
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
      const chunks = await partTx('readonly', s => s.get(url));
      await partTx('readwrite', s => s.delete(url));
      await clearParts(chunks);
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
  return {kind, read, write, writeChunks, remove, runtime};
})();
