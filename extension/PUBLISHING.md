# Publish Code Map

The extension ID is `deionchaudhary.code-map-live`. The Marketplace display name is **Code Map — Live Dependency Graph**. A public search cannot reserve either name. The Marketplace confirms availability at submission.

## Prepare the package

1. Install the [development dependencies](DEVELOPMENT.md#build-and-install-locally). Check the version in `extension/package.json` and `extension/package-lock.json` and update the changelog. Review the MIT license and third-party notices when dependencies change.
2. Run `npm run check:extension` from the repository root. It produces `extension/code-map-live-0.3.0.vsix` for the current version. The check does not publish anything.
3. If an old `code-map-local.code-map` build is installed, uninstall it to avoid duplicate commands. Use **Extensions → … → Install from VSIX…** to test the new file. Run **Open Code Map** in a trusted project and check navigation and live updates.
4. Verify the screenshots linked from [the listing](README.md) load from the public GitHub repository.

## Upload

Sign in to [Marketplace publisher management](https://marketplace.visualstudio.com/manage) and select **deionchaudhary**. For the first release, choose **New extension → Visual Studio Code** and upload the verified VSIX. Check the validation result and the public listing. For later versions, upload the new VSIX to the existing listing.

[Microsoft's publishing guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-an-extension) also covers automated releases with trusted publishing.
