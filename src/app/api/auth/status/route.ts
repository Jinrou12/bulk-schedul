import { NextResponse } from "next/server";
import {
  isGoogleOAuthConfigured,
  getMaskedGoogleClientId,
  syncLocalEnvFromDisk,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  syncLocalEnvFromDisk();
  return NextResponse.json({
    oauthConfigured: isGoogleOAuthConfigured(),
    maskedClientId: getMaskedGoogleClientId(),
    redirectUri: "http://localhost:3005/api/auth/callback/google",
    hasNextAuthSecret: Boolean(process.env.NEXTAUTH_SECRET?.trim()),
    hasNextAuthUrl: Boolean(process.env.NEXTAUTH_URL?.trim()),
  });
}
