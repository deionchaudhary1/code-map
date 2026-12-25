# Code Map extension development

## Build and install locally

Use Node.js 22 or later for the build tools. From the repository root, run the following commands.

```sh
npm ci
npm --prefix web ci
npm --prefix extension ci
npm --prefix extension run package
```

In the VS Code Extensions view, open **Views and More Actions** and choose **Install from VSIX…**. Select `extension/code-map-live-0.3.0.vsix`. If the `code` shell command is available, you can install from the repository root.

```sh
code --install-extension extension/code-map-live-0.3.0.vsix
```

## Develop and test

From the repository root, run `npm --prefix extension run build` after installing the dependencies above. Open the repository in VS Code and press **F5** using the **Run Code Map Extension** launch configuration. In the Extension Development Host, open a trusted folder such as `examples/demo` and run **Open Code Map**. Rebuild after source changes and restart the development host to pick them up.

```sh
npm --prefix extension run typecheck
npm --prefix extension test
npm --prefix extension run test:integration
```

The integration runner downloads VS Code 1.96.4 on first use and launches it with a temporary profile and a copy of the demo workspace. Set `CODE_MAP_VSCODE_EXECUTABLE` to use an existing VS Code executable, or `CODE_MAP_VSCODE_VERSION` to test a different version.

For the optional browser checks, set `CHROMIUM_PATH` to a Chrome/Chromium executable and run `npm --prefix extension run test:webview` from the repository root. The checks use synthetic graph data, a temporary browser profile, and the webview content security policy. They exercise the actual bundled layout worker and canvas interactions without a local HTTP server. No browser download is performed by that command.


## Local release verification

From the repository root, run `npm run check:extension`. Install dependencies in the root, `web`, and `extension` first. The check runs typechecks, regression tests, both production builds, browser/CSP smoke tests, native VS Code integration, npm audits, VSIX packaging, archive checks and the extracted package's worker with its own dependencies. It writes logs and `release-results.json` to a temporary directory (override with `CODE_MAP_RELEASE_DIR`).

Set `CHROMIUM_PATH` if Chrome/Chromium is not in a standard location. `CODE_MAP_TEST_ROOT` selects the VS Code cache/evidence directory; `CODE_MAP_VSCODE_EXECUTABLE` can select an existing VS Code executable to avoid a runtime download. The check needs registry access for audits. Production dependency advisories fail release; full development dependency audit results are recorded for review. Missing runtimes or failed checks fail the command instead of being skipped. This command packages locally and does not publish to the Marketplace.

Run `npm run build:extension` followed by `npm run benchmark:extension -- /tmp/code-map-benchmark.json` for isolated worker latency and peak RSS measurements. Use `npm run benchmark:extension:cache -- /tmp/code-map-cache-benchmark.json` to compare fresh and retained-parser workers on identical source text, asserting identical graph snapshots. See the [original full-rebuild benchmark](../docs/benchmarks/2026-12-09.md) and [cache comparison](../docs/benchmarks/2026-12-19-cache.md) for methodology and limits.
