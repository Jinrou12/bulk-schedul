"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type {
  ChannelAuditReport,
  ChannelGrowthProfileConfig,
  ChannelNicheId,
  CompetitorScanSummary,
  TrackedCompetitor,
} from "@/lib/youtube-growth-engine";

export type GrowthStudioChannelOption = {
  channelId: string;
  channelName: string;
  profileId?: string;
  avatarUrl?: string | null;
};

type GrowthStudioPanelProps = {
  channels: GrowthStudioChannelOption[];
  activeChannelId: string;
  activeProfileId?: string;
  onApplyStrategyToStage4?: (strategy: {
    niche: ChannelNicheId;
    defaultPlaylistName: string;
    defaultPinnedComment: string;
    autoImportEndScreen: boolean;
  }) => void;
  onUseTopicInspiration?: (title: string) => void;
  onToast: (type: "success" | "error" | "info", msg: string) => void;
};

const WEEKLY_STRATEGY_CHECKLIST: Array<{
  id: string;
  title: string;
  desc: string;
  tag: string;
}> = [
  {
    id: "setup_banner_about",
    title: "បំពេញ Banner + About Description + Channel Keywords",
    desc: "ដាក់ពាក្យគន្លឹះប្រចាំប្រធានបទក្នុង YouTube Studio ➔ Settings ➔ Channel Keywords ដើម្បីឱ្យ Algorithm ស្គាល់ប្រភេទអ្នកមើល។",
    tag: "គ្រឹះឆានែល",
  },
  {
    id: "setup_playlists",
    title: "បង្កើត Playlist ២–៣ តាមប្រធានបទ ហើយបើក Auto-Playlist ក្នុងផ្ទាំងទី ៤",
    desc: "ជួយឱ្យអ្នកមើលស្ដាប់វីដេអូទី ២ និងទី ៣ បន្តគ្នាក្នុងឆានែលយើង (បង្កើន Session Time)។",
    tag: "Session Time",
  },
  {
    id: "clean_youtube_title",
    title: "ឈប់ដាក់ #Hashtag លើចំណងជើង — ប្រើ 1-Click SEO Rewriter ក្នុងផ្ទាំងទី ៣",
    desc: "រក្សាចំណងជើង ៥០–៧០ តួអក្សរស្អាត ហើយដាក់ Hashtag ៣–៥ នៅបាត Description វិញ។",
    tag: "CTR",
  },
  {
    id: "mobile_thumbnail_contrast",
    title: "ផ្ទៀង Thumbnail លើ Mobile Simulator + បើក Auto Dark Scrim",
    desc: "ធានាថាអក្សរខ្មែរលើ Thumbnail ធំច្បាស់អានបានងាយលើអេក្រង់ទូរស័ព្ទតូច។",
    tag: "CTR",
  },
  {
    id: "prime_time_schedule",
    title: "ប្រើ Smart Auto-Schedule តាមម៉ោងមាស (កុំផុស Public Now ម៉ោងយប់ជ្រៅ)",
    desc: "ធម្មទេសនា៖ 06:00 & 19:00 | ព័ត៌មាន៖ 07:30, 12:00, 19:30 ដើម្បីចាប់សន្ទុះ ២ ម៉ោងដំបូង។",
    tag: "Velocity",
  },
  {
    id: "end_screen_pinned_comment",
    title: "បើក Auto End Screen + Pinned Comment សួរសំណួរជំរុញការ Comment",
    desc: "អ្នកមើល Comment ច្រើន + ចុចវីដេអូបន្ទាប់ = Algorithm រុញ Suggest ខ្លាំងបំផុត។",
    tag: "Suggest",
  },
];

