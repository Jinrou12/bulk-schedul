import fs from "fs";
import http from "http";
import net from "net";
import path from "path";

const PROXY_POOL_PATH = path.join(process.cwd(), ".proxy-pool.json");

export interface StudioProxyPoolEntry {
  id: string;
  proxyUrl: string;
  displayUrl: string;
  rotateUrl: string | null;
  lastTestedIp: string | null;
  lastTestedAt: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  healthy: boolean | null;
  createdAt: string;
}

export interface StudioProxyPoolItemWithAssignment extends StudioProxyPoolEntry {
  assignedProfileId: string | null;
  assignedProfileLabel: string | null;
}

export interface ParsedProxyInfo {
  scheme: "http" | "https" | "socks4" | "socks5";
  host: string;
  port: number;
  username: string | null;
  password: string | null;
  normalizedUrl: string;
  displayUrl: string;
}

export interface ProxyHealthResult {
  ok: boolean;
  exitIp: string | null;
  latencyMs: number;
  error: string | null;
  normalizedProxy: string;
  displayProxy: string;
}

type ActiveRelayRecord = {
  server: http.Server;
  upstreamUrl: string;
  localPort: number;
  localProxyArg: string;
};

const globalRelayStore = globalThis as unknown as {
  __ytStudioAuthProxyRelays?: Map<string, ActiveRelayRecord>;
};

function getRelayMap(): Map<string, ActiveRelayRecord> {
  if (!globalRelayStore.__ytStudioAuthProxyRelays) {
    globalRelayStore.__ytStudioAuthProxyRelays = new Map();
  }
  return globalRelayStore.__ytStudioAuthProxyRelays;
}

export function sanitizeRotateUrl(rawUrl?: string | null): string | null {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return null;
  if (/[\s"'`;|&$<>\\]/.test(trimmed)) {
    throw new Error("Rotate IP Link មិនត្រឹមត្រូវទេ!");
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Rotate IP Link ត្រូវតែចាប់ផ្ដើមដោយ http:// ឬ https://");
    }
    return parsed.toString();
  } catch {
    throw new Error("Rotate IP Link មិនត្រឹមត្រូវទេ (ឧ. https://proxy-provider.com/rotate?key=...)");
  }
}

