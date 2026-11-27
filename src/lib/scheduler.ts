export type PrivacyStatus = "private" | "unlisted" | "public";

export type VideoItem = {
  id: string;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  thumbnailUrl: string;
  publishedAt: string;
  publishAt?: string;
  privacyStatus: PrivacyStatus;
  madeForKids: boolean;
  uploadStatus?: string;
  durationSeconds: number;
  durationFormatted: string;
  isShort: boolean;
  viewCount: number;
  likeCount: number;
  commentCount: number;
};

export type VideoDraftChanges = {
  publishAt?: string | null; // ISO string, or null to unschedule
  privacyStatus?: PrivacyStatus;
  madeForKids?: boolean;
  title?: string;
  description?: string;
  tags?: string[];
};

export type AutoScheduleMode = "interval" | "daily_slots";

export type QueueSortOrder =
  | "current"
  | "upload_asc"
  | "upload_desc"
  | "title_asc"
  | "title_desc";

export type AutoScheduleConfig = {
  mode: AutoScheduleMode;
  startDateLocal: string; // YYYY-MM-DDTHH:mm
  intervalValue: number;
  intervalUnit: "hours" | "days";
  dailySlots: string[]; // ["09:00", "18:00"]
  activeDaysOfWeek: number[]; // 0 (Sun) .. 6 (Sat)
  sortOrder: QueueSortOrder;
};

export type BulkMetadataConfig = {
  titleMode: "none" | "prefix" | "suffix" | "replace";
  titleText: string;
  titleReplaceWith: string;
  startNumber: number;
  descriptionMode: "none" | "append" | "prepend" | "replace";
  descriptionText: string;
  tagsToAdd: string;
  tagsToRemove: string;
  privacyAction: "none" | "private_draft" | "unlisted" | "public";
  madeForKidsAction: "none" | "yes" | "no";
};

export type ScheduleConflict = {
  videoId: string;
  type: "past_date" | "duplicate_slot";
  message: string;
};

export function isoToLocalDatetime(isoString?: string | null): string {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return "";
  const tzOffset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - tzOffset).toISOString().slice(0, 16);
}

