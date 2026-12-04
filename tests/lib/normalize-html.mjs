// What "the English landing pages are unchanged" compares (tests/english-unchanged.test.mjs):
// the built HTML with only what neither a reader nor a browser can tell apart taken out.
//   - runs of whitespace between tags and around text become one space (HTML renders them
//     the same; the templates moved into components, which changes Astro's whitespace);
//   - astro-island uids (a per-build id) and the CSS chunk's file name (named after the
//     route that first imports it; its content hash is kept, so a change in CSS still shows);
//   - <link rel="alternate" hreflang> lines, which an English page gains when the product
//     gets a German or French edition (that is the point of them);
//   - `market` in the landing script's config and click detail (every event carries it now);
//   - the landing script's inline body and its ctrEndpoint (ruling #12109 rewrote how the page
//     counts and stores; that is tested by the landing tests, not by this comparison);
//   - the two preconnects to Google's font hosts (#12120 serves the fonts from this site;
//     tests/e2e/privacy-words.spec.ts holds that no page contacts Google).
export const normalizeHtml = (html) =>
  html
    .replace(/<link rel="alternate" hreflang="[^"]*" href="[^"]*">/g, '')
    .replace(/<!-- Performance optimizations -->\s*<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com">\s*<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin>/g, '')
    .replace(/ uid="[^"]*"/g, ' uid=""')
    .replace(/\/_astro\/[^"/]+\.([A-Za-z0-9_-]{8})\.css/g, '/_astro/*.$1.css')
    .replace(/"market":"[A-Z]{2}",?/g, '')
    .replace(/ market: landingConfig\.market,/g, '')
    .replace(/"ctrEndpoint":"[^"]*"/g, '"ctrEndpoint":""')
    .replace(/(const landingConfig = \{.*?\};\n)[\s\S]*?<\/script>/g, '$1</script>')
    .replace(/\s+/g, ' ');
