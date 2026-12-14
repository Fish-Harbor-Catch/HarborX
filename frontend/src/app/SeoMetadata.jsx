import { useEffect } from "react";
import { useLocation } from "react-router";
import { seoHead } from "../../../backend/src/seo-policy.js";
export default function SeoMetadata() {
  const { pathname } = useLocation();
  useEffect(() => {
    // Replace only SEO-owned head nodes; keep CSP, favicon, PWA and verification tags.
    document
      .querySelectorAll("[data-harborx-seo]")
      .forEach((node) => node.remove());
    const template = document.createElement("template");
    template.innerHTML = seoHead(pathname);
    for (const node of [...template.content.children]) {
      node.dataset.harborxSeo = "";
      document.head.append(node);
    }
  }, [pathname]);
  return null;
}
