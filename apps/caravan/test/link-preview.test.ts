import { SELF } from "cloudflare:test";
import { expect, it } from "vitest";

it("a shared link carries a picture, words and icons", async () => {
  const html = await (await SELF.fetch("https://caravan.test/sign-in")).text();
  for (const key of ["description", "og:title", "og:description", "og:site_name", "og:image", "twitter:card"]) {
    expect(html.match(new RegExp(`<meta (?:property|name)="${key}" content="[^"]+"`, "g")), key).toHaveLength(1);
  }
  expect(html).toContain('content="https://caravan.a6n.ai/og.png?v=');
  for (const file of ["favicon.ico", "favicon.svg", "apple-touch-icon.png"]) expect(html).toContain(`href="/${file}?v=`);
}, 120_000);
