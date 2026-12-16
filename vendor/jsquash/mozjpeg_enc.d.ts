export interface MozJpegModule {
  encode(data: Uint8ClampedArray, width: number, height: number, options: Record<string, unknown>): Uint8Array;
}

export interface MozJpegOptions {
  noInitialRun?: boolean;
  instantiateWasm?: (
    imports: WebAssembly.Imports,
    callback: (instance: WebAssembly.Instance) => void,
  ) => WebAssembly.Exports;
}

declare const factory: (options?: MozJpegOptions) => Promise<MozJpegModule>;
export default factory;
