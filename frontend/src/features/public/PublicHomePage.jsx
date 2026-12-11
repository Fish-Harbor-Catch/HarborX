import React, { useEffect } from "react";
import { Navigate, useLocation } from "react-router";
import Navbar from "./components/Navbar.jsx";
import Footer from "./components/Footer.jsx";
import HomeContent from "./HomeContent.jsx";
import {
  About,
  Contact,
  Gallery,
  HowItWorks,
  Services,
} from "./PublicSections.jsx";
import PwaStatus from "../../PwaStatus.jsx";
import { pagePath } from "../../app/route-config.js";
import { useLanguage } from "./language.js";
import { usePublicTheme } from "./usePublicTheme.js";
import { normalizePublicPath, PUBLIC_PATHS } from "./routes.js";
import "./public-home.css";

const pages = {
  "/": HomeContent,
  "/services": Services,
  "/gallery": Gallery,
  "/about": About,
  "/contact": Contact,
  "/how-it-works": HowItWorks,
};

export default function PublicHomePage({ user }) {
  const { pathname, search, hash } = useLocation();
  const path = normalizePublicPath(pathname);
  const { language, nav } = useLanguage();
  const { dark, toggleTheme } = usePublicTheme();
  const title =
    path === "/"
      ? "HarborX — From our harbors, to new horizons"
      : `${nav[PUBLIC_PATHS.indexOf(path)]} | HarborX`;
  const marketplacePath = user ? pagePath(user.role, "auctions") : "/login";
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);

  const previousSection = `/${hash.slice(1)}`;
  if (path === "/" && hash && PUBLIC_PATHS.includes(previousSection))
    return <Navigate to={{ pathname: previousSection, search }} replace />;

  const Page = pages[path];
  return (
    <div className="hx-public" data-theme={dark ? "dark" : "light"}>
      <a href="#public-main" className="skip-link" tabIndex={0}>
        Skip to main content
      </a>
      <Navbar dark={dark} toggleTheme={toggleTheme} />
      {language !== "en" && (
        <div className="translation-note">
          {path === "/"
            ? "Navigation and the introduction are translated. Other homepage content is in English."
            : "Navigation is translated. This page’s content is in English."}
        </div>
      )}
      <main id="public-main" tabIndex={-1}>
        <Page marketplacePath={marketplacePath} />
      </main>
      {(path === "/" || path === "/about") && (
        <Footer marketplacePath={marketplacePath} />
      )}
      <PwaStatus />
    </div>
  );
}
