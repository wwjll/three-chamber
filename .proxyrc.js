const fs = require('fs');
const path = require('path');

// Middleware for the Parcel dev server that `pnpm start` and the WSL preview
// service run. The root lists every example. A request for an example page
// in another letter case, or under the old `/examples/bundle/` prefix of the
// static preview, redirects to the page Parcel serves.
const examplesDir = path.join(__dirname, 'examples');

function listExamplePages() {
    return fs.readdirSync(examplesDir).filter((file) => file.endsWith('.html')).sort();
}

function readTitle(file) {
    const html = fs.readFileSync(path.join(examplesDir, file), 'utf8');
    return html.match(/<title>([^<]*)<\/title>/i)?.[1].trim() ?? '';
}

function renderIndex() {
    const items = listExamplePages().map((file) => (
        `<li><a href="/${file}">${path.basename(file, '.html')}</a><span>${readTitle(file)}</span></li>`
    ));
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <title>three-chamber examples</title>
    <style>
        body { margin: 40px; background: #0c0f14; color: #e6edf3; font: 14px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
        h1 { color: #8ed7ff; font-size: 18px; font-weight: normal; }
        ul { padding: 0; list-style: none; }
        li { display: flex; gap: 24px; padding: 4px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.08); }
        a { min-width: 240px; color: #8ed7ff; text-decoration: none; }
        a:hover { text-decoration: underline; }
        span { color: #8b949e; }
    </style>
</head>
<body>
    <h1>three-chamber examples</h1>
    <ul>
        ${items.join('\n        ')}
    </ul>
</body>
</html>
`;
}

module.exports = function (app) {
    app.use((req, res, next) => {
        const { pathname } = new URL(req.url, 'http://localhost');
        if (pathname === '/' || pathname === '/index.html') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(renderIndex());
            return;
        }

        if (pathname.endsWith('.html')) {
            const requested = path.posix.basename(pathname).toLowerCase();
            const page = listExamplePages().find((file) => file.toLowerCase() === requested);
            if (page && pathname !== `/${page}`) {
                res.statusCode = 302;
                res.setHeader('Location', `/${page}`);
                res.end();
                return;
            }
        }
        next();
    });
};
