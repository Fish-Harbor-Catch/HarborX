import sharp from "sharp";

// Existing branding only; generated locally, with no image API or external service.
await sharp("src/harborx-icon.svg")
  .resize(96, 96)
  .png()
  .toFile("public/favicon-96.png");
const logo = await sharp("src/harborx-logo-dark-bg.svg")
  .resize({ width: 650 })
  .png()
  .toBuffer();
const text = Buffer.from(
  `<svg width="1200" height="630"><text x="85" y="380" fill="white" font-family="sans-serif" font-size="36">Fish Harbor Auctions in Sri Lanka</text><text x="85" y="450" fill="#4FD1C5" font-family="sans-serif" font-size="26">Catch. Connect. Trade.</text><text x="85" y="550" fill="white" font-family="sans-serif" font-size="24">harborx.duckdns.org</text></svg>`,
);
await sharp({
  create: { width: 1200, height: 630, channels: 4, background: "#0B2545" },
})
  .composite([{ input: logo, left: 75, top: 100 }, { input: text }])
  .png()
  .toFile("public/social-preview.png");
