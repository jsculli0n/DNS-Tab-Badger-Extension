# DNS Tab Badger

DNS Tab Badger checks the sites you open in Chrome or Edge on Windows against family DNS filters and an optional Control D profile. The toolbar badge shows the decision for the current tab.

## Install or update

1. In GitHub, select **Code > Download ZIP** and extract it.
2. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
3. Select **Load unpacked** and choose the folder containing `manifest.json`.

To update, extract the new files over the same extension folder and select **Reload** on the extensions page.

## How filtering works

Every fresh check asks Control D Family Friendly, CleanBrowsing Family, Cloudflare Families and AdGuard Family in parallel. If you connect your own Control D profile, it is checked too. A confirmed block from any provider stops the visit, even when another provider allows the site.

Public filters that fail or time out appear as unavailable. Your configured Control D profile must allow the site and can verify it when all public filters are unreachable. Without a configured profile, at least one public filter must allow the site. Unverified checks and plain DNS `NXDOMAIN` or `REFUSED` replies show a retry notice.

### Saved checks

- Full approvals are cached for up to three hours. An approval with an unavailable provider is cached for up to one minute. Recovery on another check also puts affected approvals up for rechecking on the next visit.
- Confirmed blocks, including zero-address replies and explicit DNS policy blocks, are cached for up to 24 hours.
- Switching profiles clears saved checks. After editing a Control D rule, clear checks under **Protection > Saved site checks**. Manual checks and **Retry** ask for fresh answers.

## Connect Control D

From the toolbar, choose **Open settings**, then **Protection > Your Control D connection**. Enter the DNS-over-HTTPS URL or resolver ID from your Control D dashboard and select **Connect**. The connection check looks up `example.com`. Use the default blocked-query response (`0.0.0.0` or `::`) so the extension can recognise blocks.

To change profiles, choose **Request a switch**. The current profile stays active during the 24-hour wait. Afterward, choose **Switch profile** to check and activate the new connection.

## First-visit protection

Open **Protection > First-visit protection**, turn it on and grant website access. The browser then holds ordinary top-level HTTP(S) GET visits on a local checking page until it has a decision. A redirect to another origin goes through the check again. POST forms keep the usual navigation check so their contents are never replayed.

With this setting off, a page may begin loading while the extension checks it. Browser-internal pages, private hostnames, IP addresses and embedded content are outside first-visit protection. Requests served by a site's service worker can also fall outside the browser's request rules. Domain-level filtering can only make decisions about entire hostnames.

## Settings and privacy

- **Protection** shows the last decision across tabs and unavailable providers. To see the replies for the current tab, expand the explanation in the toolbar popup.
- **Settings lock** can require a password to open settings. Unlocking lasts until you reload or close that settings tab. Anyone with control of the browser can disable the extension or clear its data.
- **Exceptions** can cover a hostname alone or include its subdomains. They apply across extension profiles. Network DNS still applies, and manual checks still ask the providers.
- **Help & checks** can run a manual lookup, preview the blocked page, test a notification or reopen the setup guide.

DNS lookups send the hostname to the configured providers. Connection settings and exceptions are stored in the browser. Recent site decisions and retry links are stored for the browser session. Desktop notifications omit the hostname. On a notice, **Show details** reveals it and **Leave this site** opens a new tab page.

## Run the tests

With Node.js 24, run the resolver tests using simulated DNS responses.

```sh
node --test
```
