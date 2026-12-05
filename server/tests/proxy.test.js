const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const express = require("express");
const cookieParser = require("cookie-parser");
const { io: client } = require("socket.io-client");

test("same-origin proxy preserves auth, CSRF and Socket.IO polling cookies", async (t) => {
    process.env.JWT_SECRET = "test-only-proxy-secret-at-least-32-characters";
    process.env.NODE_ENV = "test";
    const Session = require("../models/Session");
    const { initSocket } = require("../socket");
    const { setAuthCookies, logout } = require("../controllers/auth.controller");
    const protect = require("../middleware/auth.middleware");
    const csrf = require("../middleware/csrf.middleware");
    const userId = "507f1f77bcf86cd799439011";
    const sid = "507f1f77bcf86cd799439013";
    let revoked = false;
    t.mock.method(Session, "exists", async () => !revoked);
    t.mock.method(Session, "updateOne", async () => { revoked = true; return {}; });
    const app = express();
    app.use(cookieParser());
    app.get("/health", (req, res) => res.json({ status: "ok" }));
    app.use("/api", csrf(["http://site.example"]));
    app.post("/api/auth/login", (req, res) => {
        setAuthCookies(res, { userId, sid, refreshRaw: "refresh" });
        res.json({ message: "Login successful" });
    });
    app.get("/api/auth/me", protect, (req, res) => res.json({ user: { _id: req.user.id } }));
    app.post("/api/users/other/follow", protect, (req, res) => res.json({ following: true }));
    app.post("/api/auth/logout", logout);
    const upstream = http.createServer(app);
    const io = initSocket(upstream);
    upstream.listen(0, "127.0.0.1");
    await once(upstream, "listening");
    // Plain HTTP reverse proxy: forward paths, queries, cookies, headers,
    // response status and Set-Cookie, as the external rewrites must do.
    const proxy = http.createServer((req, res) => {
        const url = new URL(req.url, "http://site.example");
        const exact = require("../../client/vercel.json").rewrites.find((r) => r.source === url.pathname);
        const path = exact ? new URL(exact.destination).pathname + url.search : req.url;
        const forward = http.request({ hostname: "127.0.0.1", port: upstream.address().port,
            path, method: req.method, headers: req.headers }, (reply) => {
            res.writeHead(reply.statusCode, reply.headers);
            reply.pipe(res);
        });
        forward.on("error", () => res.destroy());
        req.pipe(forward);
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    t.after(async () => {
        await new Promise((resolve) => io.close(resolve));
        proxy.closeAllConnections();
        await new Promise((resolve) => proxy.close(resolve));
    });
    const origin = "http://127.0.0.1:" + proxy.address().port;
    assert.equal((await fetch(origin + "/health")).status, 200);
    const login = await fetch(origin + "/api/auth/login", { method: "POST" });
    const cookies = login.headers.getSetCookie();
    assert.ok(cookies.every((c) => !/;\s*domain=/i.test(c)));
    const cookie = cookies.map((c) => c.split(";")[0]).join("; ");
    const me = await fetch(origin + "/api/auth/me", { headers: { Cookie: cookie } });
    assert.equal(me.status, 200);
    const token = me.headers.get("x-csrf-token");
    assert.ok(token);
    const mutate = (path, security = true) => fetch(origin + path, { method: "POST",
        headers: { Cookie: cookie, ...(security ? { "X-CSRF-Token": token } : {}) } });
    assert.equal((await mutate("/api/users/other/follow", false)).status, 403);
    assert.equal((await mutate("/api/users/other/follow")).status, 200);
    const { backendConfig } = await import("../../client/src/services/backendConfig.js");
    const socket = client(origin, { ...backendConfig({ production: true, pageOrigin: origin }).socketOptions,
        extraHeaders: { Cookie: cookie }, reconnection: false, timeout: 3000 });
    t.after(() => socket.disconnect());
    await new Promise((resolve, reject) => {
        socket.once("connect", resolve);
        socket.once("connect_error", reject);
    });
    assert.equal(socket.io.engine.transport.name, "polling");
    const received = once(socket, "notification:new");
    io.to("user:" + userId).emit("notification:new", { type: "follow" });
    assert.equal((await received)[0].type, "follow");
    socket.disconnect();
    const signedOut = await mutate("/api/auth/logout");
    assert.equal(signedOut.status, 200);
    assert.ok(signedOut.headers.getSetCookie().some((c) => c.startsWith("token=;")));
    assert.equal((await fetch(origin + "/api/auth/me", { headers: { Cookie: cookie } })).status, 401);
});
