import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { backendConfig } from "../src/services/backendConfig.js";

test("production ignores an old external API setting and stays on the site's origin", () => {
    const config = backendConfig({ production: true,
        apiUrl: "https://rio-social-platform.onrender.com/api",
        pageOrigin: "https://rio-social-platform.vercel.app" });
    assert.equal(config.api, "/api");
    assert.equal(config.health, "/health");
    assert.equal(config.origin, "");
    assert.equal(config.socket, "https://rio-social-platform.vercel.app");
    assert.equal(config.share, "https://rio-social-platform.vercel.app/share/posts");
    assert.deepEqual(config.socketOptions, { transports: ["polling"], upgrade: false, addTrailingSlash: false });
    for (const path of [config.api, config.health, config.origin + "/socket.io/"]) {
        assert.equal(new URL(path, "https://rio-social-platform.vercel.app").origin,
            "https://rio-social-platform.vercel.app");
    }
});

test("development still supports local and remote Express servers", () => {
    const local = backendConfig();
    assert.equal(local.api, "http://localhost:3000/api");
    assert.equal(local.health, "http://localhost:3000/health");
    assert.deepEqual(local.socketOptions, {});
    const remote = backendConfig({ apiUrl: "https://backend.example///" });
    assert.equal(remote.api, "https://backend.example/api");
    assert.equal(remote.share, "https://backend.example/posts");
});

test("Vercel proxies backend paths before the SPA fallback and disables caching", () => {
    const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url)));
    const fallback = config.rewrites.at(-1);
    assert.equal(fallback.destination, "/index.html");
    const cases = [
        ["/health", "/health"], ["/api/:path*", "/api/:path*"],
        ["/socket.io/:path*", "/socket.io/:path*"],
        ["/socket.io", "/socket.io/"],
        ["/uploads/:path*", "/uploads/:path*"], ["/share/posts/:id", "/posts/:id"]
    ];
    for (const [source, target] of cases) {
        const rule = config.rewrites.find((r) => r.source === source);
        assert.equal(rule?.destination, "https://rio-social-platform.onrender.com" + target);
    }
    const spa = new RegExp("^" + fallback.source + "$");
    for (const path of ["/", "/login", "/users/123", "/posts/123", "/settings"]) assert.ok(spa.test(path));
    for (const path of ["/health", "/api/auth/me", "/socket.io/", "/uploads/a.png", "/share/posts/1", "/assets/app.js"]) {
        assert.equal(spa.test(path), false);
    }
    assert.ok(config.headers.some((r) => r.headers.some((h) =>
        h.key === "Cache-Control" && h.value.includes("no-store"))));
});
