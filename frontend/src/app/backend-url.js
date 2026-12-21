// Default to the current origin; Emergent can still configure its external API URL.
export function normalizeBackendUrl(value = "") {
  return String(value || "").trim().replace(/\/+$/, "");
}
export const BACKEND_URL = normalizeBackendUrl(import.meta.env?.REACT_APP_BACKEND_URL);
