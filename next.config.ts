import os from "os";
import type { NextConfig } from "next";

function getLocalNetworkOrigins(): string[] {
  const origins = new Set<string>(["localhost", "127.0.0.1", "*.ts.net"]);
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && entry.address) {
        origins.add(entry.address);
      }
    }
  }
  return Array.from(origins);
}

const nextConfig: NextConfig = {
  serverExternalPackages: ["playwright-core"],
  allowedDevOrigins: getLocalNetworkOrigins(),
};

export default nextConfig;
