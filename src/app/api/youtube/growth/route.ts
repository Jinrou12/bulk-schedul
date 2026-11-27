import { NextRequest, NextResponse } from "next/server";
import {
  analyzeYouTubeChannel,
  discoverCompetitorChannelsByKeyword,
  generateYouTubeSeoPackage,
  getChannelGrowthConfig,
  scanCompetitorsAndGapAnalysis,
  updateChannelGrowthConfig,
  type ChannelNicheId,
} from "@/lib/youtube-growth-engine";
import { readStudioChannelAnalytics } from "@/lib/youtube-studio-browser";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const channelId = request.nextUrl.searchParams.get("channelId") || "";
    const channelName = request.nextUrl.searchParams.get("channelName") || "";
    if (!channelId) {
      return NextResponse.json(
        { error: "Missing channelId parameter" },
        { status: 400 }
      );
    }
    const config = getChannelGrowthConfig(channelId, channelName);
    return NextResponse.json({ config });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to load growth config";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const action = String(body?.action || "");
    const channelId = String(body?.channelId || "").trim();
    const channelName = String(body?.channelName || "").trim();

    if (action === "audit_channel") {
      if (!channelId) {
        return NextResponse.json(
          { error: "សូមជ្រើសរើសឆានែល YouTube ដែលចង់វិភាគជាមុនសិន!" },
          { status: 400 }
        );
      }
      const audit = await analyzeYouTubeChannel(channelId);
      const targetId = audit.channelId || channelId;
      const config = updateChannelGrowthConfig(
        targetId,
        { lastAudit: audit },
        audit.title || channelName
      );
      return NextResponse.json({ audit, config });
    }

    if (action === "discover_competitors") {
      const query = String(body?.query || channelName || "").trim();
      if (!query) {
        return NextResponse.json(
          { error: "សូមបញ្ចូលពាក្យគន្លឹះ ឬឈ្មោះប្រធានបទដើម្បីស្វែងរកឆានែលគូប្រជែង!" },
          { status: 400 }
        );
      }
      const discovered = await discoverCompetitorChannelsByKeyword(query, channelId);
      if (channelId) {
        updateChannelGrowthConfig(
          channelId,
          { lastDiscoveredCompetitors: discovered },
          channelName
        );
      }
      return NextResponse.json({ discovered });
    }

    if (action === "add_competitor") {
      const competitorInput = String(body?.competitorInput || "").trim();
      if (!channelId || !competitorInput) {
        return NextResponse.json(
          { error: "សូមបញ្ចូល Link ឬ Channel ID របស់គូប្រជែង!" },
          { status: 400 }
        );
      }
      const compAudit = await analyzeYouTubeChannel(competitorInput);
      const cur = getChannelGrowthConfig(channelId, channelName);
      const filtered = cur.competitors.filter(
        (c) => c.channelId !== compAudit.channelId
      );
      const next = updateChannelGrowthConfig(
        channelId,
        {
          competitors: [
            {
              channelId: compAudit.channelId,
              title: compAudit.title,
              handle: compAudit.handle,
              avatarUrl: compAudit.avatarUrl,
              subscriberText: compAudit.subscriberText,
              addedAt: new Date().toISOString(),
            },
            ...filtered,
          ].slice(0, 8),
        },
        channelName
      );
      return NextResponse.json({ config: next, addedAudit: compAudit });
    }

    if (action === "remove_competitor") {
      const targetCompId = String(body?.competitorChannelId || "").trim();
      if (!channelId || !targetCompId) {
        return NextResponse.json({ error: "Missing channelId or competitorChannelId" }, { status: 400 });
      }
      const cur = getChannelGrowthConfig(channelId, channelName);
      const next = updateChannelGrowthConfig(
        channelId,
        {
          competitors: cur.competitors.filter((c) => c.channelId !== targetCompId),
        },
        channelName
      );
      return NextResponse.json({ config: next });
    }

    if (action === "scan_competitors") {
      if (!channelId) {
        return NextResponse.json({ error: "Missing channelId" }, { status: 400 });
      }
      const config = getChannelGrowthConfig(channelId, channelName);
      if (config.competitors.length === 0) {
        return NextResponse.json(
          { error: "មិនទាន់មានឆានែលគូប្រជែងក្នុងបញ្ជីទេ! សូមចុច «ស្វែងរកគូប្រជែងស្វ័យប្រវត្តិ» ឬបន្ថែម Link គូប្រជែងជាមុនសិន។" },
          { status: 400 }
        );
      }
      let ownAudit = config.lastAudit || null;
      try {
        ownAudit = await analyzeYouTubeChannel(channelId);
      } catch {
        // proceed with cached audit if fresh fetch fails
      }
      const summary = await scanCompetitorsAndGapAnalysis(ownAudit, config.competitors);
      const nextConfig = updateChannelGrowthConfig(
        channelId,
        {
          ...(ownAudit ? { lastAudit: ownAudit } : {}),
          lastCompetitorSummary: summary,
        },
        ownAudit?.title || channelName
      );
      return NextResponse.json({ summary, ownAudit, config: nextConfig });
    }

    if (action === "quick_spy_competitors") {
      if (!channelId) {
        return NextResponse.json({ error: "Missing channelId" }, { status: 400 });
      }
      const query = String(body?.query || channelName || "")
        .replace(/\bfans?\b/gi, "")
        .trim();
      let config = getChannelGrowthConfig(channelId, channelName);
      let discovered = config.lastDiscoveredCompetitors || [];

      if (discovered.length === 0 && query) {
        discovered = await discoverCompetitorChannelsByKeyword(query, channelId);
      }

      let tracked = [...config.competitors];
      if (tracked.length === 0 && discovered.length > 0) {
        tracked = discovered.slice(0, 3).map((d) => ({
          ...d,
          addedAt: d.addedAt || new Date().toISOString(),
        }));
      }

      if (tracked.length === 0) {
        return NextResponse.json(
          {
            error:
              "រកមិនឃើញឆានែលគូប្រជែងសម្រាប់ពាក្យគន្លឹះនេះទេ! សូមសាកប្ដូរពាក្យស្វែងរក ឬបិទភ្ជាប់ Link ឆានែលគូប្រជែងដោយផ្ទាល់។",
          },
          { status: 404 }
        );
      }

      let ownAudit = config.lastAudit || null;
      try {
        ownAudit = await analyzeYouTubeChannel(channelId);
      } catch {
        // proceed even if own audit fails
      }

      const summary = await scanCompetitorsAndGapAnalysis(ownAudit, tracked);
      // Enrich tracked competitor subscriber counts & avatars from live scan
      const enrichedTracked = tracked.map((c) => {
        const scanned = summary.competitors.find((sc) => sc.channelId === c.channelId);
        return scanned
          ? {
              ...c,
              title: scanned.title || c.title,
              handle: scanned.handle || c.handle,
              avatarUrl: scanned.avatarUrl || c.avatarUrl,
              subscriberText: scanned.subscriberText || c.subscriberText,
            }
          : c;
      });

      config = updateChannelGrowthConfig(
        channelId,
        {
          competitors: enrichedTracked,
          lastDiscoveredCompetitors: discovered,
          ...(ownAudit ? { lastAudit: ownAudit } : {}),
          lastCompetitorSummary: summary,
        },
        ownAudit?.title || channelName
      );

      return NextResponse.json({
        config,
        ownAudit,
        summary,
        discovered,
      });
    }

    if (action === "toggle_checklist") {
      const itemId = String(body?.itemId || "").trim();
      if (!channelId || !itemId) {
        return NextResponse.json({ error: "Missing channelId or itemId" }, { status: 400 });
      }
      const cur = getChannelGrowthConfig(channelId, channelName);
      const exists = cur.checklistDoneIds.includes(itemId);
      const nextIds = exists
        ? cur.checklistDoneIds.filter((id) => id !== itemId)
        : [...cur.checklistDoneIds, itemId];
      const next = updateChannelGrowthConfig(
        channelId,
        { checklistDoneIds: nextIds },
        channelName
      );
      return NextResponse.json({ config: next });
    }

    if (action === "save_channel_strategy") {
      if (!channelId) {
        return NextResponse.json({ error: "Missing channelId" }, { status: 400 });
      }
      const next = updateChannelGrowthConfig(
        channelId,
        {
          ...(body.niche ? { niche: body.niche as ChannelNicheId } : {}),
          ...(typeof body.defaultPlaylistName === "string"
            ? { defaultPlaylistName: body.defaultPlaylistName.trim() }
            : {}),
          ...(typeof body.defaultPinnedComment === "string"
            ? { defaultPinnedComment: body.defaultPinnedComment.trim() }
            : {}),
          ...(typeof body.autoImportEndScreen === "boolean"
            ? { autoImportEndScreen: body.autoImportEndScreen }
            : {}),
        },
        channelName
      );
      return NextResponse.json({ config: next });
    }

    if (action === "read_studio_analytics") {
      const profileId =
        typeof body?.profileId === "string" ? body.profileId.trim() : undefined;
      if (!channelId) {
        return NextResponse.json(
          { error: "សូមជ្រើសរើសឆានែលដែលបាន Login ក្នុង Chrome Profile ជាមុនសិន!" },
          { status: 400 }
        );
      }
      const snapshot = await readStudioChannelAnalytics(profileId, channelId);
      const config = updateChannelGrowthConfig(
        channelId,
        { privateAnalytics: snapshot },
        channelName
      );
      return NextResponse.json({ analytics: snapshot, config });
    }

    if (action === "rewrite_seo") {
      const rawTitle = String(body?.rawTitle || "");
      const niche = body?.niche as ChannelNicheId | undefined;
      const pkg = generateYouTubeSeoPackage(rawTitle, channelName, niche);
      return NextResponse.json({ seo: pkg });
    }

    return NextResponse.json({ error: "Unknown growth action" }, { status: 400 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Growth Studio request failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
