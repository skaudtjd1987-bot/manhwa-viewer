import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {runInNewContext} from "node:vm";

const code = await readFile(new URL("../sw.js", import.meta.url), "utf8");
const app = "https://example.test/studio/lunera-multiplayer/";
const alias = "onnxruntime-common/+esm";
const pin = "onnxruntime-common@1.22.0-dev.20250409-89f8206ba4/+esm";
const cdn = "https://cdn.jsdelivr.net/npm/";
const stored = new Map();
const network = [];
const written = [];
const env = {
  URL, Headers, Response, Request,
  self: {addEventListener() {}, registration: {scope: app}},
  caches: {open: async () => ({
    match: async (key, opts) => {
      assert.equal(opts?.ignoreVary, true);
      return stored.get(key)?.clone();
    },
    put: async (key, response) => {
      written.push(response.headers.get('vary'));
      stored.set(key, response.clone());
    }
  })},
  fetch: async key => {
    network.push(key);
    return new Response('import "/npm/' + alias + '";', {headers: {'Content-Length': "99", Vary: "Origin"}});
  }
};
const resolve = runInNewContext(code + "\nlmpRuntimeResponse", env);
const rel = "vendor/ai-runtime/";
assert.equal((await resolve(rel + alias, true)).status, 503);
assert.equal((await resolve(rel + "unknown/+esm", false)).status, 404);
assert.deepEqual(network, []);
const response = await resolve(rel + alias, false);
assert.equal(response.headers.get("content-type"), "text/javascript");
assert.equal(response.headers.has("content-length"), false);
assert.equal(await response.text(), 'import "/studio/lunera-multiplayer/' + rel + pin + '";');
assert.deepEqual(network, [cdn + pin]);
assert.deepEqual(written, [null]);
assert.equal((await resolve(rel + pin, true)).status, 200);
assert.deepEqual(network, [cdn + pin]);
console.log("PASS pinned ONNX dependency, local rewrite, cache-only offline route");
