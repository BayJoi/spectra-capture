/**
 * A small streaming PNG writer. It takes RGBA bands and writes PNG chunks to a sink as it goes,
 * so the full decoded picture never needs to fit in memory. `CompressionStream("deflate")`
 * produces a zlib stream, which is exactly what PNG IDAT expects. The Up filter keeps the file
 * compact without holding more than one row of pixels.
 *
 * Rows are filtered and written in up-to-1-MB batches, and compressed IDAT output is grouped into
 * 1-MB chunks before it reaches the sink. That cuts stream writes and promise round trips by
 * orders of magnitude for wide pictures without changing a single output byte.
 */
const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const BATCH_BYTES = 1_000_000;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** One complete PNG chunk: length, 4-character type, data, CRC over type + data. */
export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Where the encoder puts bytes. OPFS uses this to write a file; tests use memory. */
export interface PngSink {
  write(bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface PngStreamEncoderOptions {
  width: number;
  height: number;
  sink: PngSink;
}

/** Shared failure flag between the encoder and its compression pump. */
interface PumpStatus {
  error: unknown;
}

/** Writes PNG signature, IHDR and IDAT chunks; call writeRows() for each band, then finish(). */
export class PngStreamEncoder {
  private readonly width: number;
  private readonly height: number;
  private readonly sink: PngSink;
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly status: PumpStatus;
  private rowsWritten = 0;
  private readonly pump: Promise<void>;
  private readonly prevRow: Uint8Array;
  private closed = false;
  private aborted = false;

  private constructor(
    width: number,
    height: number,
    sink: PngSink,
    writer: WritableStreamDefaultWriter<Uint8Array>,
    reader: ReadableStreamDefaultReader<Uint8Array>,
    pump: Promise<void>,
    status: PumpStatus,
  ) {
    this.width = width;
    this.height = height;
    this.sink = sink;
    this.writer = writer;
    this.reader = reader;
    this.pump = pump;
    this.status = status;
    this.prevRow = new Uint8Array(width * 4);
  }

  static async create(options: PngStreamEncoderOptions): Promise<PngStreamEncoder> {
    const { width, height, sink } = options;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw new Error("Invalid PNG dimensions.");
    }
    if (width > 0x7fffffff || height > 0x7fffffff) throw new Error("PNG side limit exceeded.");
    await sink.write(PNG_SIGNATURE.slice());
    const ihdr = new Uint8Array(13);
    const view = new DataView(ihdr.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // colour type: RGBA
    ihdr[10] = 0; // compression
    ihdr[11] = 0; // filter method
    ihdr[12] = 0; // no interlace
    await sink.write(pngChunk("IHDR", ihdr));

    const compression = new CompressionStream("deflate");
    const writer = compression.writable.getWriter() as WritableStreamDefaultWriter<Uint8Array>;
    const reader = compression.readable.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    const status: PumpStatus = { error: null };
    const pump = (async () => {
      const parts: Uint8Array[] = [];
      let pendingBytes = 0;
      const flush = async (): Promise<void> => {
        if (pendingBytes === 0) return;
        const data = new Uint8Array(pendingBytes);
        let offset = 0;
        for (const part of parts) {
          data.set(part, offset);
          offset += part.length;
        }
        parts.length = 0;
        pendingBytes = 0;
        await sink.write(pngChunk("IDAT", data));
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.length === 0) continue;
          parts.push(value);
          pendingBytes += value.length;
          if (pendingBytes >= BATCH_BYTES) await flush();
        }
        await flush();
      } catch (error) {
        status.error ??= error;
      } finally {
        reader.releaseLock();
      }
    })();
    return new PngStreamEncoder(width, height, sink, writer, reader, pump, status);
  }

  /** Writes RGBA rows from `pixels`. `rows` must fit inside the image height. */
  async writeRows(pixels: Uint8ClampedArray | Uint8Array, rows: number): Promise<void> {
    if (this.closed || this.aborted) throw new Error("PNG stream is closed.");
    if (!Number.isInteger(rows) || rows < 0) throw new Error("Invalid PNG row count.");
    if (this.rowsWritten + rows > this.height) throw new Error("Too many PNG rows written.");
    const stride = this.width * 4;
    if (pixels.length < stride * rows) throw new Error("Not enough pixel data for these PNG rows.");
    if (rows === 0) return;

    const rowBytes = stride + 1;
    const batchRows = Math.max(1, Math.min(rows, Math.floor(BATCH_BYTES / rowBytes)));
    let y = 0;
    while (y < rows) {
      if (this.status.error) throw this.status.error;
      const count = Math.min(batchRows, rows - y);
      const out = new Uint8Array(rowBytes * count);
      let pos = 0;
      for (let row = 0; row < count; row += 1) {
        const offset = (y + row) * stride;
        out[pos++] = 2; // Up filter
        for (let i = 0; i < stride; i += 4) {
          out[pos] = (pixels[offset + i]! - this.prevRow[i]!) & 0xff;
          out[pos + 1] = (pixels[offset + i + 1]! - this.prevRow[i + 1]!) & 0xff;
          out[pos + 2] = (pixels[offset + i + 2]! - this.prevRow[i + 2]!) & 0xff;
          out[pos + 3] = (pixels[offset + i + 3]! - this.prevRow[i + 3]!) & 0xff;
          pos += 4;
        }
        this.prevRow.set(pixels.subarray(offset, offset + stride));
      }
      try {
        await this.writer.write(out);
      } catch (error) {
        this.status.error ??= error;
        throw this.status.error;
      }
      y += count;
    }
    this.rowsWritten += rows;
  }

  /** Ends the zlib stream, writes IEND and closes the sink. */
  async finish(): Promise<void> {
    if (this.closed) return;
    if (this.aborted) throw new Error("PNG stream was aborted.");
    if (this.rowsWritten !== this.height) throw new Error("Not all PNG rows were written.");
    try {
      await this.writer.close();
    } catch (error) {
      this.status.error ??= error;
    }
    await this.pump;
    if (this.status.error) {
      await this.abort();
      throw this.status.error;
    }
    await this.sink.write(pngChunk("IEND", new Uint8Array(0)));
    await this.sink.close();
    this.closed = true;
  }

  /** Stops encoding and lets the sink remove its partial output. */
  async abort(): Promise<void> {
    if (this.aborted || this.closed) return;
    this.aborted = true;
    await this.writer.abort().catch(() => undefined);
    await this.reader.cancel().catch(() => undefined);
    await this.pump;
    await this.sink.abort?.().catch(() => undefined);
  }
}
