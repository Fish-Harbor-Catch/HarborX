import { build, createServer } from "vite";
import { readFile, writeFile } from "node:fs/promises";
import React from "react";
import { renderToString } from "react-dom/server";
import { seoHead, routeHtml } from "../../backend/src/seo-policy.js";
import { PUBLIC_PATHS } from "../src/features/public/routes.js";

// Render before Vite's PWA precache is generated, so its index revision matches final HTML.
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true },
  appType: "custom",
});
let markup;
try {
  const { default: Layout } = await vite.ssrLoadModule(
    "/src/features/public/PublicHomeLayout.jsx",
  );
  const { LanguageProvider } = await vite.ssrLoadModule("/src/i18n.jsx");
  const { StaticRouter } = await import("react-router");
  markup = renderToString(
    React.createElement(
      StaticRouter,
      { location: "/" },
      React.createElement(LanguageProvider, null, React.createElement(Layout)),
    ),
  );
} finally {
  await vite.close();
}
// SSR asset URLs are resolved by Vite's HTML build just like other local assets.
// createRoot intentionally mounts the session/language-aware app over this public
// guest snapshot; no hydration of personalized or browser-local state is attempted.
const plugin = {
  name: "harborx-public-html",
  enforce: "pre",
  transformIndexHtml: {
    order: "pre",
    handler(html) {
      html = html.replace(
        "<!--seo:start--><!--seo:end-->",
        `<!--seo:start-->${seoHead("/")}<!--seo:end-->`,
      );
      html = html.replace(
        '<div id="root"></div>',
        `<div id="root"><!--public-home:start-->${markup}<!--public-home:end--></div>`,
      );
      html = html.replace(
        "</head>",
        '<link rel="stylesheet" href="/src/features/public/public-home.css"></head>',
      );
      return html;
    },
  },
};
await build({ plugins: [plugin] });
const template = await readFile("dist/index.html", "utf8");
await writeFile("dist/private.html", routeHtml(template, "/login"));
await writeFile("dist/404.html", routeHtml(template, "/not-found"));
await Promise.all(PUBLIC_PATHS.filter((path) => path !== "/").map((path) =>
  writeFile(`dist${path}.html`, routeHtml(template, path)),
));
const result = await readFile("dist/index.html", "utf8");
if (!result.includes("Connecting Sri Lanka") || result.includes('src="/src/'))
  throw new Error("Public prerender content/assets missing");
console.log(
  "Public homepage prerendered without accounts, database access or browser JavaScript.",
);
