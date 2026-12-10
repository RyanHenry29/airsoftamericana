// language: TS, file: apps/api/src/lib/image-dims.ts, target: Node/Fastify
/**
 * Dimensões de uma imagem pelos cabeçalhos do arquivo (PNG/JPEG/WebP/GIF),
 * sem decodificar pixel nenhum. O picker do painel já entrega WebP; isto
 * dá à API a largura/altura verdadeiras do upload para o banner nascer com
 * tamanho conhecido (o palco do hero usa a proporção do 1º banner).
 * Formato não reconhecido ou truncado → null (o banner segue com medição
 * em runtime na loja, como antes).
 */
export type ImageSize = { width: number; height: number };

function u16le(b: Buffer, o: number): number {
  return b.readUInt16LE(o);
}
function u24le(b: Buffer, o: number): number {
  return b.readUIntLE(o, 3);
}
function u32be(b: Buffer, o: number): number {
  return b.readUInt32BE(o);
}

function parsePng(b: Buffer): ImageSize | null {
  if (b.length < 24 || b.toString("ascii", 12, 16) !== "IHDR") return null;
  const width = u32be(b, 16);
  const height = u32be(b, 20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseJpeg(b: Buffer): ImageSize | null {
  let off = 2;
  while (off + 4 <= b.length) {
    if (b[off] !== 0xff) return null;
    let marker = b[off + 1]!;
    // bytes de padding 0xFF antes do marcador real
    while (marker === 0xff && off + 2 < b.length) {
      off++;
      marker = b[off + 1]!;
    }
    // marcadores sem segmento de tamanho
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      off += 2;
      continue;
    }
    const len = b.readUInt16BE(off + 2);
    if (len < 2) return null;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      // segmento: len(2) precision(1) height(2) width(2)
      const height = b.readUInt16BE(off + 5);
      const width = b.readUInt16BE(off + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    off += 2 + len;
  }
  return null;
}

function parseWebp(b: Buffer): ImageSize | null {
  if (b.length < 30) return null;
  const chunk = b.toString("ascii", 12, 16);
  if (chunk === "VP8X") {
    const width = u24le(b, 24) + 1;
    const height = u24le(b, 27) + 1;
    return { width, height };
  }
  if (chunk === "VP8 ") {
    const width = u16le(b, 26) & 0x3fff;
    const height = u16le(b, 28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) return null;
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

export function parseImageSize(buf: Buffer): ImageSize | null {
  try {
    if (buf.length < 10) return null;
    // PNG
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return parsePng(buf);
    // JPEG
    if (buf[0] === 0xff && buf[1] === 0xd8) return parseJpeg(buf);
    // GIF
    if (buf.toString("ascii", 0, 3) === "GIF") {
      const width = u16le(buf, 6);
      const height = u16le(buf, 8);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    // WebP
    if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return parseWebp(buf);
    return null;
  } catch {
    return null;
  }
}
