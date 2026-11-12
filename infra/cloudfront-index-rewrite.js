// CloudFront Function (viewer request): map /path/ and /path to /path/index.html
// so the private S3 origin can serve the static site's directory URLs.
function handler(event) {
  var request = event.request, uri = request.uri;
  if (uri.endsWith('/')) request.uri = uri + 'index.html';
  else if (uri.lastIndexOf('.') < uri.lastIndexOf('/')) request.uri = uri + '/index.html';
  return request;
}
