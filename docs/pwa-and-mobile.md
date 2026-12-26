# Install Asterism as a PWA

Build with `pnpm install --frozen-lockfile` and `pnpm build`; deploy the contents of `apps/web/dist` to an HTTPS static host. The relative asset paths and manifest allow deployment at the root or a subdirectory. Open the deployed URL online once and wait for the first load to finish before going offline. The app shell and bundled assets are available offline; live GitHub, Gist sync and AI requests require a connection. Locally stored data remains on the device and is subject to browser storage limits and eviction.

## Static hosting

- **GitHub Pages:** build in a GitHub Actions workflow, upload `apps/web/dist` as the Pages artifact, and deploy it using the Pages deployment action. Enable GitHub Actions as the Pages source in repository settings. Visit the resulting repository Pages URL, including its subdirectory.
- **Cloudflare Pages:** connect the repository, set build command to `pnpm build`, and build output directory to `apps/web/dist`. Use a Node and pnpm version compatible with the root `package.json`, and deploy the resulting HTTPS site.

## Install

On iOS, open the site in Safari, tap Share, then **Add to Home Screen**. On Android, open it in Chrome and choose **Install app** or **Add to Home screen** from the menu. Browser versions and menus may differ. When an update is ready, select the reload prompt; other open tabs may need to close before an update can take control.

The browser can call GitHub API and sync a private Gist directly over HTTPS using your configured GitHub token; no CORS proxy is needed. Initial sign-in, API access, and sync require connectivity, and desktop-only integrations and the local bridge are unavailable on a static host. An AI provider that does not permit browser CORS may require a proxy. See [the optional personal Cloudflare Worker](../examples/cloudflare-worker-proxy/README.md) for its restricted routes, deployment and security limitations; use it only for compatible providers and endpoints.
