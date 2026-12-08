const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const pages = {
    '/dashboard/': ['index.html', 'text/html; charset=utf-8'],
    '/dashboard/app.js': ['app.js', 'application/javascript; charset=utf-8'],
    '/dashboard/styles.css': ['styles.css', 'text/css; charset=utf-8'],
};
function dashboard(req, res, path, privacyEmail) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (path === '/' || path === '/dashboard') {
        res.writeHead(302, { Location: '/dashboard/' });
        res.end();
        return true;
    }
    const key = /^\/dashboard\/(bo-me|tai-xe|chu-doi-xe)\/?$/.test(path) ? '/dashboard/' : path;
    const privacy = (path === '/privacy' || path === '/privacy/') &&
        /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(privacyEmail || '');
    const page = privacy ? ['privacy.html', 'text/html; charset=utf-8'] : pages[key];
    if (!page) return false;
    const [file, mime] = page;
    res.writeHead(200, {
        'Content-Type': mime,
        'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self';",
    });
    if (req.method === 'HEAD') res.end();
    else {
        const body = readFileSync(join(__dirname, 'dashboard', file));
        res.end(privacy ? body.toString('utf8').replaceAll('__OMNILIFE_SUPPORT__', privacyEmail) : body);
    }
    return true;
}
module.exports = { dashboard };

