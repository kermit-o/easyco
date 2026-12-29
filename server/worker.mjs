// scripts/build.mjs bundles the API and the public asset manifest above this entrypoint.
export default {
  async fetch(request,env) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) return api(request,env);
    const file = assets[path==='/' ? '/index.html' : /^\/terminal\/?$/.test(path) ? '/terminal.html' : path];
    if (!file || !['GET','HEAD'].includes(request.method)) return new Response('Not found',{status:404});
    return new Response(request.method==='HEAD' ? null : file[1],{headers:{
      'content-type':file[0]+'; charset=utf-8',
      'cache-control':'no-store',
      'x-content-type-options':'nosniff',
      'content-security-policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'"
    }});
  }
};
