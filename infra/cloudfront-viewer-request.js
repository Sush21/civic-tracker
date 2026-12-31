// CloudFront Function (viewer request), used once Terraform hardening is on.
// 1. Send the bare domain to www, the canonical host. 2. Map /path/ and /path to /path/index.html
// so the private S3 origin can serve the static site's directory URLs.
var APEX = 'jaagodesh.org';
var CANONICAL = 'www.' + APEX;
// Same value as HSTS in cloudfront-viewer-response.js, which may not run for this redirect.
var HSTS = 'max-age=86400';

// Rebuild the query string from the parsed form CloudFront gives us.
function queryString(qs) {
  var parts = [];
  Object.keys(qs).forEach(function (key) {
    var values = qs[key].multiValue || [qs[key]];
    values.forEach(function (v) { parts.push(v.value === '' ? key : key + '=' + v.value); });
  });
  return parts.length ? '?' + parts.join('&') : '';
}

function handler(event) {
  var request = event.request, uri = request.uri;
  if (request.headers.host && request.headers.host.value === APEX) {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: {
        location: { value: 'https://' + CANONICAL + uri + queryString(request.querystring) },
        'cache-control': { value: 'public,max-age=3600' },
        'strict-transport-security': { value: HSTS },
      },
    };
  }
  if (uri.endsWith('/')) request.uri = uri + 'index.html';
  else if (uri.lastIndexOf('.') < uri.lastIndexOf('/')) request.uri = uri + '/index.html';
  return request;
}
