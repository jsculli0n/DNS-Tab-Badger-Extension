export const extraFilterKey = "extraDnsFilters";

export const publicFilters = [
  {id: "controld", name: "Control D Family Friendly", endpoint: "https://freedns.controld.com/family", required: true},
  {id: "cleanbrowsing", name: "CleanBrowsing Family", endpoint: "https://doh.cleanbrowsing.org/doh/family-filter/", required: true},
  {id: "cloudflare", name: "Cloudflare Families", endpoint: "https://family.cloudflare-dns.com/dns-query", required: true},
  {id: "adguard", name: "AdGuard Family", endpoint: "https://family.adguard-dns.com/dns-query"},
  {
    id: "familyshield", name: "Cisco OpenDNS FamilyShield", endpoint: "https://familyshield.opendns.com/dns-query",
    // Cisco documents these addresses as its Umbrella block pages (document 224799).
    blockAddresses: [104, 105, 106, 107, 108, 110].map(last => [146, 112, 61, last])
  },
  {
    id: "cira", name: "CIRA Canadian Shield Family", endpoint: "https://family.canadianshield.cira.ca/dns-query",
    // Published observations of the dedicated Canadian Shield block-page redirectors (OpenDRR issue 122).
    blockAddresses: [[75, 2, 78, 236], [99, 83, 179, 4]]
  },
  {
    id: "dns4eu", name: "DNS4EU Child Protection", endpoint: "https://child.joindns4.eu/dns-query",
    // Observed IPv4 and IPv6 redirects to warning.joindns4.eu in DNS4EU filtering tests.
    blockAddresses: [[51, 15, 69, 11], [0x20, 0x01, 0x0b, 0xc8, 0x16, 0x40, 0x3f, 0xfd, 0xdc, 0, 0, 0xff, 0xfe, 0x4a, 0x3e, 0xc9]]
  }
];

function recognizedExtraFilters(value) {
  return publicFilters.filter(({id, required}) => !required && value.includes(id)).map(({id}) => id);
}

export function extraFilters(value) {
  const selected = Array.isArray(value) ? recognizedExtraFilters(value) : [];
  return selected.length ? selected : ["adguard"];
}

export function validateExtraFilters(value) {
  if (!Array.isArray(value) || !value.length) throw new Error("Choose at least one additional public DNS filter.");
  const selected = recognizedExtraFilters(value);
  if (selected.length !== new Set(value).size) throw new Error("Choose from the available additional DNS filters.");
  return selected;
}
