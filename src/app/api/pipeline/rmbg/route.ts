import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import os from "os";
import { execFile, execFileSync } from "child_process";
import { promisify } from "util";

export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);

let cachedPythonBin: string | null = null;
function resolvePythonBin(): string {
  if (cachedPythonBin) return cachedPythonBin;
  const candidates: string[] = [];
  if (process.env.PYTHON_BIN) candidates.push(process.env.PYTHON_BIN);
  const localAppData = process.env.LOCALAPPDATA || "";
  const userProfile = process.env.USERPROFILE || "";
  for (const base of [
    path.join(localAppData, "Programs", "Python"),
    path.join(userProfile, "AppData", "Local", "Programs", "Python"),
    "C:\\Python313",
    "C:\\Python312",
    "C:\\Python311",
  ]) {
    if (base && fs.existsSync(base)) {
      const direct = path.join(base, "python.exe");
      if (fs.existsSync(direct)) candidates.push(direct);
      try {
        for (const sub of fs.readdirSync(base)) {
          const subExe = path.join(base, sub, "python.exe");
          if (fs.existsSync(subExe)) candidates.push(subExe);
        }
      } catch {
        // ignore
      }
    }
  }
  candidates.push("python", "py");
  for (const cmd of candidates) {
    try {
      const out = execFileSync(cmd, ["--version"], {
        timeout: 2500,
        windowsHide: true,
        encoding: "utf-8",
      });
      if (/python\s+\d+\.\d+/i.test(out)) {
        cachedPythonBin = cmd;
        return cmd;
      }
    } catch {
      // try next
    }
  }
  return "python";
}

/**
 * Cleans the busy background (e.g. gold text on cream wall) behind the monk in a video frame
 * and replaces it with a clean soft studio window backdrop matching KK4AfikOeQA.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { imageDataUrl } = body;
    if (!imageDataUrl || typeof imageDataUrl !== "string") {
      return NextResponse.json(
        { error: "imageDataUrl is required" },
        { status: 400 }
      );
    }

    const match = imageDataUrl.match(/^data:image\/(jpeg|jpg|png);base64,(.+)$/);
    if (!match) {
      return NextResponse.json({ error: "Invalid imageDataUrl" }, { status: 400 });
    }

    const tmpIn = path.join(os.tmpdir(), `rmbg_in_${Date.now()}.jpg`);
    const tmpOut = path.join(os.tmpdir(), `rmbg_out_${Date.now()}.jpg`);
    fs.writeFileSync(tmpIn, Buffer.from(match[2], "base64"));

    const pyScript = `
import sys
from PIL import Image, ImageFilter

in_path, out_path = sys.argv[1], sys.argv[2]
im = Image.open(in_path).convert("RGB")
w, h = im.size
px = im.load()

# Create a clean soft gray/white studio window backdrop (like KK4AfikOeQA)
studio = Image.new("RGB", (w, h))
spx = studio.load()
for y in range(h):
    for x in range(w):
        # Soft vertical window panel gradient on right, warm neutral gray on left
        if x > w * 0.82:
            val = int(225 - (y / h) * 18)
            spx[x, y] = (val, val + 2, val + 5)
        else:
            val = int(212 - (y / h) * 15)
            spx[x, y] = (val, val - 1, val - 2)

# Build soft mask: detect cream/yellow wall & gold letters behind the monk
# Monk skin & saffron robe have higher red-to-blue warmth and saturation in center-right
mask = Image.new("L", (w, h), 0)
mpx = mask.load()

for y in range(h):
    for x in range(w):
        r, g, b = px[x, y]
        # Cream wall or bright gold letters on the cream wall: high luminance (r>175, g>155)
        is_wall_or_gold = (r > 172 and g > 152 and b > 95 and (r - b) < 115)
        # Keep the monk's face/head region in center (x in 0.28..0.78, y in 0.28..0.98)
        in_monk_core = (0.30 * w <= x <= 0.82 * w and 0.31 * h <= y <= 0.98 * h)
        if is_wall_or_gold and not (in_monk_core and (r - g > 22 or r < 175)):
            mpx[x, y] = 255
        elif x < 0.26 * w or y < 0.30 * h:
            mpx[x, y] = 255

# Feather the mask so transition is natural
mask_blur = mask.filter(ImageFilter.GaussianBlur(radius=9))
result = Image.composite(studio, im, mask_blur)
result.save(out_path, quality=92)
`;

    try {
      await execFileAsync(resolvePythonBin(), ["-c", pyScript, tmpIn, tmpOut], {
        timeout: 30_000,
        windowsHide: true,
      });

      const outBuf = fs.readFileSync(tmpOut);
      return NextResponse.json({
        success: true,
        cleanedDataUrl: `data:image/jpeg;base64,${outBuf.toString("base64")}`,
      });
    } finally {
      for (const f of [tmpIn, tmpOut]) {
        try {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        } catch {
          // ignore cleanup error
        }
      }
    }
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Background clean failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

