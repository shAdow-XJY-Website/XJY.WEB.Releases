# XJY.WEB.Releases

Public release catalog for ShadowPlusing products.

- Download URLs are recorded per product in the catalog and point to GitHub Release Assets.
- Product catalog: [`catalog/products.json`](catalog/products.json)
- Tauri update channels: `channels/<product>/stable.json`
- Release tags: `<product>-v<semver>`

Binary files belong in GitHub Release Assets, never in this repository.
Run `npm test` before publishing and use a structured descriptor with
`npm run publish -- path/to/descriptor.json`.

## License

Repository tooling is private-source software; see [LICENSE](LICENSE).
