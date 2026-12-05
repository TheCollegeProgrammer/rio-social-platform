const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");

test("cross-origin CSRF delivery preserves follow/logout protection", async (t) => {
    process.env.JWT_SECRET = "local-test-secret-for-csrf-regression-only";
    process.env.NODE_ENV = "test";
    const User = require("../models/User");
    const Session = require("../models/Session");
    const Block = require("../models/Block");
    const Mute = require("../models/Mute");
    const FollowRequest = require("../models/FollowRequest");
    const Notification = require("../models/Notification");
    const { signAccess, csrfFor } = require("../utils/tokens");
    const { setAuthCookies } = require("../controllers/auth.controller");
    const app = require("../app");
    const me = new User({ _id: "507f1f77bcf86cd799439011", username: "viewer", following: [] });
    const other = new User({ _id: "507f1f77bcf86cd799439012", username: "other", followers: [] });
    for (const user of [me, other]) user.save = async () => user;
    const sid = "507f1f77bcf86cd799439013";
    let revoked = false;
    t.mock.method(Session, "exists", async () => !revoked);
    t.mock.method(Session, "updateOne", async () => { revoked = true; return {}; });
    t.mock.method(User, "findById", (id) => {
        const user = String(id) === String(me._id) ? me : other;
        const query = Promise.resolve(user);
        query.select = async () => ({ _id: user._id, username: user.username });
        return query;
    });
    for (const Model of [Block, Mute]) t.mock.method(Model, "findOne", () => ({
        select: async () => null
    }));
    t.mock.method(FollowRequest, "deleteOne", async () => ({}));
    t.mock.method(Notification, "create", async () => ({ populate: async () => {} }));
    const server = app.listen(0, "127.0.0.1");
    t.after(() => new Promise((resolve) => server.close(resolve)));
    await once(server, "listening");
    const base = "http://127.0.0.1:" + server.address().port;
    const cookie = "token=" + signAccess(String(me._id), sid);
    const origin = "https://rio-social-platform.vercel.app";
    const req = (path, method = "GET", token, requestOrigin = origin) => fetch(base + path, {
        method, headers: { Cookie: cookie, Origin: requestOrigin,
            ...(token ? { "X-CSRF-Token": token } : {}) }
    });
    const auth = await req("/api/auth/me");
    assert.equal(auth.status, 200);
    assert.equal(auth.headers.get("access-control-allow-origin"), origin);
    assert.match(auth.headers.get("access-control-expose-headers"), /X-CSRF-Token/i);
    assert.equal(auth.headers.get("cache-control"), "no-store");
    const csrf = auth.headers.get("x-csrf-token");
    assert.equal(csrf, csrfFor(sid));
    const follow = "/api/users/" + other._id + "/follow";
    assert.equal((await req(follow, "POST")).status, 403);
    assert.equal((await req(follow, "POST", "wrong")).status, 403);
    const forbidden = await req(follow, "POST", csrf, "https://evil.example");
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.headers.get("x-csrf-token"), null);
    assert.equal((await req("/api/auth/me", "GET", undefined, "https://evil.example")).status, 403);
    const followed = await req(follow, "POST", csrf);
    assert.equal(followed.status, 200);
    assert.equal((await followed.json()).following, true);
    assert.equal(me.following.length, 1);
    assert.equal((await req("/api/auth/logout", "POST")).status, 403);
    const logout = await req("/api/auth/logout", "POST", csrf);
    assert.equal(logout.status, 200);
    assert.equal(revoked, true);
    assert.ok(logout.headers.getSetCookie().some((value) => value.startsWith("token=;")));
    assert.equal((await req("/api/auth/me")).status, 401);
    // New login/refresh responses must expose the NEW session token, even
    // if the request middleware previously supplied the old session's one.
    const headers = new Map();
    const res = { cookie() {}, set(name, value) { headers.set(name, value); return this; } };
    setAuthCookies(res, { userId: String(me._id), sid: "next-session", refreshRaw: "refresh" });
    assert.equal(headers.get("X-CSRF-Token"), csrfFor("next-session"));
    assert.equal(headers.get("Cache-Control"), "no-store");
});
