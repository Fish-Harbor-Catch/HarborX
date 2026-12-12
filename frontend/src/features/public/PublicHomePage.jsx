import React, { useEffect } from "react";
import { useLocation } from "react-router";
import PublicHomeLayout from "./PublicHomeLayout.jsx";
import PwaStatus from "../../PwaStatus.jsx";
import { pagePath } from "../../app/route-config.js";
import "./public-home.css";

// Uses the application's existing router, session and language provider.
export default function PublicHomePage({ user }) {
  const { hash } = useLocation();
  const marketplacePath = user ? pagePath(user.role, "auctions") : "/login";
  useEffect(() => {
    if (!hash) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(hash.slice(1))?.scrollIntoView();
    });
    return () => cancelAnimationFrame(frame);
  }, [hash]);
  return (
    <>
      <PublicHomeLayout marketplacePath={marketplacePath} />
      <PwaStatus />
    </>
  );
}
