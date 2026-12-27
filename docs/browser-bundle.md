# Build the browser editor locally

Run these commands at the root of a trusted Jim checkout with Node 22.23.1
and npm. The clean install replaces `node_modules`.

```sh
npm ci --ignore-scripts
npm run build:web
```

The [builder](../scripts/build-web.mjs) bundles the
[browser entry](../src/web/mount-jim-browser.ts) as an ES module at
`dist/web/jim.js`. It checks the installed esbuild version against the exact
pin in `package.json` and prints the output’s SHA-256. Use the same commit
and lockfile when comparing builds. The command does not require Cargo.
To choose a different local output file, use
`npm run build:web -- --outfile dist/local/jim.js`.

An embedding application supplies the files, container and logged Echo
session. See [Mount the browser editor](browser-demo.md). Building the
module does not start a server or deploy it. The separate
[site builder](../scripts/build-site.mjs) still generates a static notice.
