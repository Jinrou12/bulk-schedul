---
name: youtube-studio-assistant
description: >-
  Specialized YouTube Content Strategy, SEO Optimization, Scriptwriting, and
  Bulk Scheduling skill for the YouTube Bulk Scheduler & Draft Studio project.
  Use when the user asks to optimize YouTube video titles, write descriptions
  or chapter timestamps, generate high-ranking tags, plan publishing schedules,
  generate CSV schedule files for bulk import, audit YouTube channels, or
  extend YouTube Data API v3 features.
---

# YouTube Studio & Bulk Scheduling Skill

This skill equips the AI with specialized workflows for **YouTube content strategy, video SEO (Khmer & English), bulk metadata templating, and automated release scheduling** tailored to the `bulk-schedul` (YouTube Bulk Scheduler & Draft Studio) project.

---

## 1. YouTube Metadata & SEO Optimization Workflow

When helping the user craft or optimize video metadata (single video or bulk batch):

### A. High-CTR Title Rules (Max 100 Characters)
- **Optimal length**: 50–70 characters (prevents truncation on mobile and desktop feeds; hard API limit is `100` characters).
- **Bulk Episode Tokens**: In `bulk-schedul`, use `{n}` (`1, 2, 3...`) or `{0n}` (`01, 02, 03...`) for automatic sequential numbering across selected videos.
  - Example Prefix: `[ភាគទី {0n}] ` or `Ep. {0n}: `
- **Title Frameworks**:
  1. **Tutorial / Education**: `[Primary Keyword]: [Clear Outcome] (ភាគ {0n})`
  2. **Curiosity / Problem-Solution**: `ហេតុអ្វីបានជា [Problem] និងវិធីដោះស្រាយក្នុង [Timeframe]`
  3. **YouTube Shorts ($\le 60\text{s}$)**: Keep under 55 characters and include `#shorts` at the end.

### B. Structured Description Template (Max 5,000 Characters)
Always structure descriptions in 4 blocks:
1. **Above-the-Fold Hook (First 2 lines / 150 chars)**: Front-load primary search keywords in natural sentences (this appears in YouTube search snippets).
2. **Chapter Timestamps** (must start at `00:00` and have at least 3 chapters $\ge 10\text{s}$ each):
   ```text
   00:00 សេចក្ដីផ្តើម (Intro)
   01:30 គោលគំនិតសំខាន់ៗ (Core Concepts)
   05:45 ការអនុវត្តជាក់ស្ដែង (Step-by-Step Demo)
   10:20 សង្ខេប (Summary)
   ```
3. **Resources & Call-To-Action (CTA)**: Links, playlist references, social channels.
4. **3–5 Relevant Hashtags** at the very bottom (e.g., `#YouTubeCambodia #TechKhmer #Tutorial`).

### C. Tags Strategy
- Provide **8 to 15 comma-separated tags** mixing:
  1. Exact-match topic keywords (Khmer & English).
  2. Broad category keywords.
  3. Series / channel brand tag.
- Format as a single comma-separated line ready to paste directly into the **Bulk Metadata & Tags** tab in `bulk-schedul`.

---

## 2. Smart Bulk Scheduling & CSV Generation Workflow

The `bulk-schedul` app supports importing schedules directly via CSV in Tab 3 (**CSV Export & Import**).

### CSV Schema for `bulk-schedul`
When the user asks you to prepare a custom publishing schedule for a list of videos, generate a valid CSV block with the header:

```csv
id,publishAt_ISO,title
yt_draft_01,2026-12-01T11:00:00.000Z,Ep. 01 - Introduction to Next.js 16
yt_draft_02,2026-12-02T11:00:00.000Z,Ep. 02 - Google OAuth & NextAuth Setup
```

### Recommended Publishing Cadences (Cambodia / UTC+7 ICT)
- **Long-form Videos**:
  - Peak weekday slots (UTC+7): `11:30`, `18:00`, `20:00` (`04:30Z`, `11:00Z`, `13:00Z` in UTC ISO format).
  - Peak weekend slots (UTC+7): `09:00`, `15:00`, `19:30`.
- **YouTube Shorts ($\le 60\text{s}$)**:
  - 1 to 3 Shorts per day spaced at least 4–6 hours apart (e.g., `08:00`, `13:00`, `19:00` local time).
- **Conflict Prevention**:
  - Never schedule two videos at the exact same timestamp.
  - Ensure all `publishAt_ISO` dates are strictly in the future (`> Date.now()`).

---

## 3. YouTube Data API v3 Technical Reference (For Codebase Maintenance)

When extending or debugging the `bulk-schedul` API routes (`src/app/api/youtube/*`):

1. **Scheduling Requirements (`youtube.videos.update`)**:
   - To schedule a video, `status.privacyStatus` **MUST** be set to `'private'` and `status.publishAt` **MUST** be a future ISO 8601 timestamp (`YYYY-MM-DDTHH:mm:ss.sssZ`).
   - To unschedule a video or publish immediately, omit `publishAt` and set `status.privacyStatus` to `'private'`, `'unlisted'`, or `'public'`.
2. **Updating Metadata (`part: ['snippet', 'status']`)**:
   - `youtube.videos.update` with `snippet` **requires** both `snippet.title` ($\le 100$ chars) and `snippet.categoryId` (default `'22'` for People & Blogs, `'27'` for Education, `'28'` for Science & Technology). If `categoryId` is omitted, the YouTube API rejects the request with `400 Bad Request`.
3. **Quota Cost Awareness (Default limit: 10,000 units/day)**:
   - `channels.list`: **1 unit**
   - `playlistItems.list`: **1 unit** per page (50 items)
   - `videos.list`: **1 unit** per batch of up to 50 video IDs
   - `videos.update`: **50 units** per video updated (process sequentially in bulk loops to avoid rate-limit spikes and handle partial failures gracefully).

