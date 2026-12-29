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

In the toolbar popup, choose **Open settings**. The **Protection checklist** shows which options are set up.

1. Turn on **First-visit protection** to check ordinary links before the page loads.
2. If public filters are often unreachable, connect a personal DNS profile you can reach and enable the categories you want to block in the provider’s dashboard.
3. Set a **Settings lock** password to protect changes to your filters, site exceptions, and first-visit protection. Someone you trust can keep the password for your own browser. A parent or caregiver can keep it for a family browser.
4. Open **Help & checks** to preview the block notice. On a block, **Leave this site** opens a new tab page and **Close tab** exits directly. **Show details** reveals the hostname.

Apply these settings in each browser profile your family uses. Settings unlock for the current settings tab until you close or reload it. Anyone who controls the browser can disable the extension or clear its data.

### Private windows

Chrome and Edge keep extensions out of Incognito and InPrivate windows until you allow them, so sites opened there are unfiltered by default. In **Protection checklist → Private windows**, open the extension details and turn on **Allow in Incognito** or **Allow in InPrivate**. Browsers cannot show extension pages in private windows, so a stopped site leaves a blank tab with the badge and a desktop notification. Open the popup to see the reason.

## Toolbar badge

| Badge | Meaning |
| --- | --- |
| **OK** (green) | The filters allowed the site |
| **~** (amber) | Allowed, but some filters could not verify it |
| **STOP** (red) | A filter blocked the site |
| **?** (amber) | A filter could not find the domain or refused the lookup |
| **!** (amber or red) | The site could not be verified, or the check failed |
| **EX** (blue) | A saved exception applied |

A tab that was open before the extension started has no badge. Open the popup and choose **Check this site**.

## DNS providers

Choose your public providers in **Protection > Your DNS filters**. Keep at least four enabled. Changes clear saved checks and are covered by Settings lock.

| Always enabled | Choose at least one |
| --- | --- |
| Control D Family Friendly | AdGuard Family (selected by default) |
| CleanBrowsing Family | [Cisco OpenDNS FamilyShield](https://umbrella.cisco.com/blog/enhancing-support-dns-encryption-with-dns-over-https) |
| Cloudflare Families | [CIRA Canadian Shield Family](https://www.cira.ca/en/canadian-shield/configure/summary-cira-canadian-shield-dns-resolver-addresses/) |
| | [DNS4EU Child Protection](https://joindns4.eu/for-public) |

### Connect a personal DNS profile

Open **Protection → Personal DNS profile**, choose a provider, enter your address and select **Connect**. The test looks up `example.com` through that profile.

| Provider | Address and block response |
| --- | --- |
| Control D | Use your endpoint’s DoH URL or resolver ID. Keep the default zero-address block response. [Setup guide](https://docs.controld.com/docs/deployment) |
| NextDNS | Copy the DoH URL or profile ID from **Setup**. Turn off **Block Page** so blocked lookups return a zero address. [NextDNS dashboard](https://my.nextdns.io/) |
| SafeDNS | Copy the **Encrypted DNS** policy URL. SafeDNS also supports the base DoH address for a network registered in your dashboard. Select **Empty DNS answer** for the policy’s block page so the extension can stop blocked visits. [Encrypted DNS setup](https://docs.safedns.com/books/installation-guides/page/encrypted-dns-setup-dohdot) · [Block page setup](https://docs.safedns.com/books/installation-guides/page/block-page-setup) |

To change profiles, choose **Request a switch**. The current profile stays active during the 24-hour wait. Afterward, choose **Switch profile** to check and activate the new connection.

## How filtering works

Fresh checks ask the enabled public filters and your connected personal DNS profile in parallel. **A confirmed block from any enabled provider stops the visit**, even when another provider allows it.

Public filters that fail or time out appear as unavailable. Your connected personal DNS profile must allow the site and can verify it when all public filters are unreachable. If you use only public filters, at least one must allow the site. Unverified checks and plain DNS `NXDOMAIN` or `REFUSED` replies show a retry notice. Open **How was this decided?** in the toolbar popup to see the replies for the current tab. For a fresh lookup with a per-provider breakdown, use **Help & checks → Check a site**.

### First-visit protection and coverage

With **First-visit protection** and its optional website permission enabled, a hostname with a saved DNS approval loads directly. Other ordinary top-level HTTP and HTTPS GET visits wait on a local checking page for a decision. Redirects to a different hostname use that hostname's own decision. POST forms keep the usual navigation check and their contents are never replayed. With the option off, a page may begin loading during its check.

Filtering works at hostname level. First-visit protection excludes browser-internal pages, private hostnames, IP addresses, and embedded content. Requests served by a site's service worker can also fall outside the browser's request rules.

Turning off First-visit protection releases its optional website access. If Chrome or Edge drops the resolver grants as well, the extension reloads to restore them. A reload clears saved checks and locks any unlocked settings tab. The browser may remember your consent when you turn the option back on.

### Saved checks

- Up to 128 recent sites are kept. When the list is full, the site used least recently is dropped.
- Full approvals are cached for up to one hour per hostname and reused across pages and refreshes. An approval with an unavailable provider is cached for up to five minutes. When a provider responds on another check, affected approvals are rechecked on the next visit.
- Confirmed blocks, including zero-address replies and explicit DNS policy blocks, are cached for up to 24 hours.
- Switching profiles clears saved checks. After editing a provider rule, clear checks under **Protection > Saved site checks**. Manual checks and **Retry** ask for fresh answers.

### Site exceptions

Under **Exceptions**, add a hostname by itself or include its subdomains. Exceptions apply across personal DNS profiles in the installation. Network DNS still applies, and manual checks still ask the enabled providers.

Turn on **Delay new exceptions** to wait 24 hours before applying a new or broader exception. In **Pending exceptions**, select **Apply** once it is ready or cancel at any time. Existing exceptions keep their scope during that wait. You can narrow or remove them immediately. To disable the delay, request the change, wait 24 hours, and confirm. Pending requests keep their original deadlines across browser restarts.

## Privacy and support

DNS lookups send the hostname to the enabled DNS providers. The extension stores settings and exceptions in your browser profile, with recent site checks kept for the browser session. Read the [privacy policy](PRIVACY.md) here or open **Privacy policy** in the extension popup. For bug reports, open a [GitHub issue](https://github.com/jsculli0n/DNS-Tab-Badger-Extension/issues) and leave out private URLs, passwords, and personal resolver IDs or tokens.

## Run the tests

Use Node.js 24 to run the resolver tests with simulated DNS responses.

```sh
node --test
```
