import test from "node:test";
import assert from "node:assert/strict";
import { createCsrfStore } from "../src/services/csrf.js";
import { progressUpload } from "../src/services/uploadProgress.js";

test("multipart uploads bootstrap CSRF, recover stale tokens and report progress", async (t) => {
    const sent = [];
    const progress = [];
    const csrf = createCsrfStore("https://api.example/api");
    t.mock.method(globalThis, "fetch", async () =>
        new Response("{}", { headers: { "X-CSRF-Token": "old" } }));
    class FakeXHR {
        upload = {};
        headers = {};
        open(method, url) { this.method = method; this.url = url; }
        setRequestHeader(key, value) { this.headers[key] = value; }
        getResponseHeader() { return "new"; }
        send(body) {
            sent.push(this);
            assert.ok(body instanceof FormData);
            assert.equal(this.withCredentials, true);
            this.status = sent.length === 1 ? 403 : 201;
            this.responseText = JSON.stringify(sent.length === 1
                ? { errors: ["Invalid or missing CSRF token"] } : { post: { _id: "post" } });
            queueMicrotask(() => {
                this.upload.onprogress({ lengthComputable: true, loaded: 1, total: 2 });
                this.onload();
                this.onloadend();
            });
        }
    }
    const previous = globalThis.XMLHttpRequest;
    globalThis.XMLHttpRequest = FakeXHR;
    t.after(() => {
        if (previous === undefined) delete globalThis.XMLHttpRequest;
        else globalThis.XMLHttpRequest = previous;
    });
    const data = await progressUpload("https://api.example/api", "/posts/image", new FormData(),
        { onProgress: (p) => progress.push(p) }, csrf, () => {}, () => true);
    assert.equal(data.post._id, "post");
    assert.deepEqual(sent.map((x) => x.headers["X-CSRF-Token"]), ["old", "new"]);
    assert.deepEqual(progress, [50, 50]);
});

test("cancellation while bootstrapping never starts an upload", async (t) => {
    const controller = new AbortController();
    t.mock.method(globalThis, "fetch", async () => {
        controller.abort();
        return new Response("{}", { headers: { "X-CSRF-Token": "token" } });
    });
    const csrf = createCsrfStore("https://api.example/api");
    await assert.rejects(progressUpload("https://api.example/api", "/posts/image", new FormData(),
        { signal: controller.signal }, csrf, () => {}, () => true), { name: "AbortError" });
});
