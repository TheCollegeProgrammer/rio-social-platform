import { isCsrfError } from "./csrf.js";

// XHR supplies real request-level upload progress; fetch does not.
export const progressUpload = (apiUrl, path, formData, options, csrf, refresh, needsRefresh) =>
    new Promise((resolve, reject) => {
        const { onProgress, signal } = options;
        const aborted = () => {
            const err = new Error("Upload cancelled");
            err.name = "AbortError";
            reject(err);
        };
        const send = async (isRetry) => {
            try {
                if (signal?.aborted) return aborted();
                const token = await csrf.get();
                if (signal?.aborted) return aborted();
                const xhr = new XMLHttpRequest();
                const abort = () => xhr.abort();
                xhr.open("POST", `${apiUrl}${path}`);
                xhr.withCredentials = true;
                if (token) xhr.setRequestHeader("X-CSRF-Token", token);
                xhr.upload.onprogress = (e) => {
                    if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100));
                };
                xhr.onloadend = () => signal?.removeEventListener("abort", abort);
                xhr.onload = () => {
                    csrf.capture({ headers: { get: (name) => xhr.getResponseHeader(name) } });
                    let data = {};
                    try { data = JSON.parse(xhr.responseText || "{}"); } catch { /* empty body */ }
                    if (xhr.status >= 200 && xhr.status < 300) return resolve(data);
                    if (!isRetry && isCsrfError(xhr.status, data)) return void send(true);
                    if (xhr.status === 401 && !isRetry && needsRefresh(path)) {
                        return void refresh().then(() => send(true)).catch(reject);
                    }
                    reject(new Error(data.errors?.join(", ") || data.message || "Something went wrong"));
                };
                xhr.onerror = () => reject(new Error("Cannot connect to server"));
                xhr.onabort = aborted;
                signal?.addEventListener("abort", abort, { once: true });
                xhr.send(formData);
            } catch (error) { reject(error); }
        };
        void send(false);
    });
