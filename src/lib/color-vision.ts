import jpeg from "jpeg-js";
import staticColorCacheJson from "./color-cache.json";

export interface DetectedColor {
  color: string;
  colorHex: string;
}

const staticColorCache = staticColorCacheJson as Record<string, DetectedColor>;
const colorCache = new Map<string, DetectedColor>();

export function getCachedGarmentColor(postId: string): DetectedColor | null {
  return colorCache.get(postId) ?? staticColorCache[postId] ?? null;
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  const v = max;
  return [h, s, v];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

function classifyRgbToThaiColor(r: number, g: number, b: number): DetectedColor {
  const [h, s, v] = rgbToHsv(r, g, b);
  const swatch = toHex(r, g, b);

  // Very dark -> ดำ (or กรมท่า if distinctly blue)
  if (v < 0.24) {
    if (h >= 195 && h <= 255 && s > 0.28) {
      return { color: "กรมท่า", colorHex: "#21344D" };
    }
    return { color: "ดำ", colorHex: "#1C1B1A" };
  }

  // Low saturation neutrals
  if (s < 0.14) {
    if (v >= 0.78) return { color: "ขาว", colorHex: "#F5F3EE" };
    if (v <= 0.34) return { color: "ดำ", colorHex: "#1C1B1A" };
    // Slightly warm light neutral -> ครีม / เบจ
    if (r - b > 10 && v > 0.56) return { color: "ครีม / เบจ", colorHex: swatch };
    return { color: "เทา", colorHex: "#8C8E91" };
  }

  // Warm hues: Red / Pink / Brown / Cream-Beige / Olive
  if (h >= 325 || h < 16) {
    if (v < 0.45 && s < 0.55) return { color: "น้ำตาล", colorHex: swatch };
    return { color: "ชมพู / แดง", colorHex: swatch };
  }

  if (h >= 16 && h < 54) {
    // Cream / Beige vs Brown
    if (v >= 0.62 && s <= 0.52) {
      return { color: "ครีม / เบจ", colorHex: swatch };
    }
    if (v >= 0.72 && s <= 0.65) {
      return { color: "ครีม / เบจ", colorHex: swatch };
    }
    return { color: "น้ำตาล", colorHex: swatch };
  }

  // Yellow-green / Olive / Green
  if (h >= 54 && h < 168) {
    if (h < 72 && v >= 0.66 && s <= 0.42) {
      return { color: "ครีม / เบจ", colorHex: swatch };
    }
    return { color: "เขียว", colorHex: swatch };
  }

  // Cyan / Sky Blue / Navy
  if (h >= 168 && h < 258) {
    if (v < 0.46 || (h >= 210 && v < 0.58 && s > 0.3)) {
      return { color: "กรมท่า", colorHex: swatch };
    }
    return { color: "ฟ้า", colorHex: swatch };
  }

  // Purple / Magenta -> ชมพู / แดง
  if (h >= 258 && h < 325) {
    if (v < 0.38) return { color: "กรมท่า", colorHex: swatch };
    return { color: "ชมพู / แดง", colorHex: swatch };
  }

  return { color: "เทา", colorHex: swatch };
}

export async function detectDominantGarmentColor(
  imageUrl: string,
  cacheKey?: string
): Promise<DetectedColor | null> {
  if (cacheKey && colorCache.has(cacheKey)) {
    return colorCache.get(cacheKey)!;
  }
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
    return null;
  }

  try {
    const res = await fetch(imageUrl, {
      signal: AbortSignal.timeout(4500),
      cache: "force-cache",
    });
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (!ct.includes("jpeg") && !ct.includes("jpg")) return null;

    const buffer = Buffer.from(await res.arrayBuffer());
    const decoded = jpeg.decode(buffer, { useTArray: true, maxResolutionInMP: 12 });
    const { width, height, data } = decoded;
    if (width < 20 || height < 20) return null;

    const samplePixel = (x: number, y: number): [number, number, number] => {
      const idx = (Math.floor(y) * width + Math.floor(x)) * 4;
      return [data[idx], data[idx + 1], data[idx + 2]];
    };

    // 1. Estimate neutral studio backdrop color from the 4 corners
    const cornerCoords = [
      [width * 0.05, height * 0.05],
      [width * 0.95, height * 0.05],
      [width * 0.05, height * 0.92],
      [width * 0.12, height * 0.5],
      [width * 0.88, height * 0.5],
    ];
    let bgR = 0;
    let bgG = 0;
    let bgB = 0;
    for (const [cx, cy] of cornerCoords) {
      const [r, g, b] = samplePixel(cx, cy);
      bgR += r;
      bgG += g;
      bgB += b;
    }
    bgR /= cornerCoords.length;
    bgG /= cornerCoords.length;
    bgB /= cornerCoords.length;

    // 2. Sample a 24x24 grid across the center 46% where the garment/bag sits
    const fgPixels: [number, number, number, number][] = []; // [r, g, b, saturation]
    const allCenterPixels: [number, number, number, number][] = [];
    const steps = 24;

    for (let gy = 0; gy < steps; gy++) {
      const y = height * (0.24 + (gy / (steps - 1)) * 0.50);
      for (let gx = 0; gx < steps; gx++) {
        const x = width * (0.27 + (gx / (steps - 1)) * 0.46);
        const [r, g, b] = samplePixel(x, y);
        const [, s, v] = rgbToHsv(r, g, b);
        allCenterPixels.push([r, g, b, s]);

        // Distance from measured backdrop color
        const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
        const looksLikeGreyBackdrop = s < 0.12 && v > 0.48 && v < 0.80 && dist < 44;
        if (!looksLikeGreyBackdrop && dist > 26) {
          fgPixels.push([r, g, b, s]);
        }
      }
    }

    const pool = fgPixels.length >= 25 ? fgPixels : allCenterPixels;

    // If a meaningful portion of the garment is chromatic (s >= 0.18), average chromatic pixels so white/grey stripes don't wash out color
    const chromatic = pool.filter((p) => p[3] >= 0.18);
    const chosen = chromatic.length >= pool.length * 0.28 ? chromatic : pool;

    // Use median R, G, B (more robust than mean against highlights/buttons/shadows)
    const rs = chosen.map((p) => p[0]).sort((a, b) => a - b);
    const gs = chosen.map((p) => p[1]).sort((a, b) => a - b);
    const bs = chosen.map((p) => p[2]).sort((a, b) => a - b);
    const mid = Math.floor(chosen.length / 2);

    const detected = classifyRgbToThaiColor(rs[mid], gs[mid], bs[mid]);
    if (cacheKey) {
      colorCache.set(cacheKey, detected);
    }
    return detected;
  } catch {
    return null;
  }
}
