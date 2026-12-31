// Names that only exist on a local network or are reserved, so public filters cannot check them.
export const localSuffixes = ["local", "localhost", "lan", "internal", "test", "invalid", "arpa", "onion", "home"];

export function siteHostname(value) {
  try {
    const url = new URL(value);
    const hostname = url.hostname.replace(/\.$/, "");
    if (["http:", "https:"].includes(url.protocol) && hostname.length <= 253 &&
        !localSuffixes.includes(hostname.split(".").pop().toLowerCase()) &&
        !/^(?:\d+\.){3}\d+$/.test(hostname) &&
        // Browsers also load names with underscores or edge hyphens, such as my_site.example.com.
        /^(?:[a-z0-9_-]{1,63}\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(hostname)) {
      return hostname;
    }
  } catch {
    return null;
  }
  return null;
}

function makeQuery(hostname, recordType) {
  const bytes = [0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
  for (const label of hostname.split(".")) {
    bytes.push(label.length, ...Array.from(label, letter => letter.charCodeAt(0)));
  }
  bytes.push(0, 0, recordType, 0, 1); // Root label, record type, IN class.
  bytes.push(0, 0, 41, 4, 208, 0, 0, 0, 0, 0, 0); // EDNS OPT, no options.
  return Uint8Array.from(bytes);
}

function nameEnd(data, offset) {
  while (offset < data.length) {
    const length = data[offset++];
    if (length === 0) return offset;
    if ((length & 0xc0) === 0xc0 && offset < data.length) {
      const pointer = ((length & 0x3f) << 8) | data[offset];
      if (pointer < offset - 1) return offset + 1;
    }
    if (length > 63 || offset + length > data.length) break;
    offset += length;
  }
  throw new Error("The resolver returned an invalid DNS name.");
}

function readName(data, offset) {
  const labels = [];
  for (let steps = 0; steps < 128 && offset < data.length; steps++) {
    const length = data[offset++];
    if (length === 0) return labels.join(".").toLowerCase();
    if ((length & 0xc0) === 0xc0) {
      offset = ((length & 0x3f) << 8) | data[offset];
    } else {
      labels.push(String.fromCharCode(...data.subarray(offset, offset + length)));
      offset += length;
    }
  }
  throw new Error("The resolver returned an invalid DNS name.");
}

function matchesBlockAddress(address, blockAddresses) {
  if (address.every(byte => byte === 0)) return true;
  // Some resolvers return IPv4-mapped block pages for AAAA lookups.
  const mapped = address.length === 16 && address[10] === 255 && address[11] === 255 &&
    address.subarray(0, 10).every(byte => byte === 0);
  const bytes = mapped ? address.subarray(12) : address;
  return blockAddresses.some(known => known.length === bytes.length && known.every((byte, i) => byte === bytes[i]));
}

function classifyAnswer(buffer, query, recordType, {blockAddresses = [], blockHosts = []}) {
  const bytes = new Uint8Array(buffer);
  const dns = new DataView(buffer);
  const questionEnd = query.length - 11; // The reply may omit the OPT record.
  if (bytes.length < questionEnd || dns.getUint16(0) !== 0 ||
      (bytes[2] & 0xfa) !== 0x80 || dns.getUint16(4) !== 1 ||
      !query.subarray(12, questionEnd).every((byte, i) => byte === bytes[12 + i])) {
    throw new Error("The resolver returned an unexpected DNS response.");
  }

  let status = bytes[3] & 0x0f;
  let foundAddress = false;
  let policyBlock = false;
  let blockReply = false;
  let offset = questionEnd;
  const answers = dns.getUint16(6);
  const additionalStart = answers + dns.getUint16(8);
  const total = additionalStart + dns.getUint16(10);
  for (let index = 0; index < total; index++) {
    offset = nameEnd(bytes, offset);
    if (offset + 10 > bytes.length) throw new Error("Incomplete DNS answer.");
    const type = dns.getUint16(offset);
    const dnsClass = dns.getUint16(offset + 2);
    const length = dns.getUint16(offset + 8);
    offset += 10;
    if (offset + length > bytes.length) throw new Error("Incomplete DNS record.");
    if (index >= additionalStart && type === 41) {
      status |= bytes[offset - 6] << 4;
      let option = offset;
      const end = offset + length;
      while (option < end) {
        if (option + 4 > end) throw new Error("Incomplete DNS option.");
        const code = dns.getUint16(option);
        const size = dns.getUint16(option + 2);
        option += 4;
        if (option + size > end || (code === 15 && size < 2)) throw new Error("Invalid DNS option.");
        if (code === 15 && [15, 16, 17].includes(dns.getUint16(option))) policyBlock = true;
        option += size;
      }
    }
    if (index < answers && type === recordType && dnsClass === 1 && length === (recordType === 1 ? 4 : 16)) {
      if (matchesBlockAddress(bytes.subarray(offset, offset + length), blockAddresses)) blockReply = true;
      foundAddress = true;
    }
    if (index < answers && type === 5 && dnsClass === 1 && blockHosts.length &&
        blockHosts.includes(readName(bytes, offset))) blockReply = true;
    offset += length;
  }
  if (policyBlock || (status === 0 && blockReply)) return "blocked";
  if (status === 3) return "nxdomain";
  if (status === 5) return "refused";
  if (status !== 0) throw new Error(`The resolver returned DNS error ${status}.`);
  return foundAddress ? "allowed" : "no-address";
}

export function shouldBlock(result) {
  return ["blocked", "nxdomain", "refused"].includes(result);
}

async function queryAddress(endpoint, hostname, recordType, signal, blockReplies) {
  const query = makeQuery(hostname, recordType);
  const encoded = btoa(String.fromCharCode(...query))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const response = await fetch(`${endpoint}?dns=${encoded}`, {
    headers: {Accept: "application/dns-message"},
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal
  });
  if (!response.ok) throw new Error(`The resolver returned HTTP ${response.status}.`);
  if (response.headers.get("content-type")?.split(";")[0].trim() !== "application/dns-message") {
    throw new Error("The endpoint did not return a DNS message. Check its DoH URL.");
  }
  return classifyAnswer(await response.arrayBuffer(), query, recordType, blockReplies);
}

export async function lookup(endpoint, hostname, blockReplies = {}) {
  const signal = AbortSignal.timeout(5000);
  const ipv4 = await queryAddress(endpoint, hostname, 1, signal, blockReplies);
  return ipv4 === "no-address" ? queryAddress(endpoint, hostname, 28, signal, blockReplies) : ipv4;
}
