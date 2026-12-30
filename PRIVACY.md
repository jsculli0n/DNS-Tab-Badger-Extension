# DNS Tab Badger privacy policy

**Effective 29 December 2026**

DNS Tab Badger checks site hostnames against family DNS filters in Chrome and Edge. It runs in your browser and sends lookups directly to the enabled DNS providers. The project operates no server that receives your browsing data. The extension has no advertising, analytics, or data sales.

## DNS lookups

For an eligible site visit or a manual check, the extension sends the hostname, such as `example.com`, to the enabled providers using DNS over HTTPS. The extension handles the full address locally when it checks a navigation or offers a retry. If you turn on Embedded pages, it does the same for pages embedded in the sites you open. Sites on your own block list are stopped without a lookup. The DNS queries carry the hostname and DNS protocol fields. The extension sends them without browser cookies or a referrer.

Each provider can see the source IP address of the connection. If you connect a personal Control D, NextDNS, or SafeDNS profile, any profile ID, policy token, or client label in the address goes to that provider as part of the request. Verifying the connection sends a lookup for `example.com`. Setup sends the same lookup to the public filters you choose, to check that they answer. Providers handle lookups according to their own policies and settings, including any logging you enable.

- [Control D privacy policy](https://controld.com/privacy)
- [NextDNS privacy policy](https://nextdns.io/privacy)
- [SafeDNS privacy policy](https://www.safedns.com/privacy-policy)
- [Cloudflare public DNS privacy](https://developers.cloudflare.com/1.1.1.1/privacy/public-dns-resolver/)
- [CleanBrowsing privacy agreement](https://cleanbrowsing.org/privacy)
- [AdGuard DNS privacy policy](https://adguard-dns.io/en/privacy.html)
- [Cisco OpenDNS privacy statement](https://www.opendns.com/privacy-policy/)
- [CIRA Canadian Shield privacy policy](https://www.cira.ca/en/canadian-shield/privacy/)
- [DNS4EU data protection and privacy](https://joindns4.eu/learn/data-protection-and-privacy)

## Data kept in your browser

- **Settings.** The extension stores your provider selections, personal DNS address and profile name, pending changes, site exceptions, block list, optional protections, block page message, contact and link, and setup progress in your browser profile. It also stores when each DNS filter last answered, without any site names, to tell a filter your network never reaches from one that stopped working. If you use Settings lock, it stores a salted password verifier. It uses the password locally to create or check that verifier.
- **Recent checks.** The browser session holds per-tab verdicts, cached DNS decisions, and retry addresses when needed. With First-visit protection on, temporary browser rules use cached approvals for the exact hostname. The extension can reuse a full approval for up to one hour, an approval with an unavailable provider for up to five minutes, and a confirmed block for up to 24 hours. If you allow the extension in private windows, checks there use the same session data. If you turn on Embedded pages, the session also holds decisions for embedded hostnames. Closing and restarting the browser clears this session data.
- **Notifications.** Desktop notifications use a general message. The site hostname is available in the browser on the notice page under **Show details**.

## Browser permissions

The extension uses tab and navigation access to see top-level addresses, check sites, show the toolbar status, and display a notice when a site is stopped. Storage keeps your settings and recent checks. Notifications report a stopped site or a problem replacing the tab. Resolver access lets the extension contact the supported providers over HTTPS.

**First-visit protection** asks for additional access to HTTP and HTTPS sites. It uses browser request rules to hold ordinary top-level visits on a local checking page while the DNS check runs. Turning it off releases that optional website access when no other protection uses it.

**Strict search** and **YouTube Restricted Mode** use the same access to adjust requests to the supported search engines and YouTube. **Embedded pages** uses it to check pages embedded in other sites and empty the ones your filters or block list stop. It runs a short script only in an embedded page it is stopping, and does not read page contents.

## Manage your data

Under **DNS filters > Saved site checks**, you can clear cached DNS decisions. Under **Exceptions**, you can remove site exceptions and cancel pending requests. Under **Blocked sites**, you can request the removal of a blocked site. Under **Block page**, you can edit your block page. You can remove the extension from Chrome or Edge to clear its stored data from that browser profile. DNS providers handle any data they retain under their own policies.

## Contact and updates

For a privacy question, use [GitHub Issues](https://github.com/jsculli0n/DNS-Tab-Badger-Extension/issues). Issues are public. Keep private URLs, browsing history, passwords, resolver IDs, and policy tokens out of your report.

The current policy is published [on GitHub](https://github.com/jsculli0n/DNS-Tab-Badger-Extension/blob/main/PRIVACY.md) and bundled with the extension.
