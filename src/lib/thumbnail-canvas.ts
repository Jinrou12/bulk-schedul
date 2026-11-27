export type ThumbnailThemeId =
  | "bhikkhu_pisey"
  | "khmer_gold"
  | "tech_neon"
  | "breaking_red"
  | "emerald_dharma"
  | "royal_purple"
  | "cinema_dark";

export type ThumbnailDesignConfig = {
  themeId: ThumbnailThemeId;
  headline: string; // Line 1 (e.g. "កូនស្ដី")
  subheadline: string; // Line 2 indented (e.g. "ឱ្យម្ដាយ")
  episodeBadge: string;
  textColor: string; // Line 1 fill (#38f814)
  line2Color?: string; // Line 2 fill (#0038ff)
  accentColor: string;
  showKhmerBorder: boolean;
  backgroundDataUrl?: string | null; // Right-side monk frame or full background
  storyLeftDataUrl?: string | null; // Left-side story image for Split-Screen Dharma Blend
  dimOverlay: number;
};

export const THUMBNAIL_THEMES: Record<
  ThumbnailThemeId,
  {
    label: string;
    gradStart: string;
    gradMiddle: string;
    gradEnd: string;
    textColor: string;
    line2Color: string;
    accentColor: string;
    badgeBg: string;
  }
> = {
  bhikkhu_pisey: {
    label: "🙏 ស្ទីលព្រះភិក្ខុពិសី (Split-Screen 16:9 Dharma Blend)",
    gradStart: "#d6cfc2",
    gradMiddle: "#c8bfb0",
    gradEnd: "#9b8e7e",
    textColor: "#38f814",
    line2Color: "#0038ff",
    accentColor: "#ffffff",
    badgeBg: "#b45309",
  },
  khmer_gold: {
    label: "មាសខ្មែរ (Khmer Royal Gold)",
    gradStart: "#271300",
    gradMiddle: "#5c2d05",
    gradEnd: "#1a0900",
    textColor: "#fde047",
    line2Color: "#ffffff",
    accentColor: "#f59e0b",
    badgeBg: "#b45309",
  },
  tech_neon: {
    label: "បច្ចេកវិទ្យា (Tech Cyber Neon)",
    gradStart: "#0f172a",
    gradMiddle: "#1e1b4b",
    gradEnd: "#311042",
    textColor: "#38bdf8",
    line2Color: "#ffffff",
    accentColor: "#818cf8",
    badgeBg: "#4f46e5",
  },
  breaking_red: {
    label: "ព័ត៌មានក្ដៅ (Breaking Red)",
    gradStart: "#450a0a",
    gradMiddle: "#7f1d1d",
    gradEnd: "#180404",
    textColor: "#ffffff",
    line2Color: "#facc15",
    accentColor: "#facc15",
    badgeBg: "#dc2626",
  },
  emerald_dharma: {
    label: "មរកតធម្មជាតិ (Emerald Studio)",
    gradStart: "#022c22",
    gradMiddle: "#064e3b",
    gradEnd: "#091e1a",
    textColor: "#6ee7b7",
    line2Color: "#ffffff",
    accentColor: "#fbbf24",
    badgeBg: "#059669",
  },
  royal_purple: {
    label: "ស្វាយប្រណីត (Royal Purple)",
    gradStart: "#2e1065",
    gradMiddle: "#4c1d95",
    gradEnd: "#0f0720",
    textColor: "#f472b6",
    line2Color: "#fde047",
    accentColor: "#fde047",
    badgeBg: "#7c3aed",
  },
  cinema_dark: {
    label: "ភាពយន្តងងឹត (Cinema Dark)",
    gradStart: "#090a0f",
    gradMiddle: "#181b26",
    gradEnd: "#090a0f",
    textColor: "#f8fafc",
    line2Color: "#38bdf8",
    accentColor: "#38bdf8",
    badgeBg: "#334155",
  },
};

/**
 * Extracts a short, punchy 2-line Dharma hook from a long raw TikTok/video title
 * so it never overflows across the thumbnail.
 */
