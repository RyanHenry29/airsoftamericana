// language: TS, file: apps/api/src/lib/image-dims.test.ts, target: vitest
import { describe, expect, it } from "vitest";
import { parseImageSize } from "./image-dims.js";

function pngHeader(width: number, height: number): Buffer {
  const b = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

function webpVp8x(width: number, height: number): Buffer {
  const b = Buffer.alloc(30);
  b.write("RIFF", 0, "ascii");
  b.write("WEBP", 8, "ascii");
  b.write("VP8X", 12, "ascii");
  b.writeUIntLE(width - 1, 24, 3);
  b.writeUIntLE(height - 1, 27, 3);
  return b;
}

function jpegSof(width: number, height: number): Buffer {
  // FFD8 (SOI) + FFC0 (SOF0): len=17, precision=8, height, width
  const b = Buffer.alloc(21);
  b[0] = 0xff;
  b[1] = 0xd8;
  b[2] = 0xff;
  b[3] = 0xc0;
  b.writeUInt16BE(17, 4);
  b[6] = 8;
  b.writeUInt16BE(height, 7);
  b.writeUInt16BE(width, 9);
  return b;
}

describe("parseImageSize", () => {
  it("lê PNG pelo IHDR", () => {
    expect(parseImageSize(pngHeader(1920, 720))).toEqual({ width: 1920, height: 720 });
  });

  it("lê WebP VP8X (o formato que o picker envia)", () => {
    expect(parseImageSize(webpVp8x(1672, 941))).toEqual({ width: 1672, height: 941 });
  });

  it("lê JPEG pelo segmento SOF0", () => {
    expect(parseImageSize(jpegSof(1080, 1350))).toEqual({ width: 1080, height: 1350 });
  });

  it("truncado ou texto vira null, nunca lança", () => {
    expect(parseImageSize(Buffer.from("nao sou imagem"))).toBeNull();
    expect(parseImageSize(Buffer.alloc(3))).toBeNull();
    expect(parseImageSize(pngHeader(0, 0))).toBeNull();
  });
});
