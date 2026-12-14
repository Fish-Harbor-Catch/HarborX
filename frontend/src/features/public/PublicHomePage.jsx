import React, { useEffect } from "react";
import { Navigate, useLocation } from "react-router";
import PublicHomeLayout from "./PublicHomeLayout.jsx";
import PwaStatus from "../../PwaStatus.jsx";
import { pagePath } from "../../app/route-config.js";
import { normalizePublicPath, PUBLIC_PATHS } from "./routes.js";
import { usePublicTheme } from "./usePublicTheme.js";
import "./public-home.css";

// Uses the application's existing router, session and language provider.
export default function PublicHomePage({ user }) {
  const { hash, pathname, search } = useLocation();
  const path = normalizePublicPath(pathname);
  const { dark, toggleTheme } = usePublicTheme();
  const marketplacePath = user ? pagePath(user.role, "auctions") : "/login";
  const section = `/${hash.slice(1)}`;
  const legacySection = path === "/" && hash && PUBLIC_PATHS.includes(section);
  useEffect(() => {
    if (!hash || legacySection) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(hash.slice(1))?.scrollIntoView();
    });
    return () => cancelAnimationFrame(frame);
  }, [hash, legacySection, path]);
  if (legacySection)
    return <Navigate to={{ pathname: section, search }} replace />;
  return (
    <>
      <PublicHomeLayout path={path} marketplacePath={marketplacePath} dark={dark} toggleTheme={toggleTheme} />
      <PwaStatus />
    </>
  );
}
