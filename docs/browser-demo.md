# Mount the browser editor

Use the [local ES module](browser-bundle.md) from a browser host. The
[entry point](../src/web/mount-jim-browser.ts) exports
`mountJimBrowser(container, options)`. Supply an HTML element with a visible
size. Jim replaces its children with a canvas.

| Option | Host responsibility |
| --- | --- |
| `files` | Supply a map of paths to entries with `content` and optional `readOnly`. |
| `echoAuthority` | Supply the logged Echo host that handles workspace text requests. |
| `workingDirectory`, `initialFile` | Optionally select the virtual root and first file. |
| `onChange`, `onSave` | Handle change notifications and save requests separately. |
| `linkOpener` | Optionally override how the host opens links. |

The returned handle exposes `paint()`, `refreshFile()` and `stop()`.
Stop the mount before disposing of its container. The host owns the
supplied session and determines where saves go. A change notification
alone proves neither disk persistence nor recovery after restart.

The browser uses the [workspace boundary](jim-component-ownership.md#workspace-and-browser-sessions).
It does not invoke the native `--jim` host or open a terminal recovery
directory. The local bundle is independent of the public site.
