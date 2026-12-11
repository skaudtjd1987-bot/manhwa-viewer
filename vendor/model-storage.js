// The page and module workers address the same installed files by their original URL.
globalThis.luneraModelStorage = (() => {
  function kind(key) {
    const url = typeof key === 'string' ? key : key?.url;
    const match = /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/main\/(?:[\w.-]+\/)*[\w.-]+\.(json|onnx)$/.exec(url);
    return match?.[1];
  }
  async function transaction(mode, operation) {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('lunera-model-json-v1', 1);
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
    if (kind(url) === 'onnx') return (await caches.open('lmp-ml-files-v1')).match(localKey(url));
    if (kind(url) !== 'json') return;
    const bytes = await transaction('readonly', s => s.get(url));
    if (bytes) return new Response(bytes, { headers: { 'Content-Type': 'application/json', 'Content-Length': String(bytes.byteLength) } });
  }
  async function write(url, response) {
    if (kind(url) === 'onnx') {
      const cache = await caches.open('lmp-ml-files-v1');
      const key = localKey(url), expected = Number(response.headers.get('Content-Length'));
      if (!Number.isSafeInteger(expected) || expected <= 0) throw Error('ONNX 저장 크기 오류');
      await cache.put(key, response);
      const saved = await cache.match(key);
      let verified = false;
      if (saved?.status === 200 && saved.body) {
        if (expected <= 128 * 1024 * 1024) {
          const blob = await saved.blob();
          verified = blob.size === expected && new Uint8Array(await blob.slice(0, 1).arrayBuffer())[0] === 8;
        } else {
          const reader = saved.body.getReader();
          try {
            const {value} = await reader.read();
            verified = Number(saved.headers.get('Content-Length')) === expected && value?.[0] === 8;
          } finally { await reader.cancel().catch(() => {}); }
        }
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
    if (kind(url) === 'onnx') await (await caches.open('lmp-ml-files-v1')).delete(localKey(url));
  }
  return {kind, read, write, remove};
})();