function formatDurationBadge(sec: number): string {
  if (!sec || sec <= 0) return "0:00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function GrowthStudioPanel({
  channels,
  activeChannelId,
  activeProfileId,
  onApplyStrategyToStage4,
  onUseTopicInspiration,
  onToast,
}: GrowthStudioPanelProps) {
  const [manualChannelId, setManualChannelId] = useState<string>("");
  const selectedChannelId =
    manualChannelId || activeChannelId || channels[0]?.channelId || "";
  const [growthConfig, setGrowthConfig] =
    useState<ChannelGrowthProfileConfig | null>(null);
  const [auditReport, setAuditReport] = useState<ChannelAuditReport | null>(null);
  const [competitorSummary, setCompetitorSummary] =
    useState<CompetitorScanSummary | null>(null);
  const [discoveredCompetitors, setDiscoveredCompetitors] = useState<
    TrackedCompetitor[]
  >([]);

  const [loadingAudit, setLoadingAudit] = useState(false);
  const [loadingCompScan, setLoadingCompScan] = useState(false);
  const [loadingDiscover, setLoadingDiscover] = useState(false);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [savingStrategy, setSavingStrategy] = useState(false);

  const [competitorInput, setCompetitorInput] = useState("");
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [subTab, setSubTab] = useState<"audit" | "competitors" | "strategy">("audit");
  const autoAuditedChannelsRef = useRef<Set<string>>(new Set());
  const autoDiscoveredChannelsRef = useRef<Set<string>>(new Set());
  const activeChannelIdRef = useRef<string>(selectedChannelId);
  const channelsRef = useRef<GrowthStudioChannelOption[]>(channels);
  const onApplyStrategyRef = useRef(onApplyStrategyToStage4);
  const lastAppliedStrategyKeyRef = useRef<string>("");

  useEffect(() => {
    activeChannelIdRef.current = selectedChannelId;
  }, [selectedChannelId]);

  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);

  useEffect(() => {
    onApplyStrategyRef.current = onApplyStrategyToStage4;
  }, [onApplyStrategyToStage4]);

  const activeChanObj =
    channels.find((c) => c.channelId === selectedChannelId) || channels[0] || null;

  const loadConfigForChannel = useCallback(async (cid: string, cname: string) => {
    if (!cid) return;
    try {
      const res = await fetch(
        `/api/youtube/growth?channelId=${encodeURIComponent(
          cid
        )}&channelName=${encodeURIComponent(cname)}`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (activeChannelIdRef.current !== cid) return;
      const cfg = data?.config as ChannelGrowthProfileConfig | undefined;
      if (!cfg) return;

      setGrowthConfig(cfg);
      setAuditReport(cfg.lastAudit || null);
      setCompetitorSummary(cfg.lastCompetitorSummary || null);
      setDiscoveredCompetitors(cfg.lastDiscoveredCompetitors || []);

      const nextStrat = {
        niche: cfg.niche,
        defaultPlaylistName: cfg.defaultPlaylistName || "",
        defaultPinnedComment: cfg.defaultPinnedComment || "",
        autoImportEndScreen: cfg.autoImportEndScreen !== false,
      };
      const stratKey = JSON.stringify(nextStrat);
      if (lastAppliedStrategyKeyRef.current !== stratKey) {
        lastAppliedStrategyKeyRef.current = stratKey;
        onApplyStrategyRef.current?.(nextStrat);
      }

      // Auto-scan own channel on first visit if never audited yet!
      if (!cfg.lastAudit && !autoAuditedChannelsRef.current.has(cid)) {
        autoAuditedChannelsRef.current.add(cid);
        setLoadingAudit(true);
        fetch("/api/youtube/growth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "audit_channel",
            channelId: cid,
            channelName: cname,
          }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((auditData) => {
            if (activeChannelIdRef.current !== cid || !auditData) return;
            if (auditData.audit) setAuditReport(auditData.audit);
            if (auditData.config) setGrowthConfig(auditData.config);
          })
          .catch(() => {
            // ignore background auto-audit error
          })
          .finally(() => {
            if (activeChannelIdRef.current === cid) {
              setLoadingAudit(false);
            }
          });
      }

      // Auto-discover competitors in background if this channel has no competitors or suggestions yet!
      const defaultTopic = cname.replace(/\bfans?\b/gi, "").trim();
      if (
        defaultTopic &&
        (!cfg.competitors || cfg.competitors.length === 0) &&
        (!cfg.lastDiscoveredCompetitors || cfg.lastDiscoveredCompetitors.length === 0) &&
        !autoDiscoveredChannelsRef.current.has(cid)
      ) {
        autoDiscoveredChannelsRef.current.add(cid);
        setLoadingDiscover(true);
        fetch("/api/youtube/growth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "discover_competitors",
            channelId: cid,
            channelName: cname,
            query: defaultTopic,
          }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((discData) => {
            if (activeChannelIdRef.current !== cid || !discData) return;
            if (Array.isArray(discData.discovered)) {
              setDiscoveredCompetitors(discData.discovered);
            }
          })
          .catch(() => {
            // ignore background auto-discover error
          })
          .finally(() => {
            if (activeChannelIdRef.current === cid) {
              setLoadingDiscover(false);
            }
          });
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!selectedChannelId) return;
    const ch = channelsRef.current.find((c) => c.channelId === selectedChannelId);
    const timer = setTimeout(() => {
      setAuditReport(null);
      setCompetitorSummary(null);
      setDiscoveredCompetitors([]);
      setDiscoverQuery(ch?.channelName?.replace(/\bfans?\b/gi, "").trim() || "");
      loadConfigForChannel(selectedChannelId, ch?.channelName || "");
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedChannelId, loadConfigForChannel]);

  const handleRunChannelAudit = async () => {
    if (!selectedChannelId) {
      onToast("error", "សូមជ្រើសរើសឆានែលដែលបានភ្ជាប់ជាមុនសិន!");
      return;
    }
    setLoadingAudit(true);
    try {
      const res = await fetch("/api/youtube/growth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "audit_channel",
          channelId: selectedChannelId,
          channelName: activeChanObj?.channelName || "",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Audit failed");
      setAuditReport(data.audit);
      if (data.config) setGrowthConfig(data.config);
      onToast(
        "success",
        `✅ វិភាគឆានែល "${data.audit.title}" រួចរាល់ — ពិន្ទុសុខភាព ${data.audit.healthScore}/100!`
      );
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Audit failed");
    } finally {
      setLoadingAudit(false);
    }
  };

  const handleReadPrivateStudioAnalytics = async () => {
    if (!selectedChannelId) return;
    setLoadingAnalytics(true);
    onToast(
      "info",
      "📊 កំពុងអានតួលេខ CTR %, Impressions និង Watch Time ពី YouTube Studio ស្ងាត់ៗ..."
    );
    try {
      const res = await fetch("/api/youtube/growth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "read_studio_analytics",
          channelId: selectedChannelId,
          channelName: activeChanObj?.channelName || "",
          profileId: activeChanObj?.profileId || activeProfileId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed reading Studio Analytics");
      if (data.config) setGrowthConfig(data.config);
      onToast(
        "success",
        data.analytics?.ctrPercent28d
          ? `✅ ទាញ Analytics ជោគជ័យ! CTR 28 ថ្ងៃ៖ ${data.analytics.ctrPercent28d}`
          : "✅ បានស្កេនផ្ទាំង YouTube Studio Analytics រួចរាល់!"
      );
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Failed analytics scan");
    } finally {
      setLoadingAnalytics(false);
    }
  };

  const handleDiscoverCompetitors = async () => {
    const q = (discoverQuery || activeChanObj?.channelName || "").trim();
    if (!q) {
      onToast("error", "សូមវាយពាក្យគន្លឹះប្រធានបទឆានែលជាមុនសិន!");
      return;
    }
    setLoadingDiscover(true);
    try {
      const res = await fetch("/api/youtube/growth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "discover_competitors",
          channelId: selectedChannelId,
          query: q,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Discover failed");
      setDiscoveredCompetitors(data.discovered || []);
      onToast(
        "success",
        `🔍 រកឃើញឆានែលគូប្រជែងចំនួន ${(data.discovered || []).length} ក្នុងប្រធានបទ "${q}"!`
      );
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Discover failed");
    } finally {
      setLoadingDiscover(false);
    }
  };

  const handleAddCompetitor = async (inputOverride?: string) => {
    const target = (inputOverride || competitorInput).trim();
    if (!selectedChannelId || !target) {
      onToast("error", "សូមបញ្ចូល Link ឬ @handle ឆានែលគូប្រជែង!");
      return;
    }
    setLoadingCompScan(true);
    try {
      const res = await fetch("/api/youtube/growth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_competitor",
          channelId: selectedChannelId,
          channelName: activeChanObj?.channelName || "",
          competitorInput: target,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Add competitor failed");
      setGrowthConfig(data.config);
      if (!inputOverride) setCompetitorInput("");
      onToast("success", `➕ បានបន្ថែមគូប្រជែង "${data.addedAudit?.title || target}"!`);
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Failed to add competitor");
    } finally {
      setLoadingCompScan(false);
    }
  };

  const handleRemoveCompetitor = async (compId: string) => {
    try {
      const res = await fetch("/api/youtube/growth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "remove_competitor",
          channelId: selectedChannelId,
          competitorChannelId: compId,
        }),
      });
      const data = await res.json();
      if (res.ok && data.config) {
        setGrowthConfig(data.config);
        onToast("info", "បានដកឆានែលគូប្រជែងចេញពីបញ្ជី។");
      }
    } catch {
      // ignore
    }
  };

  const handleScanCompetitors = async () => {
    if (!selectedChannelId) return;
    setLoadingCompScan(true);
    try {
      const res = await fetch("/api/youtube/growth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "scan_competitors",
          channelId: selectedChannelId,
          channelName: activeChanObj?.channelName || "",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Competitor scan failed");
      setCompetitorSummary(data.summary);
      if (data.ownAudit) setAuditReport(data.ownAudit);
      if (data.config) setGrowthConfig(data.config);
      onToast(
        "success",
        `🔥 ស្កេនគូប្រជែង ${data.summary?.competitors?.length || 0} ឆានែលរួចរាល់ — រកឃើញវីដេអូផ្ទុះ ${data.summary?.topOutliers?.length || 0}!`
      );
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Scan failed");
    } finally {
      setLoadingCompScan(false);
    }
  };

  const handleQuickSpyTopCompetitors = async () => {
    if (!selectedChannelId) return;
    setLoadingCompScan(true);
    onToast(
      "info",
      "⚡ កំពុងរើស Top 3 ឆានែលគូប្រជែង ហើយស្កេនរកវីដេអូផ្ទុះ (Outlier Spy) ស្វ័យប្រវត្តិ..."
    );
    try {
      const res = await fetch("/api/youtube/growth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "quick_spy_competitors",
          channelId: selectedChannelId,
          channelName: activeChanObj?.channelName || "",
          query: (discoverQuery || activeChanObj?.channelName || "").trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Quick competitor spy failed");
      if (data.config) setGrowthConfig(data.config);
      if (data.ownAudit) setAuditReport(data.ownAudit);
      if (data.summary) setCompetitorSummary(data.summary);
      if (Array.isArray(data.discovered)) setDiscoveredCompetitors(data.discovered);
      onToast(
        "success",
        `🔥 ស្កេនគូប្រជែង ${data.summary?.competitors?.length || 0} ឆានែលរួចរាល់ — រកឃើញវីដេអូផ្ទុះ ${data.summary?.topOutliers?.length || 0} និងបានរក្សាទុកស្វ័យប្រវត្តិ!`
      );
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Quick spy failed");
    } finally {
      setLoadingCompScan(false);
    }
  };

  const handleToggleChecklist = async (itemId: string) => {
    if (!selectedChannelId) return;
    try {
      const res = await fetch("/api/youtube/growth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle_checklist",
          channelId: selectedChannelId,
          channelName: activeChanObj?.channelName || "",
          itemId,
        }),
      });
      const data = await res.json();
      if (res.ok && data.config) {
        setGrowthConfig(data.config);
      }
    } catch {
      // ignore
    }
  };

  const handleSaveChannelStrategy = async () => {
    if (!selectedChannelId || !growthConfig) return;
    setSavingStrategy(true);
    try {
      const res = await fetch("/api/youtube/growth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_channel_strategy",
          channelId: selectedChannelId,
          channelName: activeChanObj?.channelName || "",
          niche: growthConfig.niche,
          defaultPlaylistName: growthConfig.defaultPlaylistName,
          defaultPinnedComment: growthConfig.defaultPinnedComment,
          autoImportEndScreen: growthConfig.autoImportEndScreen,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      setGrowthConfig(data.config);
      onApplyStrategyToStage4?.({
        niche: data.config.niche,
        defaultPlaylistName: data.config.defaultPlaylistName || "",
        defaultPinnedComment: data.config.defaultPinnedComment || "",
        autoImportEndScreen: data.config.autoImportEndScreen !== false,
      });
      onToast("success", "💾 បានរក្សាទុកយុទ្ធសាស្ត្រឆានែល និងភ្ជាប់ចូលផ្ទាំងទី ៤ រួចរាល់!");
    } catch (err: unknown) {
      onToast("error", err instanceof Error ? err.message : "Save failed");
    } finally {
      setSavingStrategy(false);
    }
  };

  const doneCount = growthConfig?.checklistDoneIds?.length || 0;
  const totalChecklist = WEEKLY_STRATEGY_CHECKLIST.length;

  return (
    <div id="growth-studio-root" className="animate-fade-in" style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      {/* TOP HEADER + CHANNEL PICKER */}
      <div className="studio-surface" style={{ padding: "20px" }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            marginBottom: "16px",
          }}
        >
          <div>
            <h2 className="studio-section-title" style={{ marginBottom: "4px" }}>
              📊 មជ្ឈមណ្ឌលវិភាគឆានែល & យុទ្ធសាស្ត្របង្កើន View (Growth Intelligence Studio)
            </h2>
            <p className="studio-section-sub">
              សិក្សាសុខភាពឆានែលខ្លួនឯង + ស្កេនវីដេអូផ្ទុះរបស់គូប្រជែង (Outlier Spy) + តាមដានយុទ្ធសាស្ត្រប្រចាំឆានែលនីមួយៗ
            </p>
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <select
              className="select-field"
              style={{ minWidth: "230px", fontWeight: 700 }}
              value={selectedChannelId}
              onChange={(e) => setManualChannelId(e.target.value)}
            >
              {channels.length === 0 ? (
                <option value="">មិនទាន់មានឆានែល Login ទេ</option>
              ) : (
                channels.map((ch) => (
                  <option key={ch.channelId} value={ch.channelId}>
                    📺 {ch.channelName}
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              className="btn btn-sm studio-btn-amber"
              onClick={handleRunChannelAudit}
              disabled={loadingAudit || !selectedChannelId}
            >
              {loadingAudit ? "⏳ កំពុងស្កេនឆានែល..." : "🩺 ស្កេនវិភាគឆានែលឥឡូវ"}
            </button>

            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={handleReadPrivateStudioAnalytics}
              disabled={loadingAnalytics || !selectedChannelId}
              title="អាន Impressions, CTR %, Watch Time ផ្ទាល់ពី YouTube Studio Analytics"
            >
              {loadingAnalytics ? "⏳ កំពុងអាន Studio..." : "📈 ទាញ CTR % ពី Studio"}
            </button>
          </div>
        </div>

        {/* SUB-TABS */}
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            type="button"
            className={`pill-btn ${subTab === "audit" ? "active" : ""}`}
            onClick={() => setSubTab("audit")}
          >
            🩺 ១. វិភាគឆានែលខ្លួនឯង {auditReport ? `(${auditReport.healthScore}/100)` : ""}
          </button>
          <button
            type="button"
            className={`pill-btn ${subTab === "competitors" ? "active" : ""}`}
            onClick={() => setSubTab("competitors")}
          >
            🕵️ ២. ស្កេនគូប្រជែង & វីដេអូផ្ទុះ ({growthConfig?.competitors.length || 0})
          </button>
          <button
            type="button"
            className={`pill-btn ${subTab === "strategy" ? "active" : ""}`}
            onClick={() => setSubTab("strategy")}
          >
            ✅ ៣. យុទ្ធសាស្ត្រ & Auto-Boost ({doneCount}/{totalChecklist})
          </button>
        </div>
      </div>

      {/* PRIVATE STUDIO ANALYTICS STRIP (IF PULLED) */}
      {growthConfig?.privateAnalytics && (
        <div
          className="glass-panel"
          style={{
            padding: "14px 18px",
            border: "1px solid rgba(56, 189, 248, 0.35)",
            background: "rgba(14, 165, 233, 0.08)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", flexWrap: "wrap", gap: "8px" }}>
            <strong style={{ fontSize: "0.86rem", color: "#7dd3fc" }}>
              📈 ទិន្នន័យសម្ងាត់ YouTube Studio Analytics (២៨ ថ្ងៃចុងក្រោយ)
            </strong>
            <span style={{ fontSize: "0.74rem", color: "var(--muted)" }}>
              អាប់ដេត៖ {new Date(growthConfig.privateAnalytics.fetchedAt).toLocaleString()}
            </span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "10px" }}>
            <div className="glass-card" style={{ padding: "10px 12px" }}>
              <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>Views (28d)</div>
              <div style={{ fontSize: "1.08rem", fontWeight: 800, color: "#f8fafc" }}>
                {growthConfig.privateAnalytics.views28d || "—"}
              </div>
            </div>
            <div className="glass-card" style={{ padding: "10px 12px" }}>
              <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>Impressions (ការបង្ហាញ)</div>
              <div style={{ fontSize: "1.08rem", fontWeight: 800, color: "#38bdf8" }}>
                {growthConfig.privateAnalytics.impressions28d || "—"}
              </div>
            </div>
            <div className="glass-card" style={{ padding: "10px 12px" }}>
              <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>CTR % (អត្រាចុចមើល)</div>
              <div style={{ fontSize: "1.08rem", fontWeight: 800, color: "#34d399" }}>
                {growthConfig.privateAnalytics.ctrPercent28d || "—"}
              </div>
            </div>
            <div className="glass-card" style={{ padding: "10px 12px" }}>
              <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>Watch Time (ម៉ោង)</div>
              <div style={{ fontSize: "1.08rem", fontWeight: 800, color: "#fbbf24" }}>
                {growthConfig.privateAnalytics.watchTimeHours28d || "—"}
              </div>
            </div>
            <div className="glass-card" style={{ padding: "10px 12px" }}>
              <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>មធ្យមមើលជាប់ (AVD)</div>
              <div style={{ fontSize: "1.08rem", fontWeight: 800, color: "#c084fc" }}>
                {growthConfig.privateAnalytics.avgViewDuration28d || "—"}
              </div>
            </div>
          </div>
          {growthConfig.privateAnalytics.note && (
            <div style={{ marginTop: "8px", fontSize: "0.76rem", color: "#fde68a" }}>
              ℹ️ {growthConfig.privateAnalytics.note}
            </div>
          )}
        </div>
      )}

      {/* ==================== SUB-TAB 1: OWN CHANNEL AUDIT ==================== */}
      {subTab === "audit" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {!auditReport ? (
            <div className="glass-panel" style={{ padding: "32px", textAlign: "center" }}>
              <div style={{ fontSize: "1.1rem", fontWeight: 700, marginBottom: "8px" }}>
                {loadingAudit
                  ? "⏳ កំពុងស្កេនទាញទិន្នន័យឆានែលពិតពី YouTube ដោយស្វ័យប្រវត្តិ..."
                  : "🩺 ចុចប៊ូតុង «ស្កេនវិភាគឆានែលឥឡូវ» ដើម្បីត្រួតពិនិត្យសុខភាពឆានែលពិតៗ"}
              </div>
              <p style={{ color: "var(--muted)", fontSize: "0.86rem", marginBottom: "16px" }}>
                ប្រព័ន្ធនឹងទាញទិន្នន័យពិតពី YouTube (Subscribers, វីដេអូ ៣០ ចុងក្រោយ, Banner, About, Playlist, ម៉ោងផុស, និងវីដេអូ View ទាបត្រូវ Refresh) ហើយរក្សាទុកជាអចិន្ត្រៃយ៍ក្នុងម៉ាស៊ីន។
              </p>
              <button
                type="button"
                className="btn studio-btn-amber"
                onClick={handleRunChannelAudit}
                disabled={loadingAudit || !selectedChannelId}
              >
                {loadingAudit ? "⏳ កំពុងស្កេន..." : "🩺 ចាប់ផ្ដើមវិភាគឆានែល"}
              </button>
            </div>
          ) : (
            <>
              {/* SUMMARY KPI CARDS */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "12px" }}>
                <div className="glass-card" style={{ padding: "14px" }}>
                  <div style={{ fontSize: "0.76rem", color: "var(--muted)" }}>ពិន្ទុសុខភាពឆានែល</div>
                  <div
                    style={{
                      fontSize: "1.75rem",
                      fontWeight: 900,
                      color:
                        auditReport.healthScore >= 75
                          ? "#34d399"
                          : auditReport.healthScore >= 50
                            ? "#fbbf24"
                            : "#f87171",
                    }}
                  >
                    {auditReport.healthScore} / 100
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>
                    {auditReport.handle || auditReport.title}
                  </div>
                </div>
                <div className="glass-card" style={{ padding: "14px" }}>
                  <div style={{ fontSize: "0.76rem", color: "var(--muted)" }}>អ្នកតាមដាន (Subscribers)</div>
                  <div style={{ fontSize: "1.5rem", fontWeight: 800 }}>
                    {auditReport.subscriberCount.toLocaleString()}
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>
                    វីដេអូសរុប៖ {auditReport.videoCount}
                  </div>
                </div>
                <div className="glass-card" style={{ padding: "14px" }}>
                  <div style={{ fontSize: "0.76rem", color: "var(--muted)" }}>View មធ្យម (Median / Avg)</div>
                  <div style={{ fontSize: "1.45rem", fontWeight: 800, color: "#38bdf8" }}>
                    {auditReport.medianViews.toLocaleString()}
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>
                    មធ្យមភាគ៖ {auditReport.avgViews.toLocaleString()} views
                  </div>
                </div>
                <div className="glass-card" style={{ padding: "14px" }}>
                  <div style={{ fontSize: "0.76rem", color: "var(--muted)" }}>ភាពទៀងទាត់ (៣០ ថ្ងៃ)</div>
                  <div style={{ fontSize: "1.45rem", fontWeight: 800, color: "#fbbf24" }}>
                    {auditReport.uploadsLast30Days} វីដេអូ
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>
                    រយៈពេលមធ្យម៖ {formatDurationBadge(auditReport.avgDurationSeconds)}
                  </div>
                </div>
              </div>

              {/* CHANNEL HEALTH CHECKLIST FINDINGS */}
              <div className="glass-panel" style={{ padding: "18px" }}>
                <h3 style={{ fontSize: "1rem", fontWeight: 800, marginBottom: "12px" }}>
                  🔍 ចំណុចខ្លាំង និងចំណុចខ្វះខាតដែលត្រូវកែភ្លាមៗ
                </h3>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "10px" }}>
                  {auditReport.checks.map((chk) => (
                    <div
                      key={chk.id}
                      style={{
                        padding: "12px 14px",
                        borderRadius: "10px",
                        background:
                          chk.status === "pass"
                            ? "rgba(16, 185, 129, 0.1)"
                            : chk.status === "warn"
                              ? "rgba(245, 158, 11, 0.12)"
                              : "rgba(239, 68, 68, 0.12)",
                        border:
                          chk.status === "pass"
                            ? "1px solid rgba(16, 185, 129, 0.35)"
                            : chk.status === "warn"
                              ? "1px solid rgba(245, 158, 11, 0.4)"
                              : "1px solid rgba(239, 68, 68, 0.4)",
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: "0.86rem", marginBottom: "4px" }}>
                        {chk.status === "pass" ? "✅" : chk.status === "warn" ? "⚠️" : "❌"}{" "}
                        {chk.label}
                      </div>
                      <div style={{ fontSize: "0.78rem", color: "#cbd5e1", lineHeight: 1.5 }}>
                        {chk.detail}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 48H LOW-VIEW REFRESH ALERTS */}
              {auditReport.lowViewRefreshAlerts.length > 0 && (
                <div
                  className="glass-panel"
                  style={{
                    padding: "18px",
                    border: "1px solid rgba(245, 158, 11, 0.4)",
                  }}
                >
                  <h3 style={{ fontSize: "0.98rem", fontWeight: 800, color: "#fcd34d", marginBottom: "10px" }}>
                    🚨 វីដេអូថ្មីៗដែល View ទាបជាងមធ្យម — គួរប្ដូរ Thumbnail / Title ដាស់ Algorithm ម្ដងទៀត ({auditReport.lowViewRefreshAlerts.length})
                  </h3>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "10px" }}>
                    {auditReport.lowViewRefreshAlerts.map((v) => (
                      <div key={v.videoId} className="glass-card" style={{ padding: "10px", display: "flex", flexDirection: "column", gap: "6px" }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={v.thumbnailUrl}
                          alt={v.title}
                          style={{ width: "100%", aspectRatio: "16/9", objectFit: "cover", borderRadius: "6px" }}
                        />
                        <div style={{ fontSize: "0.8rem", fontWeight: 700, lineHeight: 1.35 }}>
                          {v.title}
                        </div>
                        <div style={{ fontSize: "0.74rem", color: "#fca5a5" }}>
                          👁 {v.views.toLocaleString()} views ({v.publishedText}) • ទាបជាងមធ្យម {auditReport.medianViews.toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* TOP PERFORMING VIDEOS OF THIS CHANNEL */}
              {auditReport.topVideos.length > 0 && (
                <div className="glass-panel" style={{ padding: "18px" }}>
                  <h3 style={{ fontSize: "0.98rem", fontWeight: 800, marginBottom: "10px" }}>
                    🏆 វីដេអូដែលមាន View ខ្ពស់បំផុតក្នុងឆានែលរបស់បង (គួរធ្វើប្រធានបទស្រដៀងនេះបន្ត!)
                  </h3>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: "12px" }}>
                    {auditReport.topVideos.map((v) => (
                      <a
                        key={v.videoId}
                        href={`https://www.youtube.com/watch?v=${v.videoId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="glass-card"
                        style={{ padding: "10px", display: "flex", flexDirection: "column", gap: "6px", textDecoration: "none", color: "inherit" }}
                      >
                        <div style={{ position: "relative" }}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={v.thumbnailUrl}
                            alt={v.title}
                            style={{ width: "100%", aspectRatio: "16/9", objectFit: "cover", borderRadius: "6px" }}
                          />
                          <span
                            style={{
                              position: "absolute",
                              top: "6px",
                              right: "6px",
                              background: v.outlierScore >= 2 ? "#f59e0b" : "rgba(15,23,42,0.85)",
                              color: v.outlierScore >= 2 ? "#000" : "#fff",
                              fontWeight: 800,
                              fontSize: "0.7rem",
                              padding: "2px 6px",
                              borderRadius: "6px",
                            }}
                          >
                            {v.outlierScore}x
                          </span>
                          {v.durationText && (
                            <span
                              style={{
                                position: "absolute",
                                bottom: "6px",
                                right: "6px",
                                background: "rgba(0,0,0,0.82)",
                                color: "#fff",
                                fontSize: "0.68rem",
                                padding: "1px 5px",
                                borderRadius: "4px",
                              }}
                            >
                              {v.durationText}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: "0.8rem", fontWeight: 700, lineHeight: 1.35 }}>
                          {v.title}
                        </div>
                        <div style={{ fontSize: "0.74rem", color: "#34d399" }}>
                          👁 {v.views.toLocaleString()} views • {v.publishedText}
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== SUB-TAB 2: COMPETITOR OUTLIER SPY ==================== */}
      {subTab === "competitors" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {/* AUTO-DISCOVER + ADD COMPETITOR CONTROLS */}
          <div className="glass-panel" style={{ padding: "18px", display: "flex", flexDirection: "column", gap: "14px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
              <div>
                <div style={{ fontSize: "0.8rem", fontWeight: 700, marginBottom: "6px" }}>
                  🔍 ស្វែងរកឆានែលគូប្រជែងស្វ័យប្រវត្តិតាមប្រធានបទ
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="ឧ. ព្រះភិក្ខុអគ្គធម្មោ ពិសី ឬ មួងណារ៉េត..."
                    value={discoverQuery}
                    onChange={(e) => setDiscoverQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleDiscoverCompetitors();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={handleDiscoverCompetitors}
                    disabled={loadingDiscover}
                  >
                    {loadingDiscover ? "⏳..." : "ស្វែងរក"}
                  </button>
                </div>
              </div>

              <div>
                <div style={{ fontSize: "0.8rem", fontWeight: 700, marginBottom: "6px" }}>
                  ➕ បន្ថែម Link ឬ @Handle គូប្រជែងដោយផ្ទាល់
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="https://www.youtube.com/@... ឬ UC..."
                    value={competitorInput}
                    onChange={(e) => setCompetitorInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && competitorInput.trim()) {
                        e.preventDefault();
                        void handleAddCompetitor();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-success"
                    onClick={() => handleAddCompetitor()}
                    disabled={loadingCompScan || !competitorInput.trim()}
                  >
                    បន្ថែម
                  </button>
                </div>
              </div>
            </div>

            {/* DISCOVERED SUGGESTIONS */}
            {discoveredCompetitors.length > 0 && (
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "8px",
                    marginBottom: "8px",
                  }}
                >
                  <div style={{ fontSize: "0.78rem", color: "#7dd3fc", fontWeight: 700 }}>
                    ✨ ឆានែលគូប្រជែងដែលរកឃើញលើ YouTube ({discoveredCompetitors.length}) — ចុច «+ តាមដាន» ឬចុចស្កេនភ្លាម៖
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm studio-btn-amber"
                    onClick={handleQuickSpyTopCompetitors}
                    disabled={loadingCompScan || !selectedChannelId}
                  >
                    {loadingCompScan
                      ? "⏳ កំពុងស្កេនគូប្រជែង..."
                      : "⚡ តាមដាន Top 3 & ស្កេនវីដេអូផ្ទុះភ្លាម (1-Click)"}
                  </button>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                  {discoveredCompetitors.map((dc) => {
                    const alreadyAdded = growthConfig?.competitors.some(
                      (c) => c.channelId === dc.channelId
                    );
                    return (
                      <div
                        key={dc.channelId}
                        className="glass-card"
                        style={{
                          padding: "8px 12px",
                          display: "flex",
                          alignItems: "center",
                          gap: "10px",
                          fontSize: "0.78rem",
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700 }}>{dc.title}</div>
                          <div style={{ fontSize: "0.7rem", color: "var(--muted)" }}>
                            {dc.subscriberText || dc.handle || dc.channelId}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`btn btn-sm ${alreadyAdded ? "btn-secondary" : "btn-success"}`}
                          disabled={alreadyAdded || loadingCompScan}
                          onClick={() => handleAddCompetitor(dc.channelId)}
                          style={{ padding: "3px 8px", fontSize: "0.72rem" }}
                        >
                          {alreadyAdded ? "✓ បានបន្ថែម" : "+ តាមដាន"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TRACKED COMPETITORS LIST */}
            <div style={{ borderTop: "1px solid rgba(148,163,184,0.16)", paddingTop: "12px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", flexWrap: "wrap", gap: "8px" }}>
                <strong style={{ fontSize: "0.86rem" }}>
                  🎯 ឆានែលគូប្រជែងកំពុងតាមដាន ({growthConfig?.competitors.length || 0})
                </strong>
                <button
                  type="button"
                  className="btn btn-sm studio-btn-amber"
                  onClick={
                    growthConfig?.competitors.length
                      ? handleScanCompetitors
                      : handleQuickSpyTopCompetitors
                  }
                  disabled={loadingCompScan || !selectedChannelId}
                >
                  {loadingCompScan
                    ? "⏳ កំពុងស្កេនគូប្រជែង & គណនា Outlier..."
                    : growthConfig?.competitors.length
                      ? "🔥 ស្កេនរកវីដេអូផ្ទុះ (Outlier Spy)"
                      : "⚡ រកគូប្រជែង & ស្កេនវីដេអូផ្ទុះភ្លាម (1-Click)"}
                </button>
              </div>
              {!growthConfig?.competitors.length ? (
                <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                  {loadingDiscover
                    ? "⏳ កំពុងស្វែងរកឆានែលគូប្រជែងស្វ័យប្រវត្តិលើ YouTube..."
                    : "មិនទាន់មានឆានែលគូប្រជែងទេ — ចុចប៊ូតុងពណ៌លឿង «⚡ រកគូប្រជែង & ស្កេនវីដេអូផ្ទុះភ្លាម (1-Click)» ឬចុច «+ តាមដាន» ខាងលើ!"}
                </div>
              ) : (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                  {growthConfig.competitors.map((c) => (
                    <div
                      key={c.channelId}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        padding: "6px 10px",
                        borderRadius: "999px",
                        background: "rgba(30, 41, 59, 0.85)",
                        border: "1px solid rgba(148,163,184,0.28)",
                        fontSize: "0.78rem",
                      }}
                    >
                      <span style={{ fontWeight: 700 }}>{c.title}</span>
                      {c.subscriberText && (
                        <span style={{ color: "var(--muted)", fontSize: "0.72rem" }}>
                          ({c.subscriberText})
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveCompetitor(c.channelId)}
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "#f87171",
                          cursor: "pointer",
                          fontWeight: 800,
                        }}
                        title="ដកចេញ"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* COMPETITOR SCAN RESULTS & OUTLIERS */}
          {competitorSummary && (
            <>
              {/* GAP ANALYSIS & WINNING INSIGHTS */}
              <div className="glass-panel" style={{ padding: "18px" }}>
                <h3 style={{ fontSize: "1rem", fontWeight: 800, marginBottom: "12px", color: "#fbbf24" }}>
                  💡 សង្ខេបរូបមន្តឈ្នះរបស់គូប្រជែង & ការប្រៀបធៀបជាមួយឆានែលយើង
                </h3>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "10px", marginBottom: "14px" }}>
                  <div className="glass-card" style={{ padding: "12px" }}>
                    <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>View មធ្យមគូប្រជែង</div>
                    <div style={{ fontSize: "1.3rem", fontWeight: 800, color: "#38bdf8" }}>
                      {competitorSummary.avgCompetitorMedianViews.toLocaleString()}
                    </div>
                  </div>
                  <div className="glass-card" style={{ padding: "12px" }}>
                    <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>ល្បឿនផុសគូប្រជែង (៣០ ថ្ងៃ)</div>
                    <div style={{ fontSize: "1.3rem", fontWeight: 800, color: "#34d399" }}>
                      {competitorSummary.avgCompetitorUploadsPerMonth} វីដេអូ/ខែ
                    </div>
                  </div>
                  <div className="glass-card" style={{ padding: "12px" }}>
                    <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>រយៈពេលវីដេអូមាស (Sweet-Spot)</div>
                    <div style={{ fontSize: "0.95rem", fontWeight: 800, color: "#fbbf24", marginTop: "4px" }}>
                      {competitorSummary.sweetSpotDurationLabel}
                    </div>
                  </div>
                </div>

                {competitorSummary.gapRecommendations.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "14px" }}>
                    {competitorSummary.gapRecommendations.map((rec, i) => (
                      <div
                        key={i}
                        style={{
                          padding: "10px 12px",
                          borderRadius: "8px",
                          background: "rgba(245, 158, 11, 0.1)",
                          border: "1px solid rgba(245, 158, 11, 0.3)",
                          fontSize: "0.82rem",
                          lineHeight: 1.5,
                        }}
                      >
                        {rec}
                      </div>
                    ))}
                  </div>
                )}

                {competitorSummary.winningKeywords.length > 0 && (
                  <div>
                    <div style={{ fontSize: "0.78rem", fontWeight: 700, marginBottom: "6px", color: "#cbd5e1" }}>
                      🔑 ពាក្យគន្លឹះដែលលេចឡើងញឹកញាប់ក្នុងវីដេអូផ្ទុះ View របស់គូប្រជែង៖
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                      {competitorSummary.winningKeywords.map((kw) => (
                        <span
                          key={kw.word}
                          style={{
                            padding: "4px 10px",
                            borderRadius: "999px",
                            background: "rgba(16, 185, 129, 0.15)",
                            border: "1px solid rgba(16, 185, 129, 0.35)",
                            color: "#6ee7b7",
                            fontSize: "0.76rem",
                            fontWeight: 700,
                          }}
                        >
                          {kw.word} ({kw.avgOutlier}x)
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* TOP OUTLIER VIDEOS GALLERY */}
              <div className="glass-panel" style={{ padding: "18px" }}>
                <h3 style={{ fontSize: "1rem", fontWeight: 800, marginBottom: "12px" }}>
                  🔥 តារាងវីដេអូផ្ទុះខ្លាំងបំផុតរបស់គូប្រជែង (Outlier Leaderboard — សិក្សា Thumbnail & ចំណងជើង)
                </h3>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "12px" }}>
                  {competitorSummary.topOutliers.map((v) => (
                    <div
                      key={`${v.channelId}_${v.videoId}`}
                      className="glass-card"
                      style={{ padding: "10px", display: "flex", flexDirection: "column", gap: "7px" }}
                    >
                      <a
                        href={`https://www.youtube.com/watch?v=${v.videoId}`}
                        target="_blank"
                        rel="noreferrer"
                        style={{ position: "relative", display: "block" }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={v.thumbnailUrl}
                          alt={v.title}
                          style={{ width: "100%", aspectRatio: "16/9", objectFit: "cover", borderRadius: "6px" }}
                        />
                        <span
                          style={{
                            position: "absolute",
                            top: "6px",
                            left: "6px",
                            background: v.outlierScore >= 3 ? "#ef4444" : "#f59e0b",
                            color: "#fff",
                            fontWeight: 900,
                            fontSize: "0.74rem",
                            padding: "2px 7px",
                            borderRadius: "6px",
                          }}
                        >
                          🔥 {v.outlierScore}x Outlier
                        </span>
                        {v.durationText && (
                          <span
                            style={{
                              position: "absolute",
                              bottom: "6px",
                              right: "6px",
                              background: "rgba(0,0,0,0.85)",
                              color: "#fff",
                              fontSize: "0.68rem",
                              padding: "1px 5px",
                              borderRadius: "4px",
                            }}
                          >
                            {v.durationText}
                          </span>
                        )}
                      </a>
                      <div style={{ fontSize: "0.81rem", fontWeight: 700, lineHeight: 1.38 }}>
                        {v.title}
                      </div>
                      <div style={{ fontSize: "0.73rem", color: "#34d399" }}>
                        👁 {v.views.toLocaleString()} views • {v.publishedText}
                      </div>
                      <div style={{ fontSize: "0.71rem", color: "var(--muted)" }}>
                        📺 {v.channelTitle}
                      </div>
                      {onUseTopicInspiration && (
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          style={{ fontSize: "0.73rem", marginTop: "auto" }}
                          onClick={() => onUseTopicInspiration(v.title)}
                        >
                          ✨ យករចនាចំណងជើងថ្មីតាមគំរូនេះ
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== SUB-TAB 3: STRATEGY CHECKLIST & AUTO-BOOST ==================== */}
      {subTab === "strategy" && growthConfig && (
        <div style={{ display: "grid", gridTemplateColumns: "1.15fr 1fr", gap: "16px" }}>
          {/* INTERACTIVE WEEKLY STRATEGY CHECKLIST */}
          <div className="glass-panel" style={{ padding: "18px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
              <h3 style={{ fontSize: "1rem", fontWeight: 800 }}>
                ✅ បញ្ជីយុទ្ធសាស្ត្រត្រូវបំពេញសម្រាប់ឆានែលនេះ
              </h3>
              <span style={{ fontSize: "0.82rem", fontWeight: 800, color: "#34d399" }}>
                {doneCount} / {totalChecklist} រួចរាល់
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {WEEKLY_STRATEGY_CHECKLIST.map((item) => {
                const checked = growthConfig.checklistDoneIds.includes(item.id);
                return (
                  <label
                    key={item.id}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: "10px",
                      padding: "11px 12px",
                      borderRadius: "10px",
                      cursor: "pointer",
                      background: checked
                        ? "rgba(16, 185, 129, 0.12)"
                        : "rgba(15, 23, 42, 0.55)",
                      border: checked
                        ? "1px solid rgba(16, 185, 129, 0.4)"
                        : "1px solid rgba(148, 163, 184, 0.2)",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleChecklist(item.id)}
                      style={{ marginTop: "3px" }}
                    />
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <span
                          style={{
                            fontWeight: 700,
                            fontSize: "0.84rem",
                            textDecoration: checked ? "line-through" : "none",
                            opacity: checked ? 0.72 : 1,
                          }}
                        >
                          {item.title}
                        </span>
                        <span
                          style={{
                            fontSize: "0.68rem",
                            padding: "2px 7px",
                            borderRadius: "999px",
                            background: "rgba(99, 102, 241, 0.2)",
                            color: "#a5b4fc",
                            fontWeight: 700,
                          }}
                        >
                          {item.tag}
                        </span>
                      </div>
                      <div style={{ fontSize: "0.76rem", color: "var(--muted)", marginTop: "3px", lineHeight: 1.45 }}>
                        {item.desc}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* PER-CHANNEL AUTO-BOOST SETTINGS (SYNCED TO STAGE 4!) */}
          <div className="glass-panel" style={{ padding: "18px", display: "flex", flexDirection: "column", gap: "12px" }}>
            <h3 style={{ fontSize: "1rem", fontWeight: 800 }}>
              🚀 ការកំណត់ Auto-Boost ពេលបង្ហោះនៅផ្ទាំងទី ៤
            </h3>
            <p style={{ fontSize: "0.78rem", color: "var(--muted)", marginTop: "-6px" }}>
              កំណត់ម្ដងគត់សម្រាប់ឆានែលនេះ ➔ រាល់ពេលបងចុច Export & Post នៅផ្ទាំងទី ៤ Chrome នឹងដាក់ Playlist, End Screen និង Pinned Comment ឱ្យស្វ័យប្រវត្តិ!
            </p>

            <div>
              <div style={{ fontSize: "0.78rem", fontWeight: 700, marginBottom: "5px" }}>
                ប្រភេទ Content (Niche)
              </div>
              <select
                className="select-field"
                value={growthConfig.niche}
                onChange={(e) =>
                  setGrowthConfig({
                    ...growthConfig,
                    niche: e.target.value as ChannelNicheId,
                  })
                }
              >
                <option value="dhamma">🙏 ធម្មទេសនា (ម៉ោងមាស 06:00, 19:00)</option>
                <option value="news">📰 ព័ត៌មាន / វិភាគ (ម៉ោងមាស 07:30, 12:00, 19:30)</option>
                <option value="shorts">⚡ YouTube Shorts (ម៉ោងមាស 08:00, 13:00, 19:00)</option>
                <option value="general">🎬 ទូទៅ (11:30, 18:30)</option>
              </select>
            </div>

            <div>
              <div style={{ fontSize: "0.78rem", fontWeight: 700, marginBottom: "5px" }}>
                ឈ្មោះ Playlist ស្វ័យប្រវត្តិពេលបង្ហោះ (ទុកទទេបើមិនដាក់)
              </div>
              <input
                type="text"
                className="input-field"
                placeholder="ឧ. ធម្មទេសនាអប់រំចិត្ត..."
                value={growthConfig.defaultPlaylistName}
                onChange={(e) =>
                  setGrowthConfig({
                    ...growthConfig,
                    defaultPlaylistName: e.target.value,
                  })
                }
              />
            </div>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "10px 12px",
                borderRadius: "8px",
                background: "rgba(15, 23, 42, 0.6)",
                border: "1px solid rgba(148,163,184,0.22)",
                fontSize: "0.8rem",
                cursor: "pointer",
              }}
            >
              <span>🔁 បើក Auto Import End Screen ពីវីដេអូមុន (បង្កើន Session Time)</span>
              <input
                type="checkbox"
                checked={growthConfig.autoImportEndScreen}
                onChange={(e) =>
                  setGrowthConfig({
                    ...growthConfig,
                    autoImportEndScreen: e.target.checked,
                  })
                }
              />
            </label>

            <div>
              <div style={{ fontSize: "0.78rem", fontWeight: 700, marginBottom: "5px" }}>
                💬 សារ Pinned Comment ស្វ័យប្រវត្តិ (បង្ហោះពេលវីដេអូ Public)
              </div>
              <textarea
                rows={4}
                className="textarea-field"
                placeholder="សរសេរសំណួរទាក់ទាញឱ្យអ្នកមើលចូល Comment..."
                value={growthConfig.defaultPinnedComment}
                onChange={(e) =>
                  setGrowthConfig({
                    ...growthConfig,
                    defaultPinnedComment: e.target.value,
                  })
                }
              />
            </div>

            <button
              type="button"
              className="btn btn-success"
              onClick={handleSaveChannelStrategy}
              disabled={savingStrategy}
            >
              {savingStrategy
                ? "⏳ កំពុងរក្សាទុក..."
                : "💾 រក្សាទុកយុទ្ធសាស្ត្រ & ភ្ជាប់ចូលផ្ទាំងទី ៤"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