export function isMachineGeneratedVideoTitle(rawTitle: string): boolean {
  const cleaned = (rawTitle || "").trim();
  if (!cleaned) return true;
  if (
    /^(clip|tiktok|video|user[\s_-]?video|dharma[\s_-]?16x9|final|output|sample|example|vid|img)[\s_-]*[\d\s_.-]*$/i.test(
      cleaned
    )
  ) {
    return true;
  }
  // If there are no Khmer characters and it contains a long numeric timestamp/ID
  if (!/[\u1780-\u17FF]/.test(cleaned) && /\d{6,}/.test(cleaned)) {
    return true;
  }
  return false;
}

export function extractShortDharmaHookLines(rawTitle: string): {
  line1: string;
  line2: string;
} {
  if (isMachineGeneratedVideoTitle(rawTitle)) {
    return { line1: "", line2: "" };
  }

  const cleaned = rawTitle
    .replace(/#[^\s#]+/g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/[|!?.។៖\u200b]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) {
    return { line1: "", line2: "" };
  }

  // Known Dharma hook mappings or smart midpoint split capped to ~10 Khmer characters per line
  if (cleaned.includes("ចាស់ៗខ្លះរឹងណាស់")) {
    return { line1: "ចាស់ៗរឹងណាស់", line2: "ប្រដៅមិនស្ដាប់" };
  }

  const words = cleaned.split(" ").filter(Boolean);
  if (words.length >= 2) {
    const l1 = words[0].slice(0, 12);
    const l2 = words.slice(1).join(" ").slice(0, 12);
    return { line1: l1, line2: l2 };
  }

  // Single long Khmer string without spaces: split near middle at ~8-10 chars
  const capped = cleaned.slice(0, 20);
  const mid = Math.ceil(capped.length / 2);
  return {
    line1: capped.slice(0, mid),
    line2: capped.slice(mid) || "ព្រះធម៌ទេសនា",
  };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new window.Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = src;
  });
}

function drawProceduralCountrysideStory(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
) {
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.45);
  sky.addColorStop(0, "#e2e8f0");
  sky.addColorStop(1, "#cbd5e1");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h * 0.45);

  ctx.fillStyle = "#94a3b8";
  ctx.beginPath();
  ctx.moveTo(0, h * 0.42);
  ctx.quadraticCurveTo(w * 0.25, h * 0.3, w * 0.55, h * 0.4);
  ctx.quadraticCurveTo(w * 0.8, h * 0.32, w, h * 0.42);
  ctx.lineTo(w, h * 0.48);
  ctx.lineTo(0, h * 0.48);
  ctx.closePath();
  ctx.fill();

  const field = ctx.createLinearGradient(0, h * 0.42, 0, h * 0.62);
  field.addColorStop(0, "#84cc16");
  field.addColorStop(1, "#4d7c0f");
  ctx.fillStyle = field;
  ctx.fillRect(0, h * 0.42, w, h * 0.2);

  const earth = ctx.createLinearGradient(0, h * 0.58, 0, h);
  earth.addColorStop(0, "#b48256");
  earth.addColorStop(1, "#7c4d2b");
  ctx.fillStyle = earth;
  ctx.fillRect(0, h * 0.58, w, h * 0.42);

  ctx.fillStyle = "#574132";
  ctx.beginPath();
  ctx.moveTo(w * 0.58, 0);
  ctx.lineTo(w * 0.78, 0);
  ctx.lineTo(w * 0.85, h * 0.64);
  ctx.lineTo(w * 0.52, h * 0.62);
  ctx.closePath();
  ctx.fill();
}

/**
 * Draws the monk image onto the right half (x=520..1280, w=760, h=720) with
 * STRICT 1:1 aspect ratio preservation (zero face stretching!) and automatic
 * top-caption cropping for 9:16 vertical TikTok frames.
 */
