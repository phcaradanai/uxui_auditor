import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

export const fixtureOrigin = 'http://127.0.0.1:4173';

const assets = new Map([
  ['/input-height.html', 'text/html'],
  ['/input-height-40.html', 'text/html'],
  ['/input-height-39.html', 'text/html'],
  ['/input-height-41.html', 'text/html'],
  ['/input-height-hidden.html', 'text/html'],
  ['/input-height-compact.html', 'text/html'],
  ['/style.css', 'text/css'],
  ['/responsive-checkout.html', 'text/html'],
  ['/responsive-offscreen.html', 'text/html'],
  ['/responsive.css', 'text/css'],
  ['/workshop.html', 'text/html'],
  ['/workshop.css', 'text/css'],
  ['/counterfactual-negative.html', 'text/html'],
  ['/counterfactual-growth.html', 'text/html'],
  ['/hires-incompatible.html', 'text/html'],
]);

export async function startFixtureServer() {
  const server = createServer(async (request, response) => {
    const route = request.url?.split('?')[0];
    const pathname = route === '/' ? '/input-height.html' : route;
    const mimeType = assets.get(pathname);
    if (!mimeType) {
      response.writeHead(404).end('Fixture not found');
      return;
    }

    try {
      const contents = await readFile(new URL('.' + pathname, import.meta.url));
      response.writeHead(200, {
        'Content-Type': mimeType + '; charset=utf-8',
        'Cache-Control': 'no-store',
      }).end(contents);
    } catch (error) {
      response.writeHead(500).end('Fixture asset unavailable');
      console.error(error);
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(4173, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await startFixtureServer();
  console.log(fixtureOrigin + '/input-height.html');
}