export function parseProxyServer(rawProxy: string): ParsedProxyInfo {
  const trimmed = (rawProxy || "").trim();
  if (!trimmed) {
    throw new Error("Proxy ទទេ!");
  }
  if (/[\s"'`;|&$<>\\]/.test(trimmed)) {
    throw new Error(
      "ទម្រង់ Proxy មិនត្រឹមត្រូវទេ! ឧទាហរណ៍៖ ip:port, ip:port:user:pass, http://ip:port, ឬ socks5://ip:port"
    );
  }

  let candidate = trimmed;

  // Support universal vendor 4-part format: host:port:username:password
  if (!/^[a-z0-9]+:\/\//i.test(candidate)) {
    const parts = candidate.split(":");
    if (parts.length === 4 && /^\d{2,5}$/.test(parts[1])) {
      const [host, port, user, pass] = parts;
      candidate = `http://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
    } else if (parts.length === 2 && /^\d{2,5}$/.test(parts[1])) {
      candidate = `http://${parts[0]}:${parts[1]}`;
    } else if (candidate.includes("@")) {
      candidate = `http://${candidate}`;
    } else {
      throw new Error(
        "ទម្រង់ Proxy មិនត្រឹមត្រូវទេ! សូមប្រើ ip:port, ip:port:user:pass, http://user:pass@ip:port ឬ socks5://ip:port"
      );
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(
      "ទម្រង់ Proxy មិនត្រឹមត្រូវទេ! ឧទាហរណ៍៖ 103.1.2.3:8080 ឬ 103.1.2.3:8080:user:pass"
    );
  }

  const rawScheme = parsed.protocol.replace(/:$/, "").toLowerCase();
  if (
    rawScheme !== "http" &&
    rawScheme !== "https" &&
    rawScheme !== "socks4" &&
    rawScheme !== "socks5"
  ) {
    throw new Error("គាំទ្រតែ Proxy ប្រភេទ http, https, socks4, ឬ socks5 ប៉ុណ្ណោះ!");
  }

  const host = parsed.hostname;
  const port = Number(parsed.port || (rawScheme === "https" ? 443 : rawScheme.startsWith("socks") ? 1080 : 80));
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Host ឬ Port របស់ Proxy មិនត្រឹមត្រូវទេ!");
  }

  const username = parsed.username ? decodeURIComponent(parsed.username) : null;
  const password = parsed.password ? decodeURIComponent(parsed.password) : null;

  if ((rawScheme === "socks4" || rawScheme === "socks5") && (username || password)) {
    throw new Error(
      "Chrome មិនគាំទ្រ socks5 មាន Username/Password ផ្ទាល់ទេ — សូមប្រើទម្រង់ HTTP (ip:port:user:pass) ឬ Whitelist IP លើ socks5://ip:port!"
    );
  }

  const authSegment =
    username !== null
      ? `${encodeURIComponent(username)}:${encodeURIComponent(password || "")}@`
      : "";
  const normalizedUrl = `${rawScheme}://${authSegment}${host}:${port}`;
  const displayUrl =
    username !== null
      ? `${rawScheme}://${username}:***@${host}:${port}`
      : `${rawScheme}://${host}:${port}`;

  return {
    scheme: rawScheme,
    host,
    port,
    username,
    password,
    normalizedUrl,
    displayUrl,
  };
}

export function sanitizeProxyServer(rawProxy?: string | null): string | null {
  const trimmed = (rawProxy || "").trim();
  if (!trimmed) return null;
  return parseProxyServer(trimmed).normalizedUrl;
}

export function maskProxyForDisplay(rawProxy?: string | null): string | null {
  const trimmed = (rawProxy || "").trim();
  if (!trimmed) return null;
  try {
    return parseProxyServer(trimmed).displayUrl;
  } catch {
    return trimmed.replace(/\/\/([^:@/]+):([^@/]+)@/, "//$1:***@");
  }
}

export function closeLocalProxyRelayForProfile(profileId: string): void {
  const relays = getRelayMap();
  const existing = relays.get(profileId);
  if (!existing) return;
  try {
    existing.server.close();
  } catch {
    // ignore
  }
  relays.delete(profileId);
}

/**
 * Resolves the exact `--proxy-server=...` argument for Chrome 158+:
 * - No proxy -> null
 * - No credentials (`http://ip:port` or `socks5://ip:port`) -> direct `--proxy-server=...`
 * - HTTP/HTTPS proxy WITH username:password -> spins up a clean local Node.js CONNECT/HTTP relay
 *   on `127.0.0.1:(cdpPort + 1000)` that injects `Proxy-Authorization: Basic ...` upstream with
 *   ZERO Chrome extensions and ZERO browser auth popups!
 */
export async function ensureChromeProxyArgForProfile(
  profileId: string,
  cdpPort: number,
  rawProxyServer?: string | null
): Promise<string | null> {
  if (!rawProxyServer || !rawProxyServer.trim()) {
    closeLocalProxyRelayForProfile(profileId);
    return null;
  }

  const info = parseProxyServer(rawProxyServer);
  if (info.username === null && info.password === null) {
    closeLocalProxyRelayForProfile(profileId);
    return `--proxy-server=${info.normalizedUrl}`;
  }

  const relays = getRelayMap();
  const existing = relays.get(profileId);
  if (existing && existing.upstreamUrl === info.normalizedUrl && existing.server.listening) {
    return existing.localProxyArg;
  }
  if (existing) {
    closeLocalProxyRelayForProfile(profileId);
  }

  const localPort = cdpPort + 1000;
  const authHeaderValue = `Basic ${Buffer.from(
    `${info.username || ""}:${info.password || ""}`
  ).toString("base64")}`;

  const server = http.createServer((clientReq, clientRes) => {
    const reqUrl = clientReq.url || "/";
    const headers: http.OutgoingHttpHeaders = {
      ...clientReq.headers,
      "proxy-authorization": authHeaderValue,
    };
    delete headers["proxy-connection"];

    const upstreamReq = http.request(
      {
        host: info.host,
        port: info.port,
        method: clientReq.method,
        path: reqUrl,
        headers,
      },
      (upstreamRes) => {
        clientRes.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
        upstreamRes.pipe(clientRes);
      }
    );

    upstreamReq.on("error", (err) => {
      if (!clientRes.headersSent) {
        clientRes.writeHead(502, { "Content-Type": "text/plain" });
      }
      clientRes.end(`Upstream proxy error: ${err.message}`);
    });

    clientReq.pipe(upstreamReq);
  });

  server.on("connect", (req, clientSocket, head) => {
    const targetAuthority = req.url || "";
    const upstreamSocket = net.connect(info.port, info.host, () => {
      const connectLines = [
        `CONNECT ${targetAuthority} HTTP/1.1`,
        `Host: ${targetAuthority}`,
        `Proxy-Authorization: ${authHeaderValue}`,
        "Proxy-Connection: Keep-Alive",
        "",
        "",
      ].join("\r\n");
      upstreamSocket.write(connectLines);
    });

    let headerBuf = Buffer.alloc(0);
    let tunnelEstablished = false;

    const onUpstreamData = (chunk: Buffer) => {
      if (tunnelEstablished) return;
      headerBuf = Buffer.concat([headerBuf, chunk]);
      const headerEnd = headerBuf.indexOf("\r\n\r\n");
      if (headerEnd === -1) return;

      tunnelEstablished = true;
      upstreamSocket.off("data", onUpstreamData);

      const headerText = headerBuf.subarray(0, headerEnd).toString("latin1");
      const firstLine = headerText.split("\r\n")[0] || "";
      const remainder = headerBuf.subarray(headerEnd + 4);

      if (/^HTTP\/1\.[01]\s+200\b/i.test(firstLine)) {
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (remainder.length > 0) clientSocket.write(remainder);
        if (head && head.length > 0) upstreamSocket.write(head);
        upstreamSocket.pipe(clientSocket);
        clientSocket.pipe(upstreamSocket);
      } else {
        clientSocket.write(
          `HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\n\r\nUpstream refused CONNECT: ${firstLine}`
        );
        clientSocket.destroy();
        upstreamSocket.destroy();
      }
    };

    upstreamSocket.on("data", onUpstreamData);
    upstreamSocket.on("error", () => {
      if (!clientSocket.destroyed) {
        try {
          clientSocket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        } catch {
          // ignore
        }
        clientSocket.destroy();
      }
    });
    clientSocket.on("error", () => {
      if (!upstreamSocket.destroyed) upstreamSocket.destroy();
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      reject(new Error(`មិនអាចបើក Local Auth Proxy Relay លើ Port ${localPort} បានទេ៖ ${err.message}`));
    };
    server.once("error", onError);
    server.listen(localPort, "127.0.0.1", () => {
      server.off("error", onError);
      resolve();
    });
  });

  const localProxyArg = `--proxy-server=http://127.0.0.1:${localPort}`;
  relays.set(profileId, {
    server,
    upstreamUrl: info.normalizedUrl,
    localPort,
    localProxyArg,
  });
  return localProxyArg;
}

function testHttpProxyExitIp(
  info: ParsedProxyInfo,
  timeoutMs: number
): Promise<{ exitIp: string }> {
  return new Promise((resolve, reject) => {
    const headers: http.OutgoingHttpHeaders = {
      Host: "api.ipify.org",
      "User-Agent": "YouTubeStudioPro-ProxyCheck/1.0",
      Connection: "close",
    };
    if (info.username !== null) {
      headers["Proxy-Authorization"] = `Basic ${Buffer.from(
        `${info.username}:${info.password || ""}`
      ).toString("base64")}`;
    }

    const req = http.request(
      {
        host: info.host,
        port: info.port,
        method: "GET",
        path: "http://api.ipify.org/?format=json",
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          if ((res.statusCode || 500) === 407) {
            reject(new Error("Proxy បដិសេធ Username ឬ Password (407 Proxy Authentication Required)"));
            return;
          }
          if ((res.statusCode || 500) >= 400) {
            reject(new Error(`Proxy ឆ្លើយតប HTTP ${res.statusCode}`));
            return;
          }
          try {
            const parsed = JSON.parse(body) as { ip?: string };
            if (parsed.ip && /^[0-9a-fA-F:.]{7,45}$/.test(parsed.ip.trim())) {
              resolve({ exitIp: parsed.ip.trim() });
              return;
            }
          } catch {
            // try regex fallback
          }
          const m = body.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/);
          if (m) {
            resolve({ exitIp: m[1] });
          } else {
            reject(new Error("Proxy ឆ្លើយតបមិនត្រឹមត្រូវ (រកមិនឃើញ IP ចេញ)"));
          }
        });
      }
    );

    req.on("timeout", () => {
      req.destroy();
      reject(new Error(`Proxy មិនឆ្លើយតបក្នុង ${Math.round(timeoutMs / 1000)} វិនាទី (Timeout)`));
    });
    req.on("error", (err) => {
      reject(new Error(`ភ្ជាប់ Proxy មិនបាន៖ ${err.message}`));
    });
    req.end();
  });
}

