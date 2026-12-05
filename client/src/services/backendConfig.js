// Production traffic stays on the frontend origin. Vercel forwards these
// paths server-side so browser privacy settings do not block our own API.
export function backendConfig({ production = false, apiUrl, pageOrigin = "" } = {}) {
    const base = (production ? "/api" : apiUrl || "http://localhost:3000/api").replace(/\/+$/, "");
    const api = base.endsWith("/api") ? base : `${base}/api`;
    const origin = api.replace(/\/api$/, "");
    return {
        api,
        origin,
        health: `${origin}/health`,
        socket: production ? pageOrigin : origin,
        share: production ? `${pageOrigin}/share/posts` : `${origin}/posts`,
        // HTTP long-polling carries the same first-party cookies through
        // the reverse proxy; no direct Render WebSocket request is made.
        socketOptions: production ? { transports: ["polling"], upgrade: false, addTrailingSlash: false } : {}
    };
}

export const backend = backendConfig({
    production: import.meta.env?.PROD,
    apiUrl: import.meta.env?.PROD ? undefined : import.meta.env?.VITE_API_URL,
    pageOrigin: typeof window === "undefined" ? "" : window.location.origin
});
