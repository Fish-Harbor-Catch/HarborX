// Public, build-time SEO values. Never derive canonical URLs from request headers.
export const SITE_URL = "https://harborx.duckdns.org";
export const HOME_TITLE = "HarborX | Fish Harbor Auctions in Sri Lanka";
export const HOME_DESCRIPTION =
  "HarborX connects Sri Lanka’s fishing communities with digital tools for catch registration, harbor auctions and transparent trade.";
const publicSections = {
  "/about": "About Us",
  "/services": "Services",
  "/gallery": "Gallery",
  "/contact": "Contact Us",
  "/how-it-works": "How It Works",
};
export function pageSeo(path) {
  if (path.length > 1) path = path.replace(/\/$/, "");
  if (path === "/")
    return { title: HOME_TITLE, description: HOME_DESCRIPTION, index: true };
  const section = path.replace(/\/+$/, "").toLowerCase();
  if (Object.hasOwn(publicSections, section))
    return {
      title: `${publicSections[section]} | HarborX`,
      description: "Explore HarborX and fish harbor auctions in Sri Lanka.",
      index: false,
      notFound: false,
    };
  const names = {
    "/login": "Sign in",
    "/register": "Create an account",
    "/offline": "Offline workspace",
  };
  if (names[path])
    return {
      title: `${names[path]} | HarborX`,
      description: `${names[path]} securely with HarborX.`,
      index: false,
    };
  // Mirror the existing navigation contract, including only actual workspace routes.
  const routes = {
    admin: [
      "dashboard",
      "auctions",
      "catches",
      "boats",
      "users",
      "payments",
      "reports",
      "activity",
      "settings",
    ],
    seller: [
      "dashboard",
      "boats",
      "catches",
      "auctions",
      "my-auctions",
      "sales",
      "payments",
      "activity",
      "settings",
    ],
    buyer: [
      "dashboard",
      "auctions",
      "live",
      "bids",
      "won",
      "purchases",
      "payments",
      "activity",
      "settings",
    ],
  };
  const [, role, page, ...rest] = path.split("/");
  const known =
    rest.length === 0 &&
    Object.hasOwn(routes, role) &&
    routes[role].includes(page);
  return {
    title: known
      ? `${page[0].toUpperCase() + page.slice(1)} | HarborX`
      : "Page not found | HarborX",
    description: known
      ? "Secure HarborX workspace. Sign in with your authorized account."
      : "This HarborX page could not be found.",
    index: false,
    notFound: !known,
  };
}
const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
function rawHead(path) {
  const p = pageSeo(path);
  const common = `<title>${escape(p.title)}</title><meta name="description" content="${escape(p.description)}">`;
  if (!p.index) return common + '<meta name="robots" content="noindex">';
  const data = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "HarborX",
    url: SITE_URL + "/",
  }).replaceAll("<", "\\u003c");
  return (
    common +
    `<link rel="canonical" href="${SITE_URL}/"><meta property="og:type" content="website"><meta property="og:site_name" content="HarborX"><meta property="og:url" content="${SITE_URL}/"><meta property="og:title" content="${escape(p.title)}"><meta property="og:description" content="${escape(p.description)}"><meta property="og:image" content="${SITE_URL}/social-preview.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="HarborX — connecting Sri Lanka’s fishing communities"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${escape(p.title)}"><meta name="twitter:description" content="${escape(p.description)}"><meta name="twitter:image" content="${SITE_URL}/social-preview.png"><meta name="twitter:image:alt" content="HarborX — connecting Sri Lanka’s fishing communities"><script type="application/ld+json">${data}</script>`
  );
}
export function seoHead(path) {
  return rawHead(path).replace(
    /<(title|meta|link|script)\b/g,
    "<$1 data-harborx-seo",
  );
}
export function routeHtml(html, path) {
  html = html.replace(
    /<!--seo:start-->[\s\S]*?<!--seo:end-->/,
    () => `<!--seo:start-->${seoHead(path)}<!--seo:end-->`,
  );
  if (path !== "/")
    html = html.replace(
      /<!--public-home:start-->[\s\S]*?<!--public-home:end-->/,
      "",
    );
  return html;
}
