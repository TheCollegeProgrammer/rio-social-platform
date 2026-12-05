// The SPA and API may use different domains. Never read the API's cookies
// through document.cookie; CORS exposes only this non-authentication token.
export function createCsrfStore(apiUrl) {
    let token = "";
    let pending = null;
    let generation = 0;

    const capture = (response) => {
        const next = response.headers.get("X-CSRF-Token");
        if (next) { token = next; generation += 1; }
    };

    const clear = () => { token = ""; generation += 1; pending = null; };

    const get = async () => {
        if (token) return token;
        if (!pending) {
            const current = generation;
            const load = fetch(`${apiUrl}/auth/me`, {
                credentials: "include",
                cache: "no-store"
            }).then((response) => {
                // A concurrent login/logout may have replaced the session.
                if (generation === current) capture(response);
                if (!response.ok && response.status !== 401) {
                    throw new Error("Could not load session security token");
                }
                return token;
            });
            pending = load;
            void load.finally(() => { if (pending === load) pending = null; }).catch(() => {});
        }
        return pending;
    };

    return { capture, clear, get };
}

export const isCsrfError = (status, data) =>
    status === 403 && data.errors?.includes("Invalid or missing CSRF token");