function drawProportionalMonkOnRight(
  ctx: CanvasRenderingContext2D,
  monkImg: HTMLImageElement,
  cropTopRatio = 0.31
) {
  const destX = 520;
  const destY = 0;
  const destW = 760;
  const destH = 720;
  const destAspect = destW / destH; // 1.0555

  const isVertical = monkImg.height > monkImg.width;
  if (isVertical) {
    // Start below the top 31% white TikTok caption box
    const sy = monkImg.height * cropTopRatio;
    const availH = monkImg.height * (0.97 - cropTopRatio);
    const sw = monkImg.width;
    // Match destination aspect ratio (1.0555) so there is ZERO horizontal or vertical distortion!
    const sh = Math.min(availH, sw / destAspect);
    ctx.drawImage(monkImg, 0, sy, sw, sh, destX, destY, destW, destH);
  } else {
    // Standard object-fit: cover into 760x720
    const scale = Math.max(destW / monkImg.width, destH / monkImg.height);
    const sw = destW / scale;
    const sh = destH / scale;
    const sx = (monkImg.width - sw) / 2;
    const sy = (monkImg.height - sh) / 2;
    ctx.drawImage(monkImg, sx, sy, sw, sh, destX, destY, destW, destH);
  }
}

/**
 * Computes an auto-fitted font size so the Khmer text line never exceeds maxAllowedWidth
 * and never overlaps the monk on the right half.
 */
function setAutoFittedKhmerFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxAllowedWidth: number,
  baseFontSize = 100
): { fontSize: number; measuredWidth: number } {
  let fontSize = baseFontSize;
  const fontStack =
    '"Moul", "Kantumruy Pro", "Noto Sans Khmer", system-ui, sans-serif';
  ctx.font = `900 ${fontSize}px ${fontStack}`;
  let measured = ctx.measureText(text).width;

  if (measured > maxAllowedWidth && measured > 0) {
    fontSize = Math.max(42, Math.floor(baseFontSize * (maxAllowedWidth / measured)));
    ctx.font = `900 ${fontSize}px ${fontStack}`;
    measured = ctx.measureText(text).width;
  }

  return { fontSize, measuredWidth: measured };
}

/**
 * Renders the 1280x720 transparent-right RGBA PNG overlay used BOTH for:
 * 1. Burning onto the left side of the 16:9 YouTube video via FFmpeg (while the monk video plays on the right!)
 * 2. Compositing the 1280x720 YouTube Thumbnail
 */
