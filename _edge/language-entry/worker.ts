// Browsers list preferences in order. Honor explicit HTTP weights as well,
// keeping the first entry when two languages have equal weight.
function prefersFrench(header: string | null): boolean {
  let bestWeight = 0;
  let french = false;
  for (const range of (header ?? '').split(',')) {
    const match = /^([a-z]{1,8}(?:-[a-z0-9]{1,8})*|\*)(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(
      range.trim()
    );
    if (!match) continue;
    const weight = Number(match[2] ?? 1);
    if (weight > bestWeight) {
      bestWeight = weight;
      french = /^fr(?:-|$)/i.test(match[1]);
    }
  }
  return french;
}

export default {
  fetch(request: Request): Response | Promise<Response> {
    const url = new URL(request.url);
    if (
      url.origin !== 'https://rockso.app' ||
      url.pathname !== '/' ||
      (request.method !== 'GET' && request.method !== 'HEAD')
    ) {
      return fetch(request);
    }

    url.pathname = prefersFrench(request.headers.get('Accept-Language')) ? '/index.html' : '/index-en.html';
    return new Response(null, {
      status: 302,
      headers: {
        Location: url.href,
        Vary: 'Accept-Language',
        'Cache-Control': 'private, no-store'
      }
    });
  }
};
