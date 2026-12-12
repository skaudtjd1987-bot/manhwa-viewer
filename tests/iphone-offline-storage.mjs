import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";

const engine = { chromium, webkit }[process.env.LUNERA_BROWSER || "chromium"];
assert.ok(engine);
const profile = await mkdtemp(join(tmpdir(), "lunera-model-"));
const js = await readFile(new URL("../vendor/model-storage.js", import.meta.url));
const server = createServer((req, res) => {
  res.setHeader("Content-Type", req.url === "/model-storage.js" ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8");
  res.end(req.url === "/model-storage.js" ? js : '<script src="/model-storage.js"></script>');
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
const model = "https://huggingface.co/Xenova/opus-mt-ja-en/resolve/main/onnx/encoder_model_quantized.onnx";
const contents = [8, 5, 1];
let context;
const launch = () => engine.launchPersistentContext(profile, { headless: true });
try {
  context = await launch();
  let page = context.pages()[0];
  await page.goto(origin);
  await page.evaluate(async ({model, contents}) => {
    const body = new Blob([Uint8Array.from(contents)], {type: "application/octet-stream"});
    await globalThis.luneraModelStorage.write(model, new Response(body, {
      headers: {"Content-Type": body.type, "Content-Length": String(contents.length)}
    }));
  }, {model, contents});
  await page.evaluate(async model => {
    const url = model.replace("encoder_", "decoder_");
    const chunks = [[8, 5], [1, 2, 3]];
    await globalThis.luneraModelStorage.writeChunks(url, [2, 3], async i => Uint8Array.from(chunks[i]));
  }, model);
  await context.close();
  context = await launch();
  page = context.pages()[0];
  await page.goto(origin);
  assert.deepEqual(await page.evaluate(async model => {
    const hit = await globalThis.luneraModelStorage.read(model);
    return [...new Uint8Array(await hit.arrayBuffer())];
  }, model), contents);
  assert.equal(await page.evaluate(async model => {
    let rejected = false;
    try {
      await globalThis.luneraModelStorage.write(model, new Response(new Blob([new Uint8Array([8, 5])]), {
        headers: {"Content-Length": "3"}
      }));
    } catch { rejected = true; }
    const hit = await globalThis.luneraModelStorage.read(model);
    const bytes = new Uint8Array(await hit.arrayBuffer());
    await globalThis.luneraModelStorage.remove(model);
    return rejected && bytes.length === 3 && bytes[2] === 1 && !await globalThis.luneraModelStorage.read(model);
  }, model), true);
  assert.deepEqual(await page.evaluate(async model => {
    const url = model.replace("encoder_", "decoder_");
    const hit = await globalThis.luneraModelStorage.read(url);
    const result = [...new Uint8Array(await hit.arrayBuffer())];
    await globalThis.luneraModelStorage.remove(url);
    if (await globalThis.luneraModelStorage.read(url)) throw Error("chunked model not deleted");
    return result;
  }, model), [8, 5, 1, 2, 3]);
  console.log("PASS", engine.name(), "ONNX Blob persisted across restart; truncated body rejected without overwriting valid data");
} finally {
  await context?.close();
  await new Promise(resolve => server.close(resolve));
  await rm(profile, {recursive: true, force: true});
}
