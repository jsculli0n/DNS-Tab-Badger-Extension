export const filterKey = "extraDnsFilters";
export const minimumFilters = 3;

export const personalProviders = {
  controld: {
    name: "Control D", host: "dns.controld.com",
    path: /^\/[a-z0-9_-]+(?:\/[a-z0-9-]+)?\/?$/i,
    placeholder: "https://dns.controld.com/…",
    hint: "Copy the DoH URL or resolver ID from Endpoints. Use the default zero-address block response.",
    guide: "https://docs.controld.com/docs/deployment"
  },
  nextdns: {
    name: "NextDNS", host: "dns.nextdns.io",
    path: /^\/[0-9a-f]{6}(?:\/[^/]+)?\/?$/i,
    placeholder: "https://dns.nextdns.io/…",
    hint: "Copy the DoH URL or profile ID from Setup. Turn off Block Page so blocked queries return a zero address.",
    guide: "https://my.nextdns.io/"
  },
  safedns: {
    name: "SafeDNS", host: "doh.safedns.com",
    path: /^\/$/,
    placeholder: "https://<token>.doh.safedns.com/",
    hint: "Copy the Encrypted DNS policy URL. Select the empty DNS answer block-page option in SafeDNS so the extension can stop blocked visits.",
    guide: "https://docs.safedns.com/books/installation-guides/page/encrypted-dns-setup-dohdot"
  }
};

export function personalProviderId(endpoint) {
  if (!endpoint) return null;
  try {
    const {hostname} = new URL(endpoint);
    if (/^(?:[a-z0-9-]+\.)?doh\.safedns\.com$/.test(hostname)) return "safedns";
    return Object.keys(personalProviders).find(id => personalProviders[id].host === hostname) ?? null;
  } catch {
    return null;
  }
}

export function endpointUrl(value, id) {
  const input = typeof value === "string" ? value.trim() : "";
  const selected = id ?? (input.includes("://") ? personalProviderId(input) : "controld");
  const provider = Object.hasOwn(personalProviders, selected) ? personalProviders[selected] : null;
  if (!provider) throw new Error("Choose a supported personal DNS provider.");

  let url;
  try {
    const address = input.includes("://") || selected === "safedns" ? input : `https://${provider.host}/${input}`;
    url = new URL(address);
  } catch {
    throw new Error(`Enter the DNS-over-HTTPS address for ${provider.name}.`);
  }
  if (url.protocol !== "https:" || personalProviderId(url.href) !== selected || url.port ||
      url.username || url.password || url.search || url.hash || !provider.path.test(url.pathname)) {
    throw new Error(`Enter the personal DNS-over-HTTPS address for ${provider.name}.`);
  }
  return url.href.replace(/\/$/, "");
}

export function personalProviderLabel(endpoint) {
  const provider = personalProviders[personalProviderId(endpoint)];
  return provider ? "Custom " + provider.name : "";
}

export function isPersonalProviderLabel(label) {
  return Object.values(personalProviders).some(provider => "Custom " + provider.name === label);
}

export const publicFilters = [
  {id: "controld", name: "Control D Family Friendly", blocks: "Also blocks malware, ads, trackers, drugs and alcohol", endpoint: "https://freedns.controld.com/family"},
  {id: "cleanbrowsing", name: "CleanBrowsing Family", blocks: "Also blocks proxies, VPNs and mixed sites such as Reddit", endpoint: "https://doh.cleanbrowsing.org/doh/family-filter/"},
  {id: "cloudflare", name: "Cloudflare Families", blocks: "Also blocks malware", endpoint: "https://family.cloudflare-dns.com/dns-query"},
  {
    id: "adguard", name: "AdGuard Family", blocks: "Also blocks ads, trackers and phishing", endpoint: "https://family.adguard-dns.com/dns-query",
    // AdGuard answers adult and dangerous sites with a CNAME to these block pages
    // (AdGuardDNS config.dist.yaml, adult_blocking and safe_browsing).
    blockHosts: ["family-block.dns.adguard.com", "standard-block.dns.adguard.com"]
  },
  {
    id: "familyshield", name: "Cisco OpenDNS FamilyShield", blocks: "Cisco’s preset family filtering", endpoint: "https://familyshield.opendns.com/dns-query",
    // Cisco documents these addresses as its Umbrella block pages (document 224799).
    blockAddresses: [104, 105, 106, 107, 108, 110].map(last => [146, 112, 61, last])
  },
  {
    id: "cira", name: "CIRA Canadian Shield Family", blocks: "Also blocks malware and phishing", endpoint: "https://family.canadianshield.cira.ca/dns-query",
    // Published observations of the dedicated Canadian Shield block-page redirectors (OpenDRR issue 122).
    blockAddresses: [[75, 2, 78, 236], [99, 83, 179, 4]]
  },
  {
    id: "dns4eu", name: "DNS4EU Child Protection", blocks: "Also blocks violence, drugs and malicious sites", endpoint: "https://child.joindns4.eu/dns-query",
    // Observed IPv4 and IPv6 redirects to warning.joindns4.eu in DNS4EU filtering tests.
    blockAddresses: [[51, 15, 69, 11], [0x20, 0x01, 0x0b, 0xc8, 0x16, 0x40, 0x3f, 0xfd, 0xdc, 0, 0, 0xff, 0xfe, 0x4a, 0x3e, 0xc9]]
  }
];

const defaultFilters = ["controld", "cleanbrowsing", "cloudflare", "adguard"];

function recognizedFilters(ids) {
  return publicFilters.filter(({id}) => ids.includes(id)).map(({id}) => id);
}

// A selection that is missing or too small is topped up with the defaults.
export function activeFilters(ids) {
  const selected = Array.isArray(ids) ? recognizedFilters(ids) : [];
  return selected.length >= minimumFilters ? selected : recognizedFilters([...selected, ...defaultFilters]);
}

// Before 1.6, CleanBrowsing and Cloudflare were always on and not saved. Before 1.5,
// Control D was too, and the rest were a plain list. Keep those filters on for them.
export function savedFilters(saved) {
  if (saved?.filters) return activeFilters(saved.filters);
  const extras = Array.isArray(saved) ? [...saved, "controld"] : saved?.ids ?? [];
  return activeFilters(["cleanbrowsing", "cloudflare", ...extras]);
}

export const reachKey = "filterReach";
const week = 7 * 24 * 60 * 60 * 1000;

export function recentlyAnswered(reach, name) {
  return Date.now() - reach?.[name] < week;
}

// True when a filter that normally answers did not, or an answer had no address.
export function isIncomplete({missing, answers} = {}) {
  return Boolean(missing?.length) || Object.values(answers || {}).includes("no-address");
}

export function answerCount(answers) {
  const replies = Object.values(answers || {});
  return {answered: replies.filter(reply => !["unavailable", "pending"].includes(reply)).length, total: replies.length};
}

export function validateFilters(ids) {
  if (!Array.isArray(ids)) throw new Error("Choose at least three DNS filters.");
  const selected = recognizedFilters(ids);
  if (selected.length !== new Set(ids).size) throw new Error("Choose from the available DNS filters.");
  if (selected.length < minimumFilters) throw new Error("Choose at least three DNS filters.");
  return selected;
}
