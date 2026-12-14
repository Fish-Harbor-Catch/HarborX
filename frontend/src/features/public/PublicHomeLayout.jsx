import React from "react";
import Navbar from "./components/Navbar.jsx";
import Footer from "./components/Footer.jsx";
import HomeContent from "./HomeContent.jsx";
import { About, Contact, Gallery, HowItWorks, Services } from "./PublicSections.jsx";
import { useLanguage } from "./language.js";

const pages = {
  "/": HomeContent,
  "/services": Services,
  "/gallery": Gallery,
  "/about": About,
  "/contact": Contact,
  "/how-it-works": HowItWorks,
};

// The build renders this layout with its default homepage and guest links.
export default function PublicHomeLayout({ path = "/", marketplacePath = "/login", dark = false, toggleTheme }) {
  const { language } = useLanguage();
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
      {(path === "/" || path === "/about") && <Footer marketplacePath={marketplacePath} />}
    </div>
  );
}
