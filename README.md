# DNS Tab Badger

<img src="icon.png" width="72" height="72" alt="DNS Tab Badger icon">

Family DNS filtering for Chrome and Edge on Windows. DNS Tab Badger checks the sites you open against several family filters and shows the result in the toolbar. It can help you avoid adult sites or set up filtering in a family browser.

**[Download for Chrome and Edge](https://github.com/jsculli0n/DNS-Tab-Badger-Extension/releases/latest)** · **[Privacy policy](PRIVACY.md)** · **[Report an issue](https://github.com/jsculli0n/DNS-Tab-Badger-Extension/issues)**

## Install or update

Requires Chrome or Edge 123 or later.

1. Open the [latest release](https://github.com/jsculli0n/DNS-Tab-Badger-Extension/releases/latest), download the **DNS-Tab-Badger** ZIP under **Assets**, and choose **Extract All** in File Explorer.
2. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
3. Select **Load unpacked** and choose the folder containing `manifest.json`.

Keep the extracted folder in place. To update and keep your settings, extract the new ZIP into the folder you already loaded, replace the files, and select **Reload** for DNS Tab Badger on the extensions page.

## Set up protection

In the toolbar popup, choose **Settings**. The setup guide opens after you install. It asks you to choose at least three DNS filters and can turn on the optional protections for you, and **Protection** shows what is on and suggests a next step.

1. Turn on **First-visit protection** to check ordinary links before the page loads.
2. If public filters are often unreachable, connect a personal DNS profile you can reach and enable the categories you want to block in the provider’s dashboard.
3. Choose the optional protections that suit you: **Strict search**, **Embedded pages**, **YouTube Restricted Mode** and **Commitment mode**.
4. Under **Blocked sites**, add sites you want to avoid, or choose **Block** under the result in the popup. Write your own message under **Block page**.
5. Under **Protection**, set a **Settings lock** password to protect changes to your filters, site exceptions, and first-visit protection. Someone you trust can keep the password for your own browser. A parent or caregiver can keep it for a family browser.
6. Open **Block page** to preview the block notice. On a block, **Leave this site** opens a new tab page and **Close tab** exits directly. **Show details** reveals the hostname.

Apply these settings in each browser profile your family uses. Settings unlock for the current settings tab until you close or reload it. Anyone who controls the browser can disable the extension or clear its data.

### Optional protections

Each of these is off until you turn it on. Turning one on applies right away. Turning it off takes 24 hours: request it, wait, and confirm that you still want it. Nothing turns off by itself, and a request that nobody confirms within the following 24 hours lapses. Exceptions, filters, blocked sites, the settings password and personal profile switches follow the same rule whenever they have to wait.

| Protection | What it does |
| --- | --- |
| First-visit protection | Checks ordinary links before the page loads |
| Strict search | Forces strict SafeSearch on Google, Bing, Yahoo, DuckDuckGo and Brave Search. Other search engines are not covered |
| Embedded pages | Checks pages and players embedded inside other sites. The first time a blocked page is embedded, part of it can appear before the check finishes. Images and videos hosted directly on an allowed page are not checked |
| YouTube Restricted Mode | Asks YouTube for its strictest mode, which also hides many harmless videos |
| Commitment mode | Adds the 24-hour wait to new or wider exceptions, turning off a DNS filter, and removing the settings password |

All except Commitment mode need the optional website permission. The extension releases it when no protection uses it.

### Blocked sites and your block page

Sites on your block list are blocked right away with all their subdomains, and removing one takes 24 hours. The list wins over exceptions and works without a DNS lookup. With **Embedded pages** on, listed sites are also stopped inside other pages.

The block page can show your own message, a one-minute pause, someone to contact, and a better place to go. These stay in your browser and are visible to anyone who uses it.

### What it cannot prevent

Another browser, browser profile, app or device is not covered. Anyone who controls the browser can remove the extension or its website access. The filters work on whole hostnames, so they cannot pick out explicit posts on a mixed site. Keep network filtering in place where you can.

### Private windows

Chrome and Edge keep extensions out of Incognito and InPrivate windows until you allow them, so sites opened there are unfiltered by default. Under **Protection → Private windows**, open the extension details and turn on **Allow in Incognito** or **Allow in InPrivate**. Browsers cannot show extension pages in private windows, so a stopped site leaves a blank tab with the badge and a desktop notification. Open the popup to see the reason.

## Toolbar badge

| Badge | Meaning |
| --- | --- |
| **OK** (green) | The filters allowed the site |
| **~** (amber) | Allowed, but a filter that usually answers did not |
| **NO** (red) | A filter blocked the site |
| **?** (amber) | A filter could not find the domain or refused the lookup |
| **!** (amber or red) | The site could not be verified, or the check failed |
| **EX** (blue) | A saved exception applied |

A filter counts as usual when it has answered in the last seven days. Filters your network never reaches do not turn the badge amber. The popup shows how many answered, and which optional protections are on.

A tab that was open before the extension started has no badge. Open the popup and choose **Check this site**.

## DNS providers

Choose any of these public providers during setup, and swap them or add more later in **DNS filters**. Keep at least three enabled. Four are selected to start with. All of them block adult content. Setup looks up `example.com` through your choice and tells you if none of the filters answer. If you turn off the only filter your network can reach, sites are paused, and settings warn you first. Changes clear saved checks and are covered by Settings lock. In Commitment mode, turning a filter off takes 24 hours.

| Filter | Selected at first | What it adds |
| --- | --- | --- |
| [Control D Family Friendly](https://controld.com/free-dns) | Yes | Blocks malware, ads, trackers, drugs and alcohol |
| [CleanBrowsing Family](https://cleanbrowsing.org/filters) | Yes | Blocks proxies, VPNs and mixed sites such as Reddit |
| [Cloudflare Families](https://one.one.one.one/family) | Yes | Blocks malware |
| [AdGuard Family](https://adguard-dns.io/en/blog/adguard-dns-family-protection.html) | Yes | Blocks ads, trackers and phishing |
| [Cisco OpenDNS FamilyShield](https://umbrella.cisco.com/blog/enhancing-support-dns-encryption-with-dns-over-https) | No | Cisco’s preset family filtering |
| [CIRA Canadian Shield Family](https://www.cira.ca/en/canadian-shield/configure/summary-cira-canadian-shield-dns-resolver-addresses/) | No | Blocks malware and phishing |
| [DNS4EU Child Protection](https://joindns4.eu/for-public) | No | Blocks violence, drugs and malicious sites |

Updating from an earlier version keeps the filters you had on, including CleanBrowsing and Cloudflare, which used to be fixed.

### Connect a personal DNS profile

Open **DNS filters → Personal DNS profile**, choose a provider, enter your address and select **Connect**. The test looks up `example.com` through that profile.

| Provider | Address and block response |
| --- | --- |
| Control D | Use your endpoint’s DoH URL or resolver ID. Keep the default zero-address block response. [Setup guide](https://docs.controld.com/docs/deployment) |
| NextDNS | Copy the DoH URL or profile ID from **Setup**. Turn off **Block Page** so blocked lookups return a zero address. [NextDNS dashboard](https://my.nextdns.io/) |
| SafeDNS | Copy the **Encrypted DNS** policy URL. SafeDNS also supports the base DoH address for a network registered in your dashboard. Select **Empty DNS answer** for the policy’s block page so the extension can stop blocked visits. [Encrypted DNS setup](https://docs.safedns.com/books/installation-guides/page/encrypted-dns-setup-dohdot) · [Block page setup](https://docs.safedns.com/books/installation-guides/page/block-page-setup) |

To change profiles, choose **Request a switch**. The current profile stays active during the 24-hour wait. Afterward, choose **Switch profile** and confirm to check and activate the new connection. The request lapses if you do not confirm within the next 24 hours.

## How filtering works

Fresh checks ask the enabled public filters and your connected personal DNS profile in parallel. **A confirmed block from any enabled provider stops the visit**, even when another provider allows it.

Public filters that fail or time out appear as unavailable. Your connected personal DNS profile must allow the site and can verify it when all public filters are unreachable. If you use only public filters, at least one must allow the site. Unverified checks and plain DNS `NXDOMAIN` or `REFUSED` replies show a retry notice. Open **DNS filters** in the toolbar popup to see the replies for the current tab. For a fresh lookup with a per-provider breakdown, use **Help & about → Check a site**.

### First-visit protection and coverage

With **First-visit protection** and its optional website permission enabled, a hostname with a saved DNS approval loads directly. Other ordinary top-level HTTP and HTTPS GET visits wait on a local checking page for a decision. Redirects to a different hostname use that hostname's own decision. POST forms keep the usual navigation check and their contents are never replayed. With the option off, a page may begin loading during its check.

Filtering works at hostname level. First-visit protection excludes browser-internal pages, private hostnames, IP addresses, and embedded content. **Embedded pages** checks embedded pages separately. Requests served by a site's service worker can also fall outside the browser's request rules.

Turning off First-visit protection releases its optional website access unless another protection uses it. If Chrome or Edge drops the resolver grants as well, the extension reloads to restore them. A reload clears saved checks and locks any unlocked settings tab. The browser may remember your consent when you turn the option back on.

### Saved checks

- Up to 128 recent sites are kept. When the list is full, the site used least recently is dropped.
- Full approvals are cached for up to one hour per hostname and reused across pages and refreshes. An approval with an unavailable provider is cached for up to five minutes. When a provider responds on another check, affected approvals are rechecked on the next visit.
- Confirmed blocks, including zero-address replies and explicit DNS policy blocks, are cached for up to 24 hours.
- Switching profiles clears saved checks. After editing a provider rule, clear checks under **DNS filters > Saved site checks**. Manual checks and **Retry** ask for fresh answers.

### Site exceptions

Under **Exceptions**, add a hostname by itself or include its subdomains. Exceptions apply across personal DNS profiles in the installation. Network DNS still applies, and manual checks still ask the enabled providers.

Turn on **Commitment mode** under **Protection** to wait 24 hours before applying a new or broader exception. In **Pending exceptions**, select **Apply** and confirm once it is ready, or cancel at any time. It lapses if you do not confirm within the next 24 hours. Existing exceptions keep their scope during that wait. You can narrow or remove them immediately. Pending requests keep their original deadlines across browser restarts.

## Privacy and support

DNS lookups send the hostname to the enabled DNS providers. The extension stores settings and exceptions in your browser profile, with recent site checks kept for the browser session. Read the [privacy policy](PRIVACY.md) here or open it from **Help & about** in settings. For bug reports, open a [GitHub issue](https://github.com/jsculli0n/DNS-Tab-Badger-Extension/issues) and leave out private URLs, passwords, and personal resolver IDs or tokens.

## Development

The extension is plain JavaScript modules with no build step and no dependencies. To try a change, load the repository folder as an unpacked extension.

| Files | Role |
| --- | --- |
| `background.js` | Watches navigation, decides whether a tab may continue, sets the badge and answers the extension’s pages |
| `dns.js`, `filters.js`, `providers.js`, `profiles.js`, `filter-reach.js` | DNS lookups, the list of providers, and the combined decision |
| `allowed-cache.js`, `first-visit.js`, `checking.*` | Saved decisions and the check before a page loads |
| `embeds.js`, `protections.js`, `rules-*.json` | Embedded pages, Strict search and YouTube Restricted Mode |
| `exceptions.js`, `block-list.js`, `pending-changes.js`, `settings-lock.js` | Exceptions, blocked sites, 24-hour waits and the settings password |
| `popup.*`, `settings*`, `setup.*`, `blocked.*`, `confirm.js`, `result-view.js` | Pages and their shared parts. `popup.css` styles them all |

A new DNS provider needs an entry in `providers.js`, and its address in both `host_permissions` and `connect-src` in `manifest.json`. A test compares them.

Use Node.js 24 to run the tests with simulated DNS responses and browser APIs.

```sh
node --test
```

The tests do not start a browser, so also try navigation changes in Chrome or Edge. Failures in background work appear in the service worker’s console, opened from the extensions page, without site names.