export async function renderDharmaSplitOverlayPngDataUrl(
  config: ThumbnailDesignConfig,
  episodeNumber?: number
): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font readiness error
    }
  }

  const seqStr = episodeNumber !== undefined ? String(episodeNumber) : "1";
  const seqPad = seqStr.padStart(2, "0");
  const expandTokens = (str: string) =>
    str.replace(/\{n\}/gi, seqStr).replace(/\{0n\}/gi, seqPad);

  const headline = expandTokens(config.headline ?? "");
  const subheadline = expandTokens(config.subheadline ?? "");
  const badgeText = expandTokens(config.episodeBadge ?? "");

  // 1. Draw Left Story Image onto an offscreen canvas (770x720) and feather its right edge (x = 480..765)
  const leftCanvas = document.createElement("canvas");
  leftCanvas.width = 770;
  leftCanvas.height = 720;
  const leftCtx = leftCanvas.getContext("2d");

  if (leftCtx) {
    let drewStory = false;
    const storySrc = config.storyLeftDataUrl || "/dharma_story_default.jpg";
    try {
      const storyImg = await loadImageElement(storySrc);
      const scale = Math.max(770 / storyImg.width, 720 / storyImg.height);
      const dw = storyImg.width * scale;
      const dh = storyImg.height * scale;
      leftCtx.drawImage(storyImg, (770 - dw) / 2, (720 - dh) / 2, dw, dh);
      drewStory = true;
    } catch {
      drewStory = false;
    }

    if (!drewStory) {
      drawProceduralCountrysideStory(leftCtx, 770, 720);
    }

    // Smooth horizontal alpha feather mask so left story covers the left background and blends into the monk
    leftCtx.globalCompositeOperation = "destination-in";
    const maskGrad = leftCtx.createLinearGradient(470, 0, 765, 0);
    maskGrad.addColorStop(0, "rgba(0,0,0,1)");
    maskGrad.addColorStop(0.5, "rgba(0,0,0,0.68)");
    maskGrad.addColorStop(1, "rgba(0,0,0,0)");
    leftCtx.fillStyle = maskGrad;
    leftCtx.fillRect(0, 0, 770, 720);

    ctx.drawImage(leftCanvas, 0, 0);
  }

  // 2. Staggered 2-Line Khmer Typography (Strictly bounded within left side x < 555px!)
  // Line 1: Bright Lime Green (#38f814) + thick Black stroke (#000000)
  if (headline.trim()) {
    ctx.save();
    const line1X = 52;
    const line1Y = 395;
    const maxLine1Width = 475; // Never crosses x = 527px!
    const { fontSize: f1Size } = setAutoFittedKhmerFont(
      ctx,
      headline,
      maxLine1Width,
      100
    );
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";

    ctx.shadowColor = "rgba(0,0,0,0.65)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 5;
    ctx.lineWidth = Math.max(14, Math.round(f1Size * 0.24));
    ctx.strokeStyle = "#000000";
    ctx.strokeText(headline, line1X, line1Y);

    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = config.textColor || "#38f814";
    ctx.fillText(headline, line1X, line1Y);
    ctx.restore();
  }

  // Line 2 (Indented right, strictly bounded within x < 565px): Royal Blue (#0038ff) + thick White stroke (#ffffff)
  if (subheadline.trim()) {
    ctx.save();
    const maxLine2Width = 450;
    const { fontSize: f2Size, measuredWidth: w2 } = setAutoFittedKhmerFont(
      ctx,
      subheadline,
      maxLine2Width,
      100
    );
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";

    // Indent to the right (default 195), but pull left if wide so it never crosses x = 560px
    const line2X = Math.max(68, Math.min(195, 555 - w2));
    const line2Y = 555;
    ctx.shadowColor = "rgba(0,0,0,0.75)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 5;
    ctx.lineWidth = Math.max(14, Math.round(f2Size * 0.24));
    ctx.strokeStyle = "#ffffff";
    ctx.strokeText(subheadline, line2X, line2Y);

    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = config.line2Color || "#0038ff";
    ctx.fillText(subheadline, line2X, line2Y);
    ctx.restore();
  }

  // Optional Episode Badge in Top-Left
  if (badgeText) {
    ctx.save();
    ctx.font =
      '800 28px "Kantumruy Pro", "Noto Sans Khmer", system-ui, sans-serif';
    const tw = ctx.measureText(badgeText).width;
    ctx.fillStyle = "rgba(0,0,0,0.72)";
    ctx.beginPath();
    ctx.roundRect(42, 32, tw + 40, 50, 12);
    ctx.fill();
    ctx.fillStyle = "#fde047";
    ctx.textBaseline = "middle";
    ctx.fillText(badgeText, 62, 57);
    ctx.restore();
  }

  return canvas.toDataURL("image/png");
}

function drawGoldenKhmerBorder(ctx: CanvasRenderingContext2D) {
  ctx.save();
  const goldGrad = ctx.createLinearGradient(0, 0, 1280, 720);
  goldGrad.addColorStop(0, "#fef08a");
  goldGrad.addColorStop(0.35, "#f59e0b");
  goldGrad.addColorStop(0.65, "#fde047");
  goldGrad.addColorStop(1, "#b45309");

  ctx.shadowColor = "rgba(0,0,0,0.65)";
  ctx.shadowBlur = 10;
  ctx.strokeStyle = goldGrad;
  ctx.lineWidth = 10;
  ctx.strokeRect(18, 18, 1244, 684);

  ctx.shadowBlur = 0;
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "rgba(254, 240, 138, 0.85)";
  ctx.strokeRect(30, 30, 1220, 660);

  // Corner diamond ornaments
  const corners: Array<[number, number]> = [
    [24, 24],
    [1256, 24],
    [24, 696],
    [1256, 696],
  ];
  ctx.fillStyle = "#fde047";
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 11);
    ctx.lineTo(cx + 11, cy);
    ctx.lineTo(cx, cy + 11);
    ctx.lineTo(cx - 11, cy);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    const metrics = ctx.measureText(testLine);
    if (metrics.width > maxWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine) {
    lines.push(currentLine);
  }
  return lines.slice(0, 3);
}