export function localDatetimeToIso(localStr: string): string | null {
  if (!localStr) return null;
  const date = new Date(localStr);
  if (isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function getDefaultStartLocalDatetime(hoursFromNow = 2): string {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  now.setHours(now.getHours() + hoursFromNow);
  return isoToLocalDatetime(now.toISOString());
}

export function getEffectiveVideo(
  video: VideoItem,
  changes?: VideoDraftChanges
): VideoItem & { isModified: boolean } {
  if (!changes) {
    return { ...video, isModified: false };
  }

  const nextPublishAt =
    changes.publishAt === null
      ? undefined
      : changes.publishAt !== undefined
      ? changes.publishAt
      : video.publishAt;

  const nextPrivacyStatus: PrivacyStatus =
    changes.publishAt
      ? "private"
      : changes.privacyStatus !== undefined
      ? changes.privacyStatus
      : video.privacyStatus;

  const nextTitle = changes.title !== undefined ? changes.title : video.title;
  const nextDescription =
    changes.description !== undefined ? changes.description : video.description;
  const nextTags = changes.tags !== undefined ? changes.tags : video.tags;
  const nextMadeForKids =
    changes.madeForKids !== undefined ? changes.madeForKids : video.madeForKids;

  const isModified =
    (nextPublishAt || "") !== (video.publishAt || "") ||
    nextPrivacyStatus !== video.privacyStatus ||
    nextTitle !== video.title ||
    nextDescription !== video.description ||
    nextMadeForKids !== video.madeForKids ||
    nextTags.join(",") !== video.tags.join(",");

  return {
    ...video,
    publishAt: nextPublishAt,
    privacyStatus: nextPrivacyStatus,
    title: nextTitle,
    description: nextDescription,
    tags: nextTags,
    madeForKids: nextMadeForKids,
    isModified,
  };
}

export function sortVideosForSchedule(
  videos: VideoItem[],
  sortOrder: QueueSortOrder
): VideoItem[] {
  const copy = [...videos];
  switch (sortOrder) {
    case "upload_asc":
      return copy.sort(
        (a, b) =>
          new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime()
      );
    case "upload_desc":
      return copy.sort(
        (a, b) =>
          new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
      );
    case "title_asc":
      return copy.sort((a, b) => a.title.localeCompare(b.title));
    case "title_desc":
      return copy.sort((a, b) => b.title.localeCompare(a.title));
    case "current":
    default:
      return copy;
  }
}

export function generateScheduleDates(
  count: number,
  config: AutoScheduleConfig
): string[] {
  if (count <= 0) return [];
  const start = new Date(config.startDateLocal);
  const baseDate = isNaN(start.getTime()) ? new Date(Date.now() + 3600_000) : start;

  if (config.mode === "interval") {
    const stepMs =
      Math.max(1, config.intervalValue || 1) *
      (config.intervalUnit === "days" ? 24 * 3600_000 : 3600_000);

    const allowedDays =
      config.activeDaysOfWeek.length > 0
        ? new Set(config.activeDaysOfWeek)
        : new Set([0, 1, 2, 3, 4, 5, 6]);

    const results: string[] = [];
    let cursor = new Date(baseDate.getTime());
    let safety = 0;

    while (results.length < count && safety < 5000) {
      safety++;
      if (allowedDays.has(cursor.getDay())) {
        results.push(cursor.toISOString());
      }
      cursor = new Date(cursor.getTime() + stepMs);
    }
    return results;
  }

  // Daily time slots mode
  const validSlots = config.dailySlots
    .map((s) => s.trim())
    .filter((s) => /^\d{1,2}:\d{2}$/.test(s))
    .map((s) => {
      const [h, m] = s.split(":").map(Number);
      return {
        hours: Math.min(23, Math.max(0, h)),
        minutes: Math.min(59, Math.max(0, m)),
      };
    })
    .sort((a, b) => a.hours * 60 + a.minutes - (b.hours * 60 + b.minutes));

  const slotsToUse =
    validSlots.length > 0
      ? validSlots
      : [{ hours: baseDate.getHours(), minutes: baseDate.getMinutes() }];

  const allowedDays =
    config.activeDaysOfWeek.length > 0
      ? new Set(config.activeDaysOfWeek)
      : new Set([0, 1, 2, 3, 4, 5, 6]);

  const results: string[] = [];
  const dayCursor = new Date(baseDate.getTime());
  dayCursor.setHours(0, 0, 0, 0);

  let daysSearched = 0;
  while (results.length < count && daysSearched < 1500) {
    daysSearched++;
    if (allowedDays.has(dayCursor.getDay())) {
      for (const slot of slotsToUse) {
        const candidate = new Date(dayCursor.getTime());
        candidate.setHours(slot.hours, slot.minutes, 0, 0);
        if (candidate.getTime() >= baseDate.getTime()) {
          results.push(candidate.toISOString());
          if (results.length >= count) break;
        }
      }
    }
    dayCursor.setDate(dayCursor.getDate() + 1);
  }

  return results;
}

export function detectScheduleConflicts(
  videos: VideoItem[],
  changes: Record<string, VideoDraftChanges>
): Record<string, ScheduleConflict> {
  const conflicts: Record<string, ScheduleConflict> = {};
  const now = Date.now();
  const timeBuckets = new Map<string, string[]>();

  for (const video of videos) {
    const effective = getEffectiveVideo(video, changes[video.id]);
    if (!effective.publishAt) continue;

    const ts = new Date(effective.publishAt).getTime();
    if (isNaN(ts)) continue;

    // Only flag past dates if the user modified it or it's still private+publishAt
    if (ts <= now && effective.privacyStatus === "private") {
      conflicts[video.id] = {
        videoId: video.id,
        type: "past_date",
        message: "Scheduled time is in the past",
      };
    }

    // Bucket by minute (YYYY-MM-DDTHH:mm)
    const minuteKey = new Date(ts).toISOString().slice(0, 16);
    const list = timeBuckets.get(minuteKey) || [];
    list.push(video.id);
    timeBuckets.set(minuteKey, list);
  }

  for (const [, ids] of timeBuckets.entries()) {
    if (ids.length > 1) {
      for (const id of ids) {
        if (!conflicts[id]) {
          conflicts[id] = {
            videoId: id,
            type: "duplicate_slot",
            message: `Shares identical publish time with ${ids.length - 1} other video(s)`,
          };
        }
      }
    }
  }

  return conflicts;
}

export function applyBulkMetadataToSelection(
  videos: VideoItem[],
  selectedIds: string[],
  currentChanges: Record<string, VideoDraftChanges>,
  config: BulkMetadataConfig
): Record<string, VideoDraftChanges> {
  const updated = { ...currentChanges };
  const selectedSet = new Set(selectedIds);
  const selectedVideos = videos.filter((v) => selectedSet.has(v.id));

  const addTagsList = config.tagsToAdd
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const removeTagsSet = new Set(
    config.tagsToRemove
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
  );

  selectedVideos.forEach((video, index) => {
    const existingChange = updated[video.id] || {};
    const effective = getEffectiveVideo(video, existingChange);
    const nextChange: VideoDraftChanges = { ...existingChange };
    const seqNum = (config.startNumber || 1) + index;

    const expandTokens = (str: string) =>
      str
        .replace(/\{n\}/gi, String(seqNum))
        .replace(/\{0n\}/gi, String(seqNum).padStart(2, "0"));

    // Title
    if (config.titleMode !== "none" && config.titleText) {
      const tokenText = expandTokens(config.titleText);
      if (config.titleMode === "prefix") {
        nextChange.title = `${tokenText}${effective.title}`.slice(0, 100);
      } else if (config.titleMode === "suffix") {
        nextChange.title = `${effective.title}${tokenText}`.slice(0, 100);
      } else if (config.titleMode === "replace") {
        const replacement = expandTokens(config.titleReplaceWith || "");
        nextChange.title = effective.title
          .split(config.titleText)
          .join(replacement)
          .slice(0, 100);
      }
    }

    // Description
    if (config.descriptionMode !== "none" && config.descriptionText) {
      const descToken = expandTokens(config.descriptionText);
      if (config.descriptionMode === "append") {
        nextChange.description = effective.description
          ? `${effective.description}\n\n${descToken}`
          : descToken;
      } else if (config.descriptionMode === "prepend") {
        nextChange.description = effective.description
          ? `${descToken}\n\n${effective.description}`
          : descToken;
      } else if (config.descriptionMode === "replace") {
        nextChange.description = descToken;
      }
    }

    // Tags
    if (addTagsList.length > 0 || removeTagsSet.size > 0) {
      const tagMap = new Map<string, string>();
      for (const t of effective.tags) {
        if (!removeTagsSet.has(t.toLowerCase())) {
          tagMap.set(t.toLowerCase(), t);
        }
      }
      for (const t of addTagsList) {
        if (!removeTagsSet.has(t.toLowerCase())) {
          tagMap.set(t.toLowerCase(), t);
        }
      }
      nextChange.tags = Array.from(tagMap.values());
    }

    // Privacy Action
    if (config.privacyAction !== "none") {
      nextChange.publishAt = null;
      if (config.privacyAction === "private_draft") {
        nextChange.privacyStatus = "private";
      } else if (config.privacyAction === "unlisted") {
        nextChange.privacyStatus = "unlisted";
      } else if (config.privacyAction === "public") {
        nextChange.privacyStatus = "public";
      }
    }

    // Made For Kids
    if (config.madeForKidsAction !== "none") {
      nextChange.madeForKids = config.madeForKidsAction === "yes";
    }

    updated[video.id] = nextChange;
  });

  return updated;
}

export function exportVideosToCsv(
  videos: VideoItem[],
  changes: Record<string, VideoDraftChanges>
): string {
  const escapeCsv = (val: string | number | boolean) => {
    const str = String(val ?? "");
    if (str.includes(",") || str.includes('"') || str.includes("\n")) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    "id",
    "title",
    "privacyStatus",
    "publishAt_ISO",
    "publishAt_Local",
    "duration",
    "format",
    "madeForKids",
    "tags",
    "isModified",
  ];

  const rows = videos.map((video) => {
    const eff = getEffectiveVideo(video, changes[video.id]);
    return [
      eff.id,
      eff.title,
      eff.publishAt ? "scheduled" : eff.privacyStatus,
      eff.publishAt || "",
      eff.publishAt ? isoToLocalDatetime(eff.publishAt).replace("T", " ") : "",
      eff.durationFormatted,
      eff.isShort ? "Short" : "Standard",
      eff.madeForKids ? "Yes" : "No",
      eff.tags.join("; "),
      eff.isModified ? "Yes" : "No",
    ]
      .map(escapeCsv)
      .join(",");
  });

  return [headers.join(","), ...rows].join("\n");
}

export function parseCsvScheduleImport(
  csvText: string
): Record<string, VideoDraftChanges> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return {};

  const parseRow = (line: string): string[] => {
    const cols: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        cols.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    cols.push(current.trim());
    return cols;
  };

  const firstRow = parseRow(lines[0]).map((h) => h.toLowerCase());
  const hasHeader =
    firstRow.includes("id") ||
    firstRow.includes("videoid") ||
    firstRow.includes("publishat") ||
    firstRow.includes("publishat_iso");

  const idIdx = hasHeader
    ? Math.max(0, firstRow.findIndex((h) => h === "id" || h === "videoid"))
    : 0;
  const titleIdx = hasHeader ? firstRow.findIndex((h) => h === "title") : -1;
  const isoIdx = hasHeader
    ? firstRow.findIndex(
        (h) =>
          h === "publishat_iso" ||
          h === "publishat" ||
          h === "schedule" ||
          h === "publishat_local"
      )
    : 1;

  const startLine = hasHeader ? 1 : 0;
  const imported: Record<string, VideoDraftChanges> = {};

  for (let i = startLine; i < lines.length; i++) {
    const cols = parseRow(lines[i]);
    const id = cols[idIdx];
    if (!id) continue;

    const change: VideoDraftChanges = {};
    if (isoIdx >= 0 && cols[isoIdx]) {
      const parsedDate = new Date(cols[isoIdx]);
      if (!isNaN(parsedDate.getTime())) {
        change.publishAt = parsedDate.toISOString();
        change.privacyStatus = "private";
      }
    }
    if (titleIdx >= 0 && cols[titleIdx]) {
      change.title = cols[titleIdx].slice(0, 100);
    }

    if (Object.keys(change).length > 0) {
      imported[id] = change;
    }
  }

  return imported;
}

