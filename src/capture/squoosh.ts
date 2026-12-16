/**
 * Squoosh-derived local codecs (jSquash builds of MozJPEG and OxiPNG). Both the JavaScript and
 * WebAssembly files are bundled with the extension; no network request is made. MozJPEG encodes
 * JPEG from RGBA pixels at the chosen quality, and OxiPNG recompresses PNG losslessly.
 */
import createMozJpeg from "../../vendor/jsquash/mozjpeg_enc.js";
import oxiInit, { optimise as oxiOptimise } from "../../vendor/jsquash/squoosh_oxipng.js";

/** Squoosh codecs work on a full pixel buffer; above this size the normal encoder is used. */
export const SQUOOSH_MAX_PIXELS = 64_000_000;

interface MozJpegModule {
  encode(data: Uint8ClampedArray, width: number, height: number, options: Record<string, unknown>): Uint8Array;
}

let jpegReady: Promise<MozJpegModule> | null = null;
let pngReady: Promise<void> | null = null;

async function loadWasm(name: string): Promise<WebAssembly.Module> {
  const url = chrome.runtime.getURL(`vendor/jsquash/${name}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${name} (${response.status}).`);
  return WebAssembly.compile(await response.arrayBuffer());
}

async function ensureJpeg(): Promise<MozJpegModule> {
  if (!jpegReady) {
    jpegReady = (async () => {
      const wasm = await loadWasm("mozjpeg_enc.wasm");
      return createMozJpeg({
        noInitialRun: true,
        instantiateWasm(imports: WebAssembly.Imports, callback: (instance: WebAssembly.Instance) => void) {
          const instance = new WebAssembly.Instance(wasm, imports);
          callback(instance);
          return instance.exports;
        },
      }) as Promise<MozJpegModule>;
    })();
  }
  return jpegReady;
}

async function ensurePng(): Promise<void> {
  if (!pngReady) {
    pngReady = (async () => {
      const wasm = await loadWasm("squoosh_oxipng_bg.wasm");
      await oxiInit(wasm);
    })();
  }
  return pngReady;
}

/** Recompresses a PNG without changing its pixels. Returns the smaller candidate to the caller. */
export async function optimisePngWithSquoosh(bytes: Uint8Array): Promise<Uint8Array> {
  await ensurePng();
  const output = oxiOptimise(new Uint8Array(bytes), 2, false, false);
  return new Uint8Array(output).slice();
}

/** Encodes RGBA pixels as a progressive JPEG with MozJPEG. */
export async function encodeJpegWithSquoosh(image: ImageData, quality: number): Promise<Uint8Array> {
  const module = await ensureJpeg();
  const q = Math.min(100, Math.max(1, Math.round(quality)));
  const result = module.encode(image.data, image.width, image.height, {
    quality: q,
    baseline: false,
    arithmetic: false,
    progressive: true,
    optimize_coding: true,
    smoothing: 0,
    color_space: 3,
    quant_table: 3,
    trellis_multipass: false,
    trellis_opt_zero: false,
    trellis_opt_table: false,
    trellis_loops: 1,
    auto_subsample: true,
    chroma_subsample: 2,
    separate_chroma_quality: false,
    chroma_quality: 75,
  });
  if (!result || result.length === 0) throw new Error("MozJPEG returned an empty image.");
  return new Uint8Array(result.buffer, result.byteOffset, result.byteLength).slice();
}
