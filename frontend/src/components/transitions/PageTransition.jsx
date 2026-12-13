import React, { useLayoutEffect, useRef, ViewTransition } from "react";
import { useLocation, useNavigationType } from "react-router";
import {
  normalizePublicPath,
  PUBLIC_PATHS,
} from "../../features/public/routes.js";
import styles from "./PageTransition.module.css";

const publicPages = new Set(["/", "/login", "/register"]);

// Keep this boundary stable: keying it by URL would reset the shared auth layout.
export default function PageTransition({ enabled = true, nativeTransitions = true, children }) {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  const previous = useRef(pathname);
  const animate =
    enabled &&
    previous.current !== pathname &&
    publicPages.has(previous.current) &&
    publicPages.has(pathname);

  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = pathname;
    const isPublicContent = PUBLIC_PATHS.includes(
      normalizePublicPath(pathname),
    );
    if (
      from === pathname ||
      (!isPublicContent && (!enabled || !publicPages.has(pathname)))
    )
      return;
    if (isPublicContent && navigationType !== "POP") {
      window.scrollTo({ top: 0, behavior: "instant" });
    }

    // A lazy homepage may commit after this effect. Focus once it is available,
    // without moving scroll position or disturbing focus on an initial load.
    const selector = isPublicContent ? "#public-main h1" : "#auth-heading";
    let focused;
    let addedTabIndex = false;
    let animation;
    const fallback =
      enabled &&
      publicPages.has(from) &&
      publicPages.has(pathname) &&
      (navigationType === "POP" ||
        typeof document.startViewTransition !== "function");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const reduceMotion = () => {
      if (motion.matches) animation?.cancel();
    };
    if (fallback) motion.addEventListener("change", reduceMotion);
    const focusHeading = () => {
      const heading = document.querySelector(selector);
      if (!heading) return false;
      focused = heading;
      addedTabIndex = !heading.hasAttribute("tabindex");
      if (addedTabIndex) heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
      if (fallback && !motion.matches) {
        const page = isPublicContent
          ? document.querySelector(".hx-public")
          : heading.closest(".auth-page");
        animation = page?.animate(
          [
            { opacity: 0, transform: "translateY(6px)" },
            { opacity: 1, transform: "translateY(0)" },
          ],
          {
            id: "hx-public-page-enter",
            duration: 400,
            easing: "cubic-bezier(0.4, 0, 0.2, 1)",
          },
        );
      }
      return true;
    };
    const observer = new MutationObserver(() => {
      if (focusHeading()) observer.disconnect();
    });
    if (!focusHeading())
      observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      animation?.cancel();
      motion.removeEventListener("change", reduceMotion);
      if (addedTabIndex) focused?.removeAttribute("tabindex");
    };
  }, [pathname, enabled, navigationType, nativeTransitions]);

  // The guest route after an authenticated session uses the animation fallback.
  if (!nativeTransitions) return children;
  return (
    <ViewTransition default="none" update={animate ? styles.page : "none"}>
      {children}
    </ViewTransition>
  );
}
