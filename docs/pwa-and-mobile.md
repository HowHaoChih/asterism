# Install Asterism as a PWA

Build with `pnpm install --frozen-lockfile` and `pnpm build`; deploy the contents of `apps/web/dist` to an HTTPS static host. The relative asset paths and manifest allow deployment at the root or a subdirectory. Open the deployed URL online once and wait for the first load to finish before going offline. The app shell and bundled assets are available offline; live GitHub, Gist sync and AI requests require a connection. Locally stored data remains on the device and is subject to browser storage limits and eviction.

## Static hosting

- **GitHub Pages:** build in a GitHub Actions workflow, upload `apps/web/dist` as the Pages artifact, and deploy it using the Pages deployment action. Enable GitHub Actions as the Pages source in repository settings. Visit the resulting repository Pages URL, including its subdirectory.
- **Cloudflare Pages:** connect the repository, set build command to `pnpm build`, and build output directory to `apps/web/dist`. Use a Node and pnpm version compatible with the root `package.json`, and deploy the resulting HTTPS site.

## Install

On iOS, open the site in Safari, tap Share, then **Add to Home Screen**. On Android, open it in Chrome and choose **Install app** or **Add to Home screen** from the menu. Browser versions and menus may differ. When an update is ready, select the reload prompt; other open tabs may need to close before an update can take control.

The browser calls the GitHub API and syncs a private Gist directly over HTTPS using your configured GitHub token. To use **Sign in with GitHub** in a browser, deploy [the personal Cloudflare Worker](../examples/cloudflare-worker-proxy/README.md) and enter its HTTPS origin under **Settings → GitHub → Advanced OAuth settings**. The Worker handles the two device authorization requests, `github.com/login/device/code` and `github.com/login/oauth/access_token`, only after you start sign-in. Your Worker can see both requests and responses, including the GitHub token returned during authorization. The verification page opens directly on GitHub.

The desktop app and Android APK use native networking for device authorization. Asterism requests `read:user` and offers `gist` for private Gist sync. Self-hosted builds can set the public `VITE_ASTERISM_GITHUB_CLIENT_ID` at build time. You can also override the Client ID in advanced OAuth settings with the public ID of an OAuth App that enables Device Flow. A manually entered PAT continues to work in the browser. GitHub API access and sync require connectivity, and the Vite local bridge is unavailable on a static host.
