# DNS Tab Badger

DNS Tab Badger checks the sites you open in Chrome or Edge on Windows against family DNS filters and an optional Control D profile. The toolbar badge shows the decision for the current tab.

## Install or update

1. In GitHub, select **Code > Download ZIP** and extract it.
2. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
3. Select **Load unpacked** and choose the folder containing `manifest.json`.

To update, extract the new files over the same extension folder and select **Reload** on the extensions page.

## How filtering works

Every fresh check asks the enabled public filters in parallel. Control D Family Friendly, CleanBrowsing Family and Cloudflare Families are always enabled. Under **Protection > Your DNS filters**, choose at least one more from AdGuard Family, Cisco OpenDNS FamilyShield, CIRA Canadian Shield Family and DNS4EU Child Protection. AdGuard is selected by default, so existing installations start with the same four public filters. Changes are covered by Settings lock and clear saved decisions.

Your personal Control D profile is checked alongside the public filters when connected. A confirmed block from any enabled provider stops the visit, even when another provider allows the site.

Provider setup references are available for [Cisco OpenDNS FamilyShield](https://umbrella.cisco.com/blog/enhancing-support-dns-encryption-with-dns-over-https), [CIRA Canadian Shield Family](https://www.cira.ca/en/canadian-shield/configure/summary-cira-canadian-shield-dns-resolver-addresses/) and [DNS4EU Child Protection](https://joindns4.eu/for-public).

Public filters that fail or time out appear as unavailable. Your configured Control D profile must allow the site and can verify it when all public filters are unreachable. Without a configured profile, at least one public filter must allow the site. Unverified checks and plain DNS `NXDOMAIN` or `REFUSED` replies show a retry notice.

### Saved checks

- Full approvals are cached for up to 15 minutes. An approval with an unavailable provider is cached for up to one minute. Recovery on another check also puts affected approvals up for rechecking on the next visit.
- Confirmed blocks, including zero-address replies and explicit DNS policy blocks, are cached for up to 24 hours.
- Switching profiles clears saved checks. After editing a Control D rule, clear checks under **Protection > Saved site checks**. Manual checks and **Retry** ask for fresh answers.

## Connect Control D

From the toolbar, choose **Open settings**, then **Protection > Your Control D connection**. Enter the DNS-over-HTTPS URL or resolver ID from your Control D dashboard and select **Connect**. The connection check looks up `example.com`. Use the default blocked-query response (`0.0.0.0` or `::`) so the extension can recognise blocks.

To change profiles, choose **Request a switch**. The current profile stays active during the 24-hour wait. Afterward, choose **Switch profile** to check and activate the new connection.

## First-visit protection

Open **Protection > First-visit protection**, turn it on and grant website access. The browser then holds ordinary top-level HTTP(S) GET visits on a local checking page until it has a decision. A redirect to another origin goes through the check again. POST forms keep the usual navigation check so their contents are never replayed.

Turning off first-visit protection releases its optional website access. If Chrome or Edge drops the resolver grants as well, the extension reloads to restore them. A reload clears saved checks and locks any unlocked settings tab. The browser may remember your consent if you turn first-visit protection back on.

With this setting off, a page may begin loading while the extension checks it. Browser-internal pages, private hostnames, IP addresses and embedded content are outside first-visit protection. Requests served by a site's service worker can also fall outside the browser's request rules. Domain-level filtering can only make decisions about entire hostnames.

## Set up protection for yourself or your family

1. Open the **Protection checklist** and turn on **First-visit protection** to hold ordinary links before the page loads.
2. If the public filters are often unreachable, connect a Control D profile with the **Adult Content** filter enabled. [Control D filter guide](https://docs.controld.com/docs/filters)
3. Set a **Settings lock** password to protect changes to filters, exceptions and first-visit protection. For your own browsing, someone you trust can keep the password. For a family browser, a parent or caregiver can keep it.
4. Preview the block notice from **Help & checks**. On a confirmed block, **Leave this site** opens a new tab page in place and **Close tab** exits directly. The site hostname is behind **Show details**.

Check each browser profile your family uses. Someone with control of the browser can disable the extension or clear its data, and the extension’s checks cover the browser profile where it is installed.

### Delay exceptions

Under **Exceptions**, turn on **Delay new exceptions** to wait 24 hours before applying a new exception or adding subdomains to an existing one. The request appears under **Pending exceptions**. Select **Apply** when it is ready, or cancel it at any time. An existing exact-host exception still covers that hostname while a wider request is pending.

You can narrow or remove an active exception immediately. Removing it also cancels any pending change for that hostname. To turn off the delay, request it, wait 24 hours, and confirm. Pending exceptions keep their original deadlines. Requests and deadlines survive browser restarts.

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
