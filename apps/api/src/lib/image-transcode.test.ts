// language: TS, file: apps/api/src/lib/image-transcode.test.ts, target: vitest
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { transcodeToWebp } from "./image-transcode.js";

async function largeJpeg(width = 1600, height = 1200): Promise<Buffer> {
  // Ruído determinístico (LCG): JPEG de ruído comprime mal, então o WebP
  // redimensionado tem de ficar menor que a origem por construção, não por sorte.
  const raw = Buffer.alloc(width * height * 3);
  let seed = 0x12345678;
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    raw[i] = seed >>> 24;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 100 })
    .toBuffer();
}

describe("transcodeToWebp", () => {
  it("converte JPEG grande para WebP menor, respeitando o teto de largura", async () => {
    const jpeg = await largeJpeg();
    const out = await transcodeToWebp(jpeg, { maxWidth: 1200, maxHeight: 1200 });

    expect(out.converted).toBe(true);
    expect(out.mime).toBe("image/webp");
    expect(out.buffer.toString("ascii", 0, 4)).toBe("RIFF");
    expect(out.buffer.toString("ascii", 8, 12)).toBe("WEBP");
    expect(out.width).not.toBeNull();
    expect(out.width!).toBeLessThanOrEqual(1200);
    expect(out.buffer.length).toBeLessThan(jpeg.length);
  });

  it("nunca lança: buffer inválido volta intacto com converted=false", async () => {
    const garbage = Buffer.from("nao sou imagem");
    const out = await transcodeToWebp(garbage, { maxWidth: 1200, maxHeight: 1200 });

    expect(out.converted).toBe(false);
    expect(out.buffer.equals(garbage)).toBe(true);
  });
});