function testSocks5ProxyExitIp(
  info: ParsedProxyInfo,
  timeoutMs: number
): Promise<{ exitIp: string }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(info.port, info.host);
    let stage: "greeting" | "connect" | "http" = "greeting";
    let httpBuf = "";
    let settled = false;

    const finish = (err: Error | null, ip?: string) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve({ exitIp: ip || "" });
    };

    socket.setTimeout(timeoutMs, () => {
      finish(new Error(`SOCKS5 Proxy មិនឆ្លើយតបក្នុង ${Math.round(timeoutMs / 1000)} វិនាទី`));
    });
    socket.on("error", (err) => {
      finish(new Error(`ភ្ជាប់ SOCKS5 Proxy មិនបាន៖ ${err.message}`));
    });

    socket.on("connect", () => {
      // SOCKS5 greeting: version 5, 1 auth method, 0x00 (no auth)
      socket.write(Buffer.from([0x05, 0x01, 0x00]));
    });

    socket.on("data", (chunk: Buffer) => {
      if (stage === "greeting") {
        if (chunk.length < 2 || chunk[0] !== 0x05 || chunk[1] !== 0x00) {
          finish(new Error("SOCKS5 Proxy បដិសេធការភ្ជាប់ (អាចត្រូវការ Whitelist IP)"));
          return;
        }
        stage = "connect";
        const hostBuf = Buffer.from("api.ipify.org", "ascii");
        const reqBuf = Buffer.concat([
          Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
          hostBuf,
          Buffer.from([0x00, 0x50]), // port 80
        ]);
        socket.write(reqBuf);
        return;
      }

      if (stage === "connect") {
        if (chunk.length < 2 || chunk[0] !== 0x05 || chunk[1] !== 0x00) {
          finish(new Error(`SOCKS5 CONNECT បរាជ័យ (code ${chunk[1] ?? "unknown"})`));
          return;
        }
        stage = "http";
        socket.write(
          "GET /?format=json HTTP/1.1\r\nHost: api.ipify.org\r\nConnection: close\r\n\r\n"
        );
        return;
      }

      httpBuf += chunk.toString("utf8");
    });

    socket.on("end", () => {
      if (settled) return;
      const bodyStart = httpBuf.indexOf("\r\n\r\n");
      const body = bodyStart >= 0 ? httpBuf.slice(bodyStart + 4) : httpBuf;
      const m = body.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/);
      if (m) {
        finish(null, m[1]);
      } else {
        finish(new Error("SOCKS5 Proxy មិនបានបញ្ជូន IP ចេញត្រឡប់មកវិញទេ"));
      }
    });
  });
}

