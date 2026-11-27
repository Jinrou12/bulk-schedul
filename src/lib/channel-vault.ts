import fs from "fs";
import path from "path";
import { google } from "googleapis";
import { syncLocalEnvFromDisk } from "@/lib/auth";

export type StoredChannel = {
  id: string;
  title: string;
  customUrl: string;
  thumbnailUrl: string;
  uploadsPlaylistId: string;
  subscriberCount: number;
  videoCount: number;
  viewCount: number;
  accessToken: string;
  refreshToken?: string;
  accessTokenExpires?: number;
  accountEmail?: string;
  updatedAt: string;
};

const VAULT_PATH = path.join(process.cwd(), ".channels-vault.json");

export function readChannelVault(): StoredChannel[] {
  try {
    if (!fs.existsSync(VAULT_PATH)) return [];
    const raw = fs.readFileSync(VAULT_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeChannelVault(channels: StoredChannel[]): void {
  try {
    fs.writeFileSync(VAULT_PATH, JSON.stringify(channels, null, 2), "utf-8");
  } catch (err) {
    console.error("Failed to write channel vault:", err);
  }
}

export function upsertChannelInVault(channel: StoredChannel): StoredChannel[] {
  const current = readChannelVault();
  const idx = current.findIndex((c) => c.id === channel.id);
  if (idx >= 0) {
    current[idx] = {
      ...current[idx],
      ...channel,
      refreshToken: channel.refreshToken || current[idx].refreshToken,
      updatedAt: new Date().toISOString(),
    };
  } else {
    current.push({
      ...channel,
      updatedAt: new Date().toISOString(),
    });
  }
  writeChannelVault(current);
  return current;
}

export function removeChannelFromVault(channelId: string): StoredChannel[] {
  const current = readChannelVault().filter((c) => c.id !== channelId);
  writeChannelVault(current);
  return current;
}

export async function getAuthenticatedYouTubeClient(options: {
  channelId?: string | null;
  fallbackAccessToken?: string | null;
}) {
  const vault = readChannelVault();
  const target = options.channelId
    ? vault.find((c) => c.id === options.channelId)
    : vault[0];

  let accessToken = target?.accessToken || options.fallbackAccessToken || "";

  // Refresh if expired (or missing expiry timestamp) and refreshToken is available
  if (
    target &&
    target.refreshToken &&
    (!target.accessTokenExpires || Date.now() > target.accessTokenExpires - 60_000)
  ) {
    try {
      syncLocalEnvFromDisk();
      const response = await fetch("https://oauth2.googleapis.com/token", {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        method: "POST",
        body: new URLSearchParams({
          client_id: process.env.GOOGLE_CLIENT_ID || "",
          client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
          grant_type: "refresh_token",
          refresh_token: target.refreshToken,
        }),
      });
      const refreshed = await response.json();
      if (response.ok && refreshed.access_token) {
        accessToken = refreshed.access_token;
        upsertChannelInVault({
          ...target,
          accessToken: refreshed.access_token,
          accessTokenExpires:
            Date.now() + Number(refreshed.expires_in || 3600) * 1000,
          refreshToken: refreshed.refresh_token ?? target.refreshToken,
        });
      }
    } catch (err) {
      console.error("Failed to refresh vault channel token:", err);
    }
  }

  if (!accessToken) {
    throw new Error("No valid YouTube access token found for the selected channel.");
  }

  const oauth2Client = new google.auth.OAuth2();
  oauth2Client.setCredentials({ access_token: accessToken });

  return {
    youtube: google.youtube({ version: "v3", auth: oauth2Client }),
    channel: target || null,
  };
}