export async function renderThumbnailToDataUrl(
  config: ThumbnailDesignConfig,
  episodeNumber?: number
): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore
    }
  }

  const theme =
    THUMBNAIL_THEMES[config.themeId] || THUMBNAIL_THEMES.bhikkhu_pisey;
  const seqStr = episodeNumber !== undefined ? String(episodeNumber) : "1";
  const seqPad = seqStr.padStart(2, "0");

  const expandTokens = (str: string) =>
    str.replace(/\{n\}/gi, seqStr).replace(/\{0n\}/gi, seqPad);

  const headline = expandTokens(config.headline ?? "");
  const subheadline = expandTokens(config.subheadline ?? "");
  const badgeText = expandTokens(config.episodeBadge ?? "");

  if (config.themeId === "bhikkhu_pisey") {
    // 1. Clean studio backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 1280, 0);
    bgGrad.addColorStop(0, "#b89f82");
    bgGrad.addColorStop(0.55, "#d8d2c9");
    bgGrad.addColorStop(1, "#c4bdb2");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, 1280, 720);

    // 2. Right Side: Monk Frame with STRICT 1:1 proportional aspect ratio (zero stretching!)
    if (config.backgroundDataUrl) {
      try {
        const monkImg = await loadImageElement(config.backgroundDataUrl);
        drawProportionalMonkOnRight(ctx, monkImg, 0.31);
      } catch {
        // ignore
      }
    }

    // 3. Composite the Left-Side Story & Khmer Title Overlay PNG on top
    const overlayPngUrl = await renderDharmaSplitOverlayPngDataUrl(
      config,
      episodeNumber
    );
    if (overlayPngUrl) {
      try {
        const ovImg = await loadImageElement(overlayPngUrl);
        ctx.drawImage(ovImg, 0, 0, 1280, 720);
      } catch {
        // ignore
      }
    }

    // 4. Optional Golden Khmer Double-Border
    if (config.showKhmerBorder) {
      drawGoldenKhmerBorder(ctx);
    }

    return canvas.toDataURL("image/jpeg", 0.88);
  }

  // Standard Full-Bleed Themes
  let drewBgImage = false;
  if (config.backgroundDataUrl) {
    try {
      const img = await loadImageElement(config.backgroundDataUrl);
      const scale = Math.max(1280 / img.width, 720 / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      const x = (1280 - w) / 2;
      const y = (720 - h) / 2;
      ctx.drawImage(img, x, y, w, h);
      drewBgImage = true;
    } catch {
      drewBgImage = false;
    }
  }

  if (!drewBgImage) {
    const grad = ctx.createLinearGradient(0, 0, 1280, 720);
    grad.addColorStop(0, theme.gradStart);
    grad.addColorStop(0.52, theme.gradMiddle);
    grad.addColorStop(1, theme.gradEnd);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1280, 720);
  }

  const dim = drewBgImage
    ? Math.max(0.35, config.dimOverlay)
    : config.dimOverlay * 0.4;
  ctx.fillStyle = `rgba(0, 0, 0, ${dim})`;
  ctx.fillRect(0, 0, 1280, 720);

  if (config.showKhmerBorder) {
    drawGoldenKhmerBorder(ctx);
  }

  if (badgeText) {
    ctx.save();
    ctx.font =
      '800 34px "Kantumruy Pro", "Noto Sans Khmer", system-ui, sans-serif';
    const textWidth = ctx.measureText(badgeText).width;
    const pillW = textWidth + 64;
    const pillH = 68;
    ctx.fillStyle = theme.badgeBg;
    ctx.beginPath();
    ctx.roundRect(64, 60, pillW, pillH, 16);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(badgeText, 96, 96);
    ctx.restore();
  }

  ctx.save();
  ctx.font =
    '900 74px "Kantumruy Pro", "Noto Sans Khmer", system-ui, sans-serif';
  ctx.textBaseline = "middle";
  const lines = wrapCanvasText(ctx, headline, 1140);
  const lineHeight = 96;
  const startY = 440 - ((lines.length - 1) * lineHeight) / 2;

  lines.forEach((line, idx) => {
    const y = startY + idx * lineHeight;
    ctx.lineWidth = 18;
    ctx.strokeStyle = "#05070b";
    ctx.lineJoin = "round";
    ctx.strokeText(line, 68, y);
    ctx.fillStyle = config.textColor || theme.textColor;
    ctx.fillText(line, 68, y);
  });
  ctx.restore();

  if (subheadline.trim()) {
    ctx.save();
    ctx.font =
      '700 42px "Kantumruy Pro", "Noto Sans Khmer", system-ui, sans-serif';
    const subY = 625;
    const subW = Math.min(1140, ctx.measureText(subheadline).width + 56);
    ctx.fillStyle = "rgba(0, 0, 0, 0.76)";
    ctx.beginPath();
    ctx.roundRect(64, subY - 38, subW, 72, 12);
    ctx.fill();
    ctx.fillStyle = config.line2Color || "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(subheadline, 94, subY);
    ctx.restore();
  }

  return canvas.toDataURL("image/jpeg", 0.88);
}

