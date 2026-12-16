import { describe, expect, test } from "bun:test";
import { PngStreamEncoder, crc32, pngChunk, type PngSink } from "../../../src/capture/streaming-png";

class MemorySink implements PngSink {
  parts: Uint8Array[] = [];
  closed = false;
  aborted = false;
  async write(bytes: Uint8Array): Promise<void> {
    this.parts.push(bytes.slice());
  }
  async close(): Promise<void> {
    this.closed = true;
  }
  async abort(): Promise<void> {
    this.aborted = true;
  }
  bytes(): Uint8Array {
    const total = this.parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of this.parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
}

interface ParsedPng {
  width: number;
  height: number;
  chunks: Array<{ type: string; data: Uint8Array }>;
}

function parsePng(bytes: Uint8Array): ParsedPng {
  expect(Array.from(bytes.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: Array<{ type: string; data: Uint8Array }> = [];
  let offset = 8;
  let width = 0;
  let height = 0;
  while (offset < bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.slice(offset + 4, offset + 8));
    const data = bytes.slice(offset + 8, offset + 8 + length);
    const stored = view.getUint32(offset + 8 + length);
    expect(stored).toBe(crc32(bytes.slice(offset + 4, offset + 8 + length)));
    if (type === "IHDR") {
      width = new DataView(data.buffer).getUint32(0);
      height = new DataView(data.buffer).getUint32(4);
      expect(data[8]).toBe(8);
      expect(data[9]).toBe(6);
    }
    chunks.push({ type, data });
    offset += 12 + length;
  }
  expect(chunks[0]?.type).toBe("IHDR");
  expect(chunks[chunks.length - 1]?.type).toBe("IEND");
  return { width, height, chunks };
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value!);
  }
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function unfilterUp(raw: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width * 4;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    expect(raw[rowStart]).toBe(2);
    for (let i = 0; i < stride; i += 1) {
      const above = y === 0 ? 0 : out[(y - 1) * stride + i]!;
      out[y * stride + i] = (raw[rowStart + 1 + i]! + above) & 0xff;
    }
  }
  return out;
}

describe("streaming PNG encoder", () => {
  test("writes a valid PNG from separate bands and keeps every pixel", async () => {
    const width = 7;
    const height = 5;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = (i * 3) & 255;
      pixels[i + 1] = (i * 7 + 11) & 255;
      pixels[i + 2] = (i * 13 + 29) & 255;
      pixels[i + 3] = 255 - (i & 3);
    }
    const sink = new MemorySink();
    const encoder = await PngStreamEncoder.create({ width, height, sink });
    await encoder.writeRows(pixels.subarray(0, width * 2 * 4), 2);
    await encoder.writeRows(pixels.subarray(width * 2 * 4), height - 2);
    await encoder.finish();

    expect(sink.closed).toBe(true);
    const parsed = parsePng(sink.bytes());
    expect(parsed.width).toBe(width);
    expect(parsed.height).toBe(height);
    const idat = parsed.chunks.filter((c) => c.type === "IDAT").map((c) => c.data);
    expect(idat.length).toBeGreaterThan(0);
    const compressed = new Uint8Array(idat.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of idat) {
      compressed.set(part, offset);
      offset += part.length;
    }
    const raw = await inflate(compressed);
    expect(raw.length).toBe((width * 4 + 1) * height);
    expect(Array.from(unfilterUp(raw, width, height))).toEqual(Array.from(pixels));
  });

  test("writes a 16-bit-safe IHDR header for a very wide one-row image", async () => {
    const sink = new MemorySink();
    const encoder = await PngStreamEncoder.create({ width: 65_535, height: 1, sink });
    await encoder.writeRows(new Uint8Array(65_535 * 4).fill(255), 1);
    await encoder.finish();
    const parsed = parsePng(sink.bytes());
    expect(parsed.width).toBe(65_535);
    expect(parsed.height).toBe(1);
    const idat = parsed.chunks.filter((c) => c.type === "IDAT").map((c) => c.data);
    const compressed = new Uint8Array(idat.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of idat) {
      compressed.set(part, offset);
      offset += part.length;
    }
    expect((await inflate(compressed)).length).toBe((65_535 * 4 + 1) * 1);
  });

  test("rejects too many rows and cleans up through abort", async () => {
    const sink = new MemorySink();
    const encoder = await PngStreamEncoder.create({ width: 2, height: 1, sink });
    await expect(encoder.writeRows(new Uint8Array(16), 2)).rejects.toThrow();
    await encoder.abort();
    expect(sink.aborted).toBe(true);
    await expect(PngStreamEncoder.create({ width: 2, height: 2, sink: new MemorySink() })
      .then((item) => item.finish())).rejects.toThrow();
  });

  test("chunk helper frames type, data and CRC correctly", () => {
    const chunk = pngChunk("tEXt", new Uint8Array([65, 66]));
    const view = new DataView(chunk.buffer);
    expect(view.getUint32(0)).toBe(2);
    expect(String.fromCharCode(...chunk.slice(4, 8))).toBe("tEXt");
    expect(Array.from(chunk.slice(8, 10))).toEqual([65, 66]);
    expect(view.getUint32(10)).toBe(crc32(chunk.slice(4, 10)));
  });
});
