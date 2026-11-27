import { VideoItem } from "./scheduler";

function createSvgThumbnail(
  title: string,
  subtitle: string,
  gradientFrom: string,
  gradientTo: string,
  badge: string
): string {
  const safeTitle = title
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const safeSub = subtitle
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const safeBadge = badge
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${gradientFrom}" />
        <stop offset="100%" stop-color="${gradientTo}" />
      </linearGradient>
    </defs>
    <rect width="640" height="360" fill="url(#g)" />
    <circle cx="540" cy="70" r="130" fill="rgba(255,255,255,0.07)" />
    <circle cx="90" cy="300" r="160" fill="rgba(0,0,0,0.18)" />
    <rect x="32" y="28" width="145" height="34" rx="17" fill="rgba(0,0,0,0.5)" />
    <text x="104" y="50" fill="#ffffff" font-family="system-ui, sans-serif" font-size="14" font-weight="700" text-anchor="middle">${safeBadge}</text>
    <text x="36" y="195" fill="#ffffff" font-family="system-ui, sans-serif" font-size="29" font-weight="800">${safeTitle}</text>
    <text x="36" y="238" fill="rgba(255,255,255,0.84)" font-family="system-ui, sans-serif" font-size="19" font-weight="600">${safeSub}</text>
  </svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const DEMO_CHANNELS = [
  {
    id: "UC_BHIKKHU_PISEY_FAN_01",
    title: "ព្រះភិក្ខុអគ្គធម្មោ ពិសី fan",
    customUrl: "@ព្រះភិក្ខុអគ្គធម្មោពិសីfan",
    thumbnailUrl: createSvgThumbnail("ភិក្ខុ", "ពិសី", "#b45309", "#f59e0b", "DHARMA"),
    uploadsPlaylistId: "UU_BHIKKHU_PISEY_FAN_01",
    subscriberCount: 125400,
    videoCount: 412,
    viewCount: 14800000,
  },
  {
    id: "UC_DEMO_CREATOR_STUDIO_01",
    title: "Angkor Tech & Creator Studio",
    customUrl: "@angkortechstudio",
    thumbnailUrl: createSvgThumbnail("AT", "Studio", "#4f46e5", "#ec4899", "TECH"),
    uploadsPlaylistId: "UU_DEMO_CREATOR_STUDIO_01",
    subscriberCount: 48200,
    videoCount: 164,
    viewCount: 3920500,
  },
  {
    id: "UC_DEMO_SHORTS_DAILY_03",
    title: "Khmer Viral Shorts Daily",
    customUrl: "@khmerviralshorts",
    thumbnailUrl: createSvgThumbnail("KS", "Shorts", "#059669", "#10b981", "SHORTS"),
    uploadsPlaylistId: "UU_DEMO_SHORTS_DAILY_03",
    subscriberCount: 89300,
    videoCount: 290,
    viewCount: 9500000,
  },
];

export const DEMO_CHANNEL = DEMO_CHANNELS[0];

const now = Date.now();
const hour = 3600_000;
const day = 24 * hour;

export const INITIAL_DEMO_VIDEOS: VideoItem[] = [
  {
    id: "yt_draft_01",
    title: "Next.js 16 App Router Full Course - Part 1: Architecture & Routing",
    description:
      "Learn how to build production web apps with Next.js 16, React 19, and TypeScript.\n\nChapters:\n00:00 Intro\n02:15 Project Setup\n08:40 Route Handlers",
    tags: ["nextjs", "react", "typescript", "webdev"],
    categoryId: "28",
    thumbnailUrl: createSvgThumbnail(
      "Next.js 16 Full Course",
      "Part 1: Architecture & App Router",
      "#312e81",
      "#4f46e5",
      "DRAFT • EP 01"
    ),
    publishedAt: new Date(now - 6 * day).toISOString(),
    privacyStatus: "private",
    madeForKids: false,
    durationSeconds: 1465,
    durationFormatted: "24:25",
    isShort: false,
    viewCount: 0,
    likeCount: 0,
    commentCount: 0,
  },
  {
    id: "yt_draft_02",
    title: "Next.js 16 App Router Full Course - Part 2: Authentication & OAuth2",
    description:
      "Complete guide to Google OAuth 2.0, token refresh rotation, and protected API routes in Next.js.",
    tags: ["nextjs", "oauth2", "nextauth", "security"],
    categoryId: "28",
    thumbnailUrl: createSvgThumbnail(
      "Next.js 16 Full Course",
      "Part 2: Google OAuth & Security",
      "#1e3a8a",
      "#0284c7",
      "DRAFT • EP 02"
    ),
    publishedAt: new Date(now - 5 * day).toISOString(),
    privacyStatus: "private",
    madeForKids: false,
    durationSeconds: 1890,
    durationFormatted: "31:30",
    isShort: false,
    viewCount: 0,
    likeCount: 0,
    commentCount: 0,
  },
  {
    id: "yt_draft_03",
    title: "5 VS Code Shortcuts Every Developer Needs in 60 Seconds #shorts",
    description:
      "Boost your coding speed immediately with these 5 keyboard shortcuts! #shorts #coding #vscode",
    tags: ["shorts", "vscode", "codingtips", "developer"],
    categoryId: "28",
    thumbnailUrl: createSvgThumbnail(
      "5 VS Code Shortcuts",
      "60-Second Productivity Tip",
      "#701a75",
      "#db2777",
      "SHORTS • 0:48"
    ),
    publishedAt: new Date(now - 4 * day).toISOString(),
    privacyStatus: "private",
    madeForKids: false,
    durationSeconds: 48,
    durationFormatted: "0:48",
    isShort: true,
    viewCount: 0,
    likeCount: 0,
    commentCount: 0,
  },
  {
    id: "yt_draft_04",
    title: "Automate YouTube Publishing with YouTube Data API v3 & Node.js",
    description:
      "How to use googleapis in TypeScript to batch-schedule videos, update metadata, and manage playlists.",
    tags: ["youtubeapi", "nodejs", "automation", "typescript"],
    categoryId: "28",
    thumbnailUrl: createSvgThumbnail(
      "YouTube Data API v3",
      "Bulk Automation with Node.js",
      "#7f1d1d",
      "#ef4444",
      "DRAFT • TUTORIAL"
    ),
    publishedAt: new Date(now - 3 * day).toISOString(),
    privacyStatus: "private",
    madeForKids: false,
    durationSeconds: 1275,
    durationFormatted: "21:15",
    isShort: false,
    viewCount: 0,
    likeCount: 0,
    commentCount: 0,
  },
  {
    id: "yt_draft_05",
    title: "Why Your TypeScript Types Are Slowing Down Your IDE #shorts",
    description:
      "Quick fix for slow TypeScript language server performance in large monorepos. #shorts #typescript",
    tags: ["shorts", "typescript", "performance"],
    categoryId: "28",
    thumbnailUrl: createSvgThumbnail(
      "Fast TypeScript Types",
      "Fix Slow IDE Checking",
      "#064e3b",
      "#10b981",
      "SHORTS • 0:55"
    ),
    publishedAt: new Date(now - 2 * day).toISOString(),
    privacyStatus: "private",
    madeForKids: false,
    durationSeconds: 55,
    durationFormatted: "0:55",
    isShort: true,
    viewCount: 0,
    likeCount: 0,
    commentCount: 0,
  },
  {
    id: "yt_sched_07",
    title: "PostgreSQL Indexing Secrets for 100x Faster Queries",
    description:
      "Deep dive into B-Tree, GIN, and partial indexes in PostgreSQL with real EXPLAIN ANALYZE benchmarks.",
    tags: ["postgresql", "database", "backend", "sql"],
    categoryId: "28",
    thumbnailUrl: createSvgThumbnail(
      "PostgreSQL Indexing",
      "100x Query Speed Benchmarks",
      "#0f172a",
      "#334155",
      "SCHEDULED"
    ),
    publishedAt: new Date(now - 24 * hour).toISOString(),
    publishAt: new Date(now + 2 * day).toISOString(),
    privacyStatus: "private",
    madeForKids: false,
    durationSeconds: 1640,
    durationFormatted: "27:20",
    isShort: false,
    viewCount: 0,
    likeCount: 0,
    commentCount: 0,
  },
];
