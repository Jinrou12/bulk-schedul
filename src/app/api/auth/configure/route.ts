import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import {
  isGoogleOAuthConfigured,
  getMaskedGoogleClientId,
  syncLocalEnvFromDisk,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

const ENV_LOCAL_PATH = path.join(process.cwd(), ".env.local");

function upsertEnvLines(
  existingContent: string,
  updates: Record<string, string>
): string {
  const lines = existingContent ? existingContent.split(/\r?\n/) : [];
  const handled = new Set<string>();
  const nextLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) return line;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key in updates) {
      handled.add(key);
      return `${key}=${updates[key]}`;
    }
    return line;
  });

  for (const [key, val] of Object.entries(updates)) {
    if (!handled.has(key)) {
      nextLines.push(`${key}=${val}`);
    }
  }

  return `${nextLines.filter((l, i, arr) => !(i === arr.length - 1 && l === "")).join("\n")}\n`;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const clientId = String(body?.clientId || "").trim();
    const clientSecret = String(body?.clientSecret || "").trim();

    if (!clientId || !clientSecret) {
      return NextResponse.json(
        { error: "សូមបញ្ចូលទាំង Google Client ID និង Google Client Secret!" },
        { status: 400 }
      );
    }

    if (
      clientId === "your-google-client-id" ||
      clientSecret === "your-google-client-secret"
    ) {
      return NextResponse.json(
        { error: "សូមប្រើ Google Client ID & Secret ពិតប្រាកដពី Google Cloud Console!" },
        { status: 400 }
      );
    }

    if (/[\r\n]/.test(clientId) || /[\r\n]/.test(clientSecret)) {
      return NextResponse.json(
        { error: "Client ID ឬ Client Secret មានតួអក្សរចុះបន្ទាត់មិនត្រឹមត្រូវ។" },
        { status: 400 }
      );
    }

    syncLocalEnvFromDisk();
    const existingRaw = fs.existsSync(ENV_LOCAL_PATH)
      ? fs.readFileSync(ENV_LOCAL_PATH, "utf-8")
      : "# Auto-configured via YouTube Creator Studio Settings\n";

    const nextAuthSecret =
      process.env.NEXTAUTH_SECRET &&
      process.env.NEXTAUTH_SECRET !== "replace-with-a-random-32-char-secret" &&
      process.env.NEXTAUTH_SECRET !== "dev-fallback-nextauth-secret-change-in-prod"
        ? process.env.NEXTAUTH_SECRET
        : crypto.randomBytes(32).toString("hex");

    const nextAuthUrl = "http://localhost:3005";

    const updatedEnv = upsertEnvLines(existingRaw, {
      GOOGLE_CLIENT_ID: clientId,
      GOOGLE_CLIENT_SECRET: clientSecret,
      NEXTAUTH_URL: nextAuthUrl,
      NEXTAUTH_SECRET: nextAuthSecret,
    });

    fs.writeFileSync(ENV_LOCAL_PATH, updatedEnv, "utf-8");

    // Apply immediately to live runtime so Google Sign-In works right away without manual restart
    process.env.GOOGLE_CLIENT_ID = clientId;
    process.env.GOOGLE_CLIENT_SECRET = clientSecret;
    process.env.NEXTAUTH_URL = nextAuthUrl;
    process.env.NEXTAUTH_SECRET = nextAuthSecret;

    return NextResponse.json({
      success: true,
      oauthConfigured: isGoogleOAuthConfigured(),
      maskedClientId: getMaskedGoogleClientId(),
      redirectUri: "http://localhost:3005/api/auth/callback/google",
      message:
        "បានរក្សាទុក Google OAuth Credentials ចូល .env.local រួចរាល់! បងអាចចុចភ្ជាប់ឆានែល YouTube ពិតបានភ្លាម។",
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to save OAuth configuration";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

