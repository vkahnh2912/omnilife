const http = require('node:http');
const https = require('node:https');

const upstream = 'https://omnilife.demoweb360.top';
const requestHeaders = ['accept', 'authorization', 'content-type', 'content-length', 'origin', 'sec-fetch-site'];
const responseHeaders = ['content-type', 'content-length', 'content-disposition', 'cache-control', 'retry-after'];

function selectHeaders(headers, names) {
    return Object.fromEntries(names.filter((name) => headers[name] !== undefined).map((name) => [name, headers[name]]));
}

const server = http.createServer((request, response) => {
    if (!/^\/(?:v1\/|privacy\/?(?:\?|$))/.test(request.url)) {
        response.writeHead(404).end();
        return;
    }
    const target = new URL(request.url, upstream);
    if (target.origin !== upstream || !/^\/(?:v1\/|privacy\/?$)/.test(target.pathname)) {
        response.writeHead(404).end();
        return;
    }
    const proxy = https.request(target, {
        method: request.method,
        headers: selectHeaders(request.headers, requestHeaders),
        timeout: 8000,
    }, (result) => {
        response.writeHead(result.statusCode, selectHeaders(result.headers, responseHeaders));
        result.on('error', (error) => response.destroy(error));
        result.pipe(response);
    });
    proxy.on('timeout', () => proxy.destroy());
    proxy.on('error', () => {
        if (response.headersSent) response.destroy();
        else response.writeHead(502, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({
            error: { code: 'backend_unavailable', message: 'Máy chủ OmniLife đang gián đoạn. Vui lòng thử lại.' },
        }));
    });
    response.on('close', () => {
        if (!response.writableFinished) proxy.destroy();
    });
    request.pipe(proxy);
});

server.listen(8791, '127.0.0.1');
