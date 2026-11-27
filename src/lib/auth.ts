import fs from "fs";
import path from "path";
import { NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import { JWT } from "next-auth/jwt";

const ENV_LOCAL_PATH = path.join(process.cwd(), ".env.local");

/**
 * Syncs OAuth & NextAuth keys from .env.local into process.env at runtime so
 * saving credentials via the in-app Setup Modal works immediately without restarting Next.js.
 */
export function syncLocalEnvFromDisk(): void {
  try {
    if (!fs.existsSync(ENV_LOCAL_PATH)) return;
    const raw = fs.readFileSync(ENV_LOCAL_PATH, "utf-8");
    const managedKeys = new Set([
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "NEXTAUTH_URL",
      "NEXTAUTH_SECRET",
    ]);
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      if (!managedKeys.has(key)) continue;
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (val) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore disk read errors
  }
}

export function isGoogleOAuthConfigured(): boolean {
  syncLocalEnvFromDisk();
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return Boolean(
    clientId &&
      clientSecret &&
      clientId !== "your-google-client-id" &&
      clientSecret !== "your-google-client-secret" &&
      clientId !== "missing-google-client-id" &&
      clientSecret !== "missing-google-client-secret"
  );
}

export function getMaskedGoogleClientId(): string {
  syncLocalEnvFromDisk();
  const cid = process.env.GOOGLE_CLIENT_ID?.trim() || "";
  if (!cid || cid === "your-google-client-id" || cid === "missing-google-client-id") {
    return "";
  }
  if (cid.length <= 18) return `${cid.slice(0, 4)}***`;
  return `${cid.slice(0, 10)}...${cid.slice(-18)}`;
}

async function refreshAccessToken(token: JWT): Promise<JWT> {
  syncLocalEnvFromDisk();
  try {
    if (!token.refreshToken) {
      throw new Error("No refresh token available");
    }

    const response = await fetch("https://oauth2.googleapis.com/token", {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      method: "POST",
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID || "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
        grant_type: "refresh_token",
        refresh_token: token.refreshToken,
      }),
    });

    const refreshedTokens = await response.json();

    if (!response.ok) {
      throw refreshedTokens;
    }

    return {
      ...token,
      accessToken: refreshedTokens.access_token,
      accessTokenExpires: Date.now() + Number(refreshedTokens.expires_in || 3600) * 1000,
      refreshToken: refreshedTokens.refresh_token ?? token.refreshToken,
      error: undefined,
    };
  } catch (error) {
    console.error("Error refreshing access token", error);
    return {
      ...token,
      error: "RefreshAccessTokenError",
    };
  }
}

export function getAuthOptions(): NextAuthOptions {
  syncLocalEnvFromDisk();
  return {
    providers: [
      GoogleProvider({
        clientId: process.env.GOOGLE_CLIENT_ID || "missing-google-client-id",
        clientSecret:
          process.env.GOOGLE_CLIENT_SECRET || "missing-google-client-secret",
        authorization: {
          params: {
            scope: "openid email profile https://www.googleapis.com/auth/youtube",
            prompt: "consent",
            access_type: "offline",
            response_type: "code",
          },
        },
      }),
    ],
    callbacks: {
      async jwt({ token, account }) {
        if (account) {
          return {
            ...token,
            accessToken: account.access_token,
            accessTokenExpires: account.expires_at
              ? account.expires_at * 1000
              : Date.now() + Number(account.expires_in || 3600) * 1000,
            refreshToken: account.refresh_token ?? token.refreshToken,
            error: undefined,
          };
        }

        if (
          token.accessTokenExpires &&
          Date.now() < token.accessTokenExpires - 60_000
        ) {
          return token;
        }

        return refreshAccessToken(token);
      },
      async session({ session, token }) {
        session.accessToken = token.accessToken;
        session.refreshToken = token.refreshToken;
        session.accessTokenExpires = token.accessTokenExpires;
        session.error = token.error;
        return session;
      },
    },
    secret:
      process.env.NEXTAUTH_SECRET ||
      "dev-fallback-nextauth-secret-change-in-prod",
  };
}

export const authOptions: NextAuthOptions = getAuthOptions();

