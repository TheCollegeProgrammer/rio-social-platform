import test from "node:test";
import assert from "node:assert/strict";

const response = (status, body = {}, token = "") => new Response(JSON.stringify(body), {
    status, headers: token ? { "X-CSRF-Token": token } : {}
});
let sequence = 0;
const load = () => import("../src/services/http.js?test=" + sequence++);

test("cross-domain follow and logout work without readable API cookies", async (t) => {
    t.mock.method(globalThis, "fetch", async (url, options) => {
        assert.equal(options.credentials, "include");
        if (url.endsWith("/auth/me")) return response(200, { user: {} }, "session-a");
        assert.equal(options.headers["X-CSRF-Token"], "session-a");
        return response(200, { following: true }, "session-a");
    });
    const { apiRequest } = await load();
    assert.equal((await apiRequest("/users/other/follow", { method: "POST" })).following, true);
    await apiRequest("/auth/logout", { method: "POST" });
    const calls = globalThis.fetch.mock.calls;
    assert.equal(calls.length, 3);
    assert.ok(calls[0].arguments[0].endsWith("/auth/me"));
});

test("a page reload bootstraps concurrent mutations with one session request", async (t) => {
    let bootstraps = 0;
    t.mock.method(globalThis, "fetch", async (url, options) => {
        if (url.endsWith("/auth/me")) {
            bootstraps++;
            return response(200, {}, "current");
        }
        assert.equal(options.headers["X-CSRF-Token"], "current");
        return response(200);
    });
    const { apiRequest } = await load();
    await Promise.all([apiRequest("/a", { method: "POST" }), apiRequest("/b", { method: "DELETE" })]);
    assert.equal(bootstraps, 1);
});

test("session switches in another tab recover once from CSRF rejection", async (t) => {
    const tokens = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        if (url.endsWith("/auth/me")) return response(200, {}, "old");
        tokens.push(options.headers["X-CSRF-Token"]);
        return tokens.length === 1
            ? response(403, { errors: ["Invalid or missing CSRF token"] }, "new")
            : response(200);
    });
    const { apiRequest } = await load();
    await apiRequest("/users/other/follow", { method: "POST" });
    assert.deepEqual(tokens, ["old", "new"]);
});

test("expired access refreshes once and uses the renewed CSRF token", async (t) => {
    let tries = 0;
    t.mock.method(globalThis, "fetch", async (url, options) => {
        if (url.endsWith("/auth/me")) return response(401);
        if (url.endsWith("/auth/refresh")) return response(200, {}, "renewed");
        tries++;
        if (tries === 1) return response(401, { errors: ["Session expired"] });
        assert.equal(options.headers["X-CSRF-Token"], "renewed");
        return response(200);
    });
    const { apiRequest } = await load();
    await apiRequest("/users/other/follow", { method: "POST" });
    assert.equal(tries, 2);
});

test("ordinary forbidden responses are never retried", async (t) => {
    let mutations = 0;
    t.mock.method(globalThis, "fetch", async (url) => {
        if (url.endsWith("/auth/me")) return response(200, {}, "token");
        mutations++;
        return response(403, { errors: ["Not authorized"] });
    });
    const { apiRequest } = await load();
    await assert.rejects(apiRequest("/posts/other", { method: "DELETE" }), /Not authorized/);
    assert.equal(mutations, 1);
});

test("logout clears the previous token before the next account logs in", async (t) => {
    let current = "first";
    t.mock.method(globalThis, "fetch", async (url, options) => {
        if (url.endsWith("/auth/me")) return response(200, {}, current);
        assert.equal(options.headers["X-CSRF-Token"], current);
        return response(200, {}, current);
    });
    const { apiRequest } = await load();
    await apiRequest("/auth/logout", { method: "POST" });
    current = "second";
    await apiRequest("/auth/login", { method: "POST" });
});
