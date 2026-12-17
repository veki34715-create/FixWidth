# FixWidth

**Find the element making your page scroll sideways.** Point FixWidth at a local development server. It opens the page in Chromium at six viewport widths, measures horizontal overflow, and tries a targeted CSS change. You get a local report with screenshots and, when the preview fits at every tested width, a stylesheet to review. It never rewrites your project.

![Illustration of the included train ticket at 375px: the destination is off-screen until a CSS preview brings it back.](docs/preview.svg)

## Try the broken ticket

You need Git, Node.js 22 or 24, and npm. The first install downloads Playwright and its Chromium build. No account or API key is required.

**Terminal 1** · Clone the repository and start the included [demo](examples/index.html):

```sh
git clone https://github.com/veki34715-create/FixWidth.git
cd FixWidth
npm ci
npx playwright install chromium
npm run example
```

On Linux, if the browser reports missing system libraries, use `npx playwright install --with-deps chromium` instead. This may ask for administrator permission.

**Terminal 2** · From the same `FixWidth` folder, run:

```sh
node src/cli.mjs http://127.0.0.1:4176/
```

Open **`fixwidth-report/index.html`** in a browser. The demo intentionally returns **exit code 1**: the original page has a bug. At 375 px the ticket starts 20 px from the left and stays 580 px wide, so its right edge is **225 px off-screen**. Look for the `.pass` selector and compare the two screenshots. Press Ctrl+C in Terminal 1 when done.

## Check your own app

Start your app as usual. From the FixWidth folder, pass the **final URL** of a local test page you control:

```sh
node src/cli.mjs http://localhost:3000/pricing --widths 320,375,768,1280 --out pricing-before
```

1. Open `pricing-before/index.html`. Check the first width that overflows and the listed selectors. A child can stick out because its parent is too wide.
2. If `fix.css` exists, compare the before and after screenshots. Bring the smallest useful rule into your component’s stylesheet. Check text wrapping, navigation, focus and intentionally scrollable areas by hand.
3. Check the real page again using a **new output directory**:

```sh
node src/cli.mjs http://localhost:3000/pricing --widths 320,375,768,1280 --out pricing-after --json
```

### CLI reference

| Argument | Behavior |
| --- | --- |
| URL | One local HTTP(S) page. Use `localhost`, `127.0.0.1` or `[::1]`. No credentials, query string or fragment. |
| `--widths` | Comma-separated CSS pixel widths. Select up to 8 distinct integers from 240 to 2560. Defaults: `320,375,430,768,1024,1440`. |
| `--out` | New report directory under an existing parent. Relative and absolute paths both work. Default: `fixwidth-report`. Existing directories are never overwritten. |
| `--json` | Print the report as JSON for scripts. Files are still written. |
| `--help`, `--version` | Show usage or package version without starting Chromium. |

### Interpret the result

| Status in `report.json` | Exit | Meaning |
| --- | ---: | --- |
| `pass` | 0 | The original page fits at the sampled widths. |
| `fixed` | 1 | The original page overflows. A **preview only** removed the measured overflow at every tested width. |
| `unresolved` | 1 | The original page overflows. No tested change qualified for export. |
| Input or runtime error | 2 | No trustworthy result. Check the URL, output path, browser installation and server. |

Use the exit code to catch regressions in CI: a possible fix is **not** a passing build. Each completed scan saves a local HTML report, `report.json` and PNG evidence. The screenshots show the first 900 px of the page, while the horizontal measurement covers the full document. Only a successful preview exports `fix.css`. If the result is `unresolved`, see **Why no patch?** in the HTML report or `notes` in the JSON for the checks that stopped it.

## How a preview earns the label `fixed`

1. **Measure.** Each width gets a fresh browser context with a 900 px viewport height. FixWidth compares the document’s scroll width with its available width and looks for boxes, media and text that cross the edge, including the left edge on right-to-left pages.
2. **Try a small change.** Depending on the evidence it tries up to four combinations of targeted rules for at most six selectors. Examples include capping media width, wrapping long text or letting a flex row wrap. It does not hide overflow, hide content or use `!important`.
3. **Retest and remove.** Every sampled width must fit, including widths that already passed. FixWidth checks for newly clipped content, disappearing elements and undersized controls, then removes the trial stylesheet. The original amount of overflow must return. If the DOM exceeds the inspection budget of 5,000 elements, FixWidth withholds automatic fixes.

## What the check does not prove

- This measures **document-level horizontal overflow** in Chromium. A carousel that scrolls inside its own box is not a failure. A clipped heading, overlapping buttons, or an element hidden by existing CSS may still need attention.
- Viewport widths are not physical phones. This is a snapshot of one route, not a crawl or a substitute for testing other browsers, zoom levels, menus and app states.
- Generated content, transforms, nested frames and dynamic layouts can be difficult to attribute. A selector is a lead, not proof of the root cause. Review the patch in your own styles before shipping it.

## Local access and privacy

Use only a trusted local app with disposable test data. FixWidth limits browser requests to same-origin GET and HEAD and blocks redirects. Use the final route directly. The browser also blocks WebSockets, service workers, additional frame navigations and requests beyond 200 per viewport. A different scheme, hostname or port is a different origin, so remote fonts, CDNs, separate API servers and some development features may not load. Check `blockedRequests` and compare the report with your usual browser before relying on it.

The page’s JavaScript still runs. This is **not a security sandbox**: even a GET can change server state, and a local app can make its own outbound requests. Keep screenshots and reports private if the page contains personal data. Add any custom output directories to your app’s ignore rules.

## Troubleshooting

| Symptom | Next step |
| --- | --- |
| The demo server says port 4176 is busy | Stop the previous example with Ctrl+C or test your own running app instead. |
| Cannot load the page | Visit the URL locally. Use the final non-redirecting HTML route and a trusted certificate for HTTPS. |
| The screenshot looks different from your browser | Check blocked requests. Try a stable fixture with fonts, data and styles served from the same origin. |
| The report says `unresolved` | Inspect the listed selectors and ancestors. A page policy may block inline styles, or dynamic content may change while measuring. Rerun after making a manual change. |
| The output folder exists | Choose another name with `--out`; earlier evidence is preserved. |

## Development

```sh
npm run check
npm test
npm pack --dry-run
```

The tests run the real CLI against temporary loopback fixtures, including an intentionally scrollable container and a layout with no safe preview. To use an existing compatible Chromium installation instead of Playwright’s default, set `CHROMIUM_PATH` to its executable. Prefer the pinned Playwright browser for reproducible results.

[MIT license](LICENSE) · Contributions are welcome. For a missed layout, include a minimal local HTML example, the viewport width and expected behavior. Remove any private data before sharing evidence.
