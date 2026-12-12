import React from "react";
import Navbar from "./components/Navbar.jsx";
import Footer from "./components/Footer.jsx";
import HomeContent from "./HomeContent.jsx";
import { useLanguage } from "./language.js";
// Shared by the real guest homepage and build-time public HTML; no account data.
export default function PublicHomeLayout({ marketplacePath = "/login" }) {
  const { language } = useLanguage();
  return (
    <div className="hx-public">
      <a href="#public-main" className="skip-link" tabIndex={0}>
        Skip to homepage content
      </a>
      <Navbar />
      {language !== "en" && (
        <div className="translation-note">
          Navigation and the introduction are translated. Other homepage content
          is in English.
        </div>
      )}
      <main id="public-main" tabIndex={-1}>
        <HomeContent marketplacePath={marketplacePath} />
      </main>
      <Footer marketplacePath={marketplacePath} />
    </div>
  );
}