export async function captureVideoFrameToDataUrl(
  videoUrl: string,
  seekRatio = 0.25
): Promise<string> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.preload = "auto";
    video.src = videoUrl;

    const cleanup = () => {
      video.removeAttribute("src");
      video.load();
    };

    video.onloadedmetadata = () => {
      const targetTime =
        video.duration && isFinite(video.duration)
          ? Math.max(0.5, video.duration * seekRatio)
          : 1;
      video.currentTime = targetTime;
    };

    video.onseeked = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 1280;
        canvas.height = video.videoHeight || 720;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          cleanup();
          reject(new Error("Canvas context unavailable"));
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
        cleanup();
        resolve(dataUrl);
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    video.onerror = () => {
      cleanup();
      reject(new Error("Failed to load video stream for frame capture"));
    };
  });
}

// =============================================================================
// 100% PIXEL-EXACT WYSIWYG VIDEO TEXT OVERLAY (TRANSPARENT RGBA PNG)
// Used identically for BOTH Stage 3 Live Video Preview AND FFmpeg 1:1 Burn-In!
// =============================================================================

export type VideoTextFontId = "moul" | "kantumruy" | "koulen" | "dangrek";
export type VideoTextAlign = "left" | "center" | "right";

export type VideoTextOverlayLine = {
  id: string;
  text: string;
  color: string;
  strokeColor: string;
  strokeWidth: number; // px in 1280x720 normalized space (0..40)
  fontSize: number; // px in 1280x720 normalized space (28..160)
  offsetX: number; // per-line horizontal indent in 1280x720 px (-400..400)
};

export type VideoTextOverlayConfig = {
  enabled: boolean;
  fontId: VideoTextFontId;
  posX: number; // 0..100 (% of canvas width)
  posY: number; // 0..100 (% of canvas height)
  align: VideoTextAlign;
  lineSpacing: number; // multiplier 0.8..2.2
  shadowEnabled: boolean;
  shadowColor: string;
  shadowBlur: number; // px in 1280x720 space
  shadowOffsetX: number;
  shadowOffsetY: number;
  episodeBadge: string;
  showKhmerBorder: boolean;
  darkScrimEnabled?: boolean;
  lines: VideoTextOverlayLine[];
};

export const VIDEO_TEXT_FONTS: Record<
  VideoTextFontId,
  { label: string; cssVar: string; fallback: string; weight: string }
> = {
  moul: {
    label: "Moul (មូល — ស្ទីលទេសនា)",
    cssVar: "--font-moul",
    fallback: '"Moul", "Kantumruy Pro", "Noto Sans Khmer", serif',
    weight: "400",
  },
  kantumruy: {
    label: "Kantumruy Pro (កន្ទ្រុយ — ដិតច្បាស់)",
    cssVar: "--font-kantumruy",
    fallback: '"Kantumruy Pro", "Noto Sans Khmer", sans-serif',
    weight: "700",
  },
  koulen: {
    label: "Koulen (គូលែន — អក្សរធំទាក់ទាញ)",
    cssVar: "--font-koulen",
    fallback: '"Koulen", "Kantumruy Pro", "Noto Sans Khmer", sans-serif',
    weight: "400",
  },
  dangrek: {
    label: "Dangrek (ដងរែក — ទន់ភ្លន់)",
    cssVar: "--font-dangrek",
    fallback: '"Dangrek", "Kantumruy Pro", "Noto Sans Khmer", sans-serif',
    weight: "400",
  },
};