export async function testProxyServer(
  rawProxy: string,
  timeoutMs = 8000
): Promise<ProxyHealthResult> {
  const startedAt = Date.now();
  let info: ParsedProxyInfo;
  try {
    info = parseProxyServer(rawProxy);
  } catch (err: unknown) {
    return {
      ok: false,
      exitIp: null,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : "Proxy មិនត្រឹមត្រូវ",
      normalizedProxy: rawProxy,
      displayProxy: maskProxyForDisplay(rawProxy) || rawProxy,
    };
  }

  try {
    const res =
      info.scheme === "socks5"
        ? await testSocks5ProxyExitIp(info, timeoutMs)
        : await testHttpProxyExitIp(info, timeoutMs);
    const result: ProxyHealthResult = {
      ok: true,
      exitIp: res.exitIp,
      latencyMs: Date.now() - startedAt,
      error: null,
      normalizedProxy: info.normalizedUrl,
      displayProxy: info.displayUrl,
    };
    updateProxyPoolHealth(info.normalizedUrl, result);
    return result;
  } catch (err: unknown) {
    const result: ProxyHealthResult = {
      ok: false,
      exitIp: null,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : "Proxy មិនដំណើរការ",
      normalizedProxy: info.normalizedUrl,
      displayProxy: info.displayUrl,
    };
    updateProxyPoolHealth(info.normalizedUrl, result);
    return result;
  }
}

export async function triggerProxyRotateUrl(
  rawRotateUrl: string
): Promise<{ ok: boolean; message: string }> {
  const cleanUrl = sanitizeRotateUrl(rawRotateUrl);
  if (!cleanUrl) return { ok: false, message: "គ្មាន Rotate URL" };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(cleanUrl, { cache: "no-store", signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, message: `Rotate Link ឆ្លើយតប HTTP ${res.status}` };
    }
    return { ok: true, message: "បានហៅ Rotate IP Link ជោគជ័យ" };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "ហៅ Rotate IP Link មិនបាន",
    };
  }
}

