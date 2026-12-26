// CloudFront Function (viewer response): security headers.
// The distribution is on CloudFront's Free flat-rate plan, which does not allow custom
// response headers policies, so the headers are set here instead.
// CloudFront does not run this for origin errors, so the 404 page has no such headers.

// One day to start. Raise to 31536000 (a year) later, here and in
// cloudfront-viewer-request.js: see "Later" in docs/DEPLOY.md.
// No includeSubDomains or preload: both are slow to undo.
var HSTS = 'max-age=86400';

// Only the embeddable charts may be framed by other sites: /<city>/embed/ and
// /<language>/<city>/embed/.
var EMBED = /^(\/[a-z]{2})?\/[a-z0-9-]+\/embed\//;

// The pages load only their own CSS, JS and search index. No inline scripts or styles:
// chart bars are SVG. Pages built before that change lose their bar widths under this.
var CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "style-src-attr 'none'",
  "img-src 'self'",
  "connect-src 'self'",
  "form-action 'self'",
  "base-uri 'none'",
].join('; ');

function handler(event) {
  var headers = event.response.headers;
  var embed = EMBED.test(event.request.uri);
  headers['strict-transport-security'] = { value: HSTS };
  headers['x-content-type-options'] = { value: 'nosniff' };
  headers['referrer-policy'] = { value: 'strict-origin-when-cross-origin' };
  headers['content-security-policy'] = { value: CSP + '; frame-ancestors ' + (embed ? '*' : "'none'") };
  if (!embed) headers['x-frame-options'] = { value: 'DENY' };
  return event.response;
}