function resolveLoadedCanvasFontFamily(fontId: VideoTextFontId): {
  family: string;
  weight: string;
} {
  const meta = VIDEO_TEXT_FONTS[fontId] || VIDEO_TEXT_FONTS.moul;
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    try {
      const resolvedVar = getComputedStyle(document.documentElement)
        .getPropertyValue(meta.cssVar)
        .trim();
      if (resolvedVar) {
        return { family: `${resolvedVar}, ${meta.fallback}`, weight: meta.weight };
      }
    } catch {
      // fallback below
    }
  }
  return { family: meta.fallback, weight: meta.weight };
}

export function createDefaultVideoTextOverlayConfig(
  rawTitle?: string
): VideoTextOverlayConfig {
  const isCodeName = !rawTitle || isMachineGeneratedVideoTitle(rawTitle);
  const hook = isCodeName
    ? { line1: "", line2: "" }
    : extractShortDharmaHookLines(rawTitle);
  return {
    enabled: !isCodeName && Boolean(hook.line1 || hook.line2),
    fontId: "moul",
    posX: 5,
    posY: 66,
    align: "left",
    lineSpacing: 1.45,
    shadowEnabled: true,
    shadowColor: "#000000",
    shadowBlur: 14,
    shadowOffsetX: 0,
    shadowOffsetY: 6,
    episodeBadge: "",
    showKhmerBorder: false,
    darkScrimEnabled: false,
    lines: [
      {
        id: "line_1",
        text: hook.line1,
        color: "#38f814",
        strokeColor: "#000000",
        strokeWidth: 18,
        fontSize: 82,
        offsetX: 0,
      },
      {
        id: "line_2",
        text: hook.line2,
        color: "#0038ff",
        strokeColor: "#ffffff",
        strokeWidth: 18,
        fontSize: 82,
        offsetX: 90,
      },
    ],
  };
}

/**
 * Renders a 100% transparent RGBA PNG containing ONLY the Khmer text lines,
 * strokes, shadows, optional episode badge, and optional golden Khmer border.
 * Normalized to 1280x720 coordinate space so preview (1280x720) and FFmpeg
 * HD burn-in (1920x1080) match 100.00% pixel-for-pixel!
 */
