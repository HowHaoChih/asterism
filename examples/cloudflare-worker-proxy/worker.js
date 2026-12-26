// Deploy privately, restricting ALLOWED_ORIGIN to the exact origin of your PWA.
const routes = {
  '/openai/v1/chat/completions': ['https://api.openai.com/v1/chat/completions', 'POST'],
  '/openai/v1/models': ['https://api.openai.com/v1/models', 'GET'],
  '/anthropic/v1/messages': ['https://api.anthropic.com/v1/messages', 'POST'],
  '/anthropic/v1/models': ['https://api.anthropic.com/v1/models', 'GET'],
};
const allowedHeaders = new Set(['authorization', 'content-type', 'x-api-key', 'anthropic-version', 'anthropic-beta']);

export default {
  async fetch(request, env) {
    let origin;
    try {
      const configured = new URL(env.ALLOWED_ORIGIN);
      if (configured.protocol !== 'https:' || configured.origin !== env.ALLOWED_ORIGIN) throw new Error();
      origin = configured.origin;
    } catch { return new Response('ALLOWED_ORIGIN must be an exact HTTPS origin', { status: 500 }); }
    if (request.headers.get('Origin') !== origin) return new Response('Forbidden', { status: 403 });
    const cors = { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Cache-Control': 'no-store' };
    const url = new URL(request.url);
    const route = Object.hasOwn(routes, url.pathname) ? routes[url.pathname] : undefined;
    if (!route || url.search) return new Response('Not found', { status: 404, headers: cors });
    if (request.method === 'OPTIONS') {
      const method = request.headers.get('Access-Control-Request-Method');
      const headers = (request.headers.get('Access-Control-Request-Headers') || '').toLowerCase().split(',').map(h => h.trim()).filter(Boolean);
      if (method !== route[1] || headers.some(h => !allowedHeaders.has(h))) return new Response('Forbidden', { status: 403, headers: cors });
      return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': route[1], 'Access-Control-Allow-Headers': [...allowedHeaders].join(', ') } });
    }
    if (request.method !== route[1]) return new Response('Method not allowed', { status: 405, headers: cors });
    const headers = new Headers();
    for (const name of allowedHeaders) if (request.headers.has(name)) headers.set(name, request.headers.get(name));
    try {
      const response = await fetch(route[0], { method: request.method, headers, body: request.method === 'POST' ? request.body : undefined, redirect: 'manual' });
      if (response.status >= 300 && response.status < 400) return new Response('Upstream redirect refused', { status: 502, headers: cors });
      const output = new Headers(cors);
      for (const name of ['content-type', 'retry-after']) if (response.headers.has(name)) output.set(name, response.headers.get(name));
      return new Response(response.body, { status: response.status, headers: output });
    } catch { return new Response('Upstream unavailable', { status: 502, headers: cors }); }
  },
};