export function readProxyPool(): StudioProxyPoolEntry[] {
  try {
    if (!fs.existsSync(PROXY_POOL_PATH)) return [];
    const raw = fs.readFileSync(PROXY_POOL_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.proxyUrl === "string" && item.proxyUrl.trim())
      .map((item) => ({
        id: String(item.id || `px_${Math.random().toString(36).slice(2, 8)}`),
        proxyUrl: String(item.proxyUrl),
        displayUrl: String(item.displayUrl || maskProxyForDisplay(item.proxyUrl) || item.proxyUrl),
        rotateUrl: typeof item.rotateUrl === "string" && item.rotateUrl.trim() ? item.rotateUrl.trim() : null,
        lastTestedIp: typeof item.lastTestedIp === "string" ? item.lastTestedIp : null,
        lastTestedAt: typeof item.lastTestedAt === "string" ? item.lastTestedAt : null,
        lastLatencyMs: typeof item.lastLatencyMs === "number" ? item.lastLatencyMs : null,
        lastError: typeof item.lastError === "string" ? item.lastError : null,
        healthy: typeof item.healthy === "boolean" ? item.healthy : null,
        createdAt: String(item.createdAt || new Date().toISOString()),
      }));
  } catch {
    return [];
  }
}

function writeProxyPool(entries: StudioProxyPoolEntry[]): void {
  try {
    fs.writeFileSync(PROXY_POOL_PATH, JSON.stringify(entries, null, 2), "utf-8");
  } catch {
    // ignore
  }
}

export function updateProxyPoolHealth(
  normalizedProxyUrl: string,
  result: ProxyHealthResult
): void {
  const pool = readProxyPool();
  let changed = false;
  const nowIso = new Date().toISOString();
  const next = pool.map((entry) => {
    if (entry.proxyUrl !== normalizedProxyUrl) return entry;
    changed = true;
    return {
      ...entry,
      lastTestedIp: result.exitIp || entry.lastTestedIp,
      lastTestedAt: nowIso,
      lastLatencyMs: result.latencyMs,
      lastError: result.error,
      healthy: result.ok,
    };
  });
  if (changed) writeProxyPool(next);
}

/**
 * Imports bulk proxies (one per line).
 * Supports:
 * - `ip:port`
 * - `ip:port:user:pass`
 * - `http://user:pass@ip:port`
 * - `socks5://ip:port`
 * - Optional rotate URL after `|` e.g. `1.2.3.4:8080:u:p|https://rotate.example.com/change`
 */
export function importProxiesToPool(rawText: string): {
  added: number;
  skipped: number;
  invalidLines: string[];
  pool: StudioProxyPoolEntry[];
} {
  const existing = readProxyPool();
  const existingUrls = new Set(existing.map((e) => e.proxyUrl));
  const lines = (rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

  let added = 0;
  let skipped = 0;
  const invalidLines: string[] = [];
  const next = [...existing];
  const nowIso = new Date().toISOString();

  for (const line of lines) {
    const [rawProxyPart, rawRotatePart] = line.split("|").map((s) => s.trim());
    try {
      const parsed = parseProxyServer(rawProxyPart);
      const rotateUrl = rawRotatePart ? sanitizeRotateUrl(rawRotatePart) : null;
      if (existingUrls.has(parsed.normalizedUrl)) {
        skipped += 1;
        continue;
      }
      existingUrls.add(parsed.normalizedUrl);
      next.push({
        id: `px_${Date.now().toString(36)}_${next.length + 1}`,
        proxyUrl: parsed.normalizedUrl,
        displayUrl: parsed.displayUrl,
        rotateUrl,
        lastTestedIp: null,
        lastTestedAt: null,
        lastLatencyMs: null,
        lastError: null,
        healthy: null,
        createdAt: nowIso,
      });
      added += 1;
    } catch {
      invalidLines.push(line);
    }
  }

  writeProxyPool(next);
  return { added, skipped, invalidLines, pool: next };
}

export function removeProxyFromPool(proxyId: string): StudioProxyPoolEntry[] {
  const existing = readProxyPool();
  const next = existing.filter((e) => e.id !== proxyId);
  writeProxyPool(next);
  return next;
}

export function pickFirstUnassignedProxyFromPool(
  usedProxyUrls: Set<string>
): StudioProxyPoolEntry | null {
  const pool = readProxyPool();
  // Prefer healthy proxies first, then untested proxies; skip known-dead proxies if healthier ones exist
  const unassigned = pool.filter((e) => !usedProxyUrls.has(e.proxyUrl));
  const preferred =
    unassigned.find((e) => e.healthy === true) ||
    unassigned.find((e) => e.healthy === null) ||
    unassigned[0] ||
    null;
  return preferred;
}