export async function renderVideoTextOverlayPngDataUrl(
  config: VideoTextOverlayConfig,
  width = 1280,
  height = 720,
  episodeNumber?: number
): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.clearRect(0, 0, width, height);

  if (!config.enabled) {
    return canvas.toDataURL("image/png");
  }

  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font readiness error
    }
  }

  const scale = width / 1280;
  const seqStr = episodeNumber !== undefined ? String(episodeNumber) : "1";
  const seqPad = seqStr.padStart(2, "0");
  const expandTokens = (str: string) =>
    str.replace(/\{n\}/gi, seqStr).replace(/\{0n\}/gi, seqPad);

  // Scale canvas drawing into 1280x720 logical space so every px coordinate,
  // stroke width, shadow blur, and border scales identically at any resolution!
  ctx.save();
  ctx.scale(scale, height / 720);

  if (config.showKhmerBorder) {
    drawGoldenKhmerBorder(ctx);
  }

  const badgeText = expandTokens(config.episodeBadge || "").trim();
  if (badgeText) {
    ctx.save();
    const kant = resolveLoadedCanvasFontFamily("kantumruy");
    ctx.font = `700 28px ${kant.family}`;
    const tw = ctx.measureText(badgeText).width;
    ctx.fillStyle = "rgba(0,0,0,0.74)";
    ctx.beginPath();
    ctx.roundRect(42, 32, tw + 40, 50, 12);
    ctx.fill();
    ctx.fillStyle = "#fde047";
    ctx.textBaseline = "middle";
    ctx.fillText(badgeText, 62, 57);
    ctx.restore();
  }

  const activeLines = (config.lines || []).filter((l) => l.text.trim().length > 0);
  if (activeLines.length > 0) {
    const { family, weight } = resolveLoadedCanvasFontFamily(config.fontId);
    const anchorX = (Math.max(0, Math.min(100, config.posX)) / 100) * 1280;
    const anchorY = (Math.max(0, Math.min(100, config.posY)) / 100) * 720;

    // Optional Auto Dark Scrim behind text band for sharp mobile CTR readability!
    if (config.darkScrimEnabled) {
      ctx.save();
      const scrimTop = Math.max(0, anchorY - 210);
      const scrimBottom = Math.min(720, anchorY + 230);
      const grad = ctx.createLinearGradient(0, scrimTop, 0, scrimBottom);
      grad.addColorStop(0, "rgba(0, 0, 0, 0)");
      grad.addColorStop(0.35, "rgba(0, 0, 0, 0.52)");
      grad.addColorStop(0.75, "rgba(0, 0, 0, 0.72)");
      grad.addColorStop(1, "rgba(0, 0, 0, 0.25)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, scrimTop, 1280, scrimBottom - scrimTop);
      ctx.restore();
    }

    // Pre-calculate vertical layout centered around anchorY
    const lineHeights = activeLines.map((l) =>
      Math.max(24, l.fontSize) * Math.max(0.75, Math.min(2.4, config.lineSpacing || 1.35))
    );
    const totalHeight = lineHeights.reduce((acc, h) => acc + h, 0);
    let cursorY = anchorY - totalHeight / 2;

    for (let i = 0; i < activeLines.length; i++) {
      const line = activeLines[i];
      const text = expandTokens(line.text);
      const fontSize = Math.max(24, Math.min(180, line.fontSize || 80));
      const lh = lineHeights[i];
      const drawY = cursorY + lh / 2;
      const drawX = anchorX + (line.offsetX || 0);
      cursorY += lh;

      ctx.save();
      ctx.font = `${weight} ${fontSize}px ${family}`;
      ctx.textAlign = config.align || "left";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;

      const strokeW = Math.max(0, Math.min(50, line.strokeWidth ?? 14));

      if (config.shadowEnabled) {
        ctx.shadowColor = config.shadowColor || "rgba(0,0,0,0.8)";
        ctx.shadowBlur = Math.max(0, config.shadowBlur ?? 12);
        ctx.shadowOffsetX = config.shadowOffsetX ?? 0;
        ctx.shadowOffsetY = config.shadowOffsetY ?? 5;
      } else {
        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
      }

      if (strokeW > 0) {
        ctx.lineWidth = strokeW;
        ctx.strokeStyle = line.strokeColor || "#000000";
        ctx.strokeText(text, drawX, drawY);
        // Disable shadow on fill pass when stroke already cast it so fill stays razor crisp
        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
      }

      ctx.fillStyle = line.color || "#ffffff";
      ctx.fillText(text, drawX, drawY);
      ctx.restore();
    }
  }

  ctx.restore();
  return canvas.toDataURL("image/png");
}

/**
 * Composites a base 16:9 frame (e.g. Stage 2 masked canvas snapshot) with a
 * transparent Stage 3 text PNG overlay into a lightweight JPEG preview for Stage 4 cards.
 */
export async function compositePreviewImageDataUrl(
  baseImageUrl: string,
  overlayPngDataUrl?: string | null
): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext("2d");
  if (!ctx) return baseImageUrl;

  ctx.fillStyle = "#090d16";
  ctx.fillRect(0, 0, 640, 360);

  if (baseImageUrl) {
    try {
      const baseImg = await loadImageElement(baseImageUrl);
      const scale = Math.min(640 / baseImg.width, 360 / baseImg.height);
      const w = baseImg.width * scale;
      const h = baseImg.height * scale;
      ctx.drawImage(baseImg, (640 - w) / 2, (360 - h) / 2, w, h);
    } catch {
      // ignore base image error
    }
  }

  if (overlayPngDataUrl) {
    try {
      const ovImg = await loadImageElement(overlayPngDataUrl);
      ctx.drawImage(ovImg, 0, 0, 640, 360);
    } catch {
      // ignore overlay image error
    }
  }

  return canvas.toDataURL("image/jpeg", 0.85);
}
