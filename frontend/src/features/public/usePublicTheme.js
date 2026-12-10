import { useEffect, useState } from "react";

const storageKey = "harborx_public_theme";
const systemQuery = "(prefers-color-scheme: dark)";

export function usePublicTheme() {
  const [preference, setPreference] = useState(() => {
    try {
      return localStorage.getItem(storageKey);
    } catch {
      return null;
    }
  });
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia(systemQuery).matches,
  );

  useEffect(() => {
    const media = window.matchMedia(systemQuery);
    const update = () => setSystemDark(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, []);

  const dark = preference === "dark" || (preference !== "light" && systemDark);

  function toggleTheme() {
    const next = dark ? "light" : "dark";
    setPreference(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // The toggle still works when the browser blocks storage.
    }
  }

  return { dark, toggleTheme };
}
