export const PUBLIC_PATHS = [
  "/",
  "/services",
  "/gallery",
  "/about",
  "/contact",
  "/how-it-works",
];

export function normalizePublicPath(pathname) {
  return pathname.replace(/\/+$/, "").toLowerCase() || "/";
}
