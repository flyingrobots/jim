# Browser bundle

`npm run build:web` builds Jim's browser entry point from this repository's source
(the demo page and its Pages workflow consume it). It does not run `cargo`, and it
replaces reliance on Wesley's hand-patched vendored `jim-web.js`. Build it with:

```sh
npm ci --ignore-scripts
npm run build:web -- --outfile <path>/jim.js
```

The command bundles `src/web/mount-jim-browser.ts` as one ES module for the
browser. Its inputs are pinned: the Jim commit, `package-lock.json`, and the
exact `esbuild` devDependency. The script refuses to run if the installed
esbuild differs from the pinned version, and prints the bundle's SHA-256.
Without `--outfile` it writes `dist/web/jim.js`.

Two clean installs of the same commit produce byte-identical bundles;
`tests/web-bundle.spec.mjs` checks the pin and repeated builds.

Wesley's vendored `jim-web.js` (#442) is a separate artifact with its own hand edits; this build does not refresh it.
