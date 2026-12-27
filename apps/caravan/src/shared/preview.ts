const ORIGIN = "https://caravan.a6n.ai";
/** Browsers and chat apps keep an icon or preview image by its address. Raise this when either changes. */
const ART_VERSION = 1;
const DESCRIPTION = "Delivery planning for your team: deliveries, drivers and routes in one place.";
const IMAGE = `${ORIGIN}/og.png?v=${ART_VERSION}`;

/** What a shared link shows. A page's own tags win over these. */
export const PREVIEW = [
  { name: "description", content: DESCRIPTION },
  { property: "og:type", content: "website" },
  { property: "og:site_name", content: "Caravan" },
  { property: "og:title", content: "Caravan" },
  { property: "og:description", content: DESCRIPTION },
  { property: "og:image", content: IMAGE },
  { property: "og:image:width", content: "1200" },
  { property: "og:image:height", content: "630" },
  { property: "og:image:alt", content: "Caravan: every delivery, planned." },
  { name: "twitter:card", content: "summary_large_image" },
  { name: "twitter:image", content: IMAGE },
];

export const ICONS = [
  { rel: "icon", href: `/favicon.ico?v=${ART_VERSION}`, sizes: "32x32" },
  { rel: "icon", href: `/favicon.svg?v=${ART_VERSION}`, type: "image/svg+xml" },
  { rel: "apple-touch-icon", href: `/apple-touch-icon.png?v=${ART_VERSION}` },
];
