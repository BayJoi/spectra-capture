import { describe, expect, test } from "bun:test";
import { allowedDprs, assessOutput, densityChoices, densityHeight, highestDpr, limitReason, LIMITS, maxDprFor, parseIntStrict, toMegapixels, validateCaptureOptions, validateRequest } from "../../../src/validation/dimensions";
import { DPR_LADDER } from "../../../src/shared/types";
import { capsForDevice, capsForFormat } from "../../../src/shared/caps";
import { baseOptions } from "./helpers";

describe("parseIntStrict", () => {
  const accepted: Array<[unknown, number]> = [
    ["1440", 1440],
    [" 800 ", 800],
    [640, 640],
  ];
  for (const [raw, value] of accepted) {
    test(`accepts ${JSON.stringify(raw)}`, () => {
      expect(parseIntStrict(raw, 200, 7680)).toEqual({ ok: true, value });
    });
  }

  const rejected: unknown[] = ["", "   ", "0", "-5", "12.5", "1e3", "0x10", "NaN", "Infinity", "199", 12.5, NaN, Infinity, 99999, null, undefined, {}];
  for (const raw of rejected) {
    test(`rejects ${String(raw)}`, () => {
      expect(parseIntStrict(raw, 200, 7680).ok).toBe(false);
    });
  }

  test("explains a blank value in plain English", () => {
    expect(parseIntStrict("", 200, 7680)).toEqual({ ok: false, reason: "is blank" });
  });
});

describe("validateCaptureOptions", () => {
  test("accepts a complete valid request", () => {
    expect(validateCaptureOptions(baseOptions).ok).toBe(true);
  });

  test("names the field and the reason in the message", () => {
    const result = validateCaptureOptions({ ...baseOptions, width: "0" });
    expect(result).toEqual({ ok: false, fields: ["width"], message: "Width must be at least 200." });
  });

  test("accepts DPR given as a select string", () => {
    const result = validateCaptureOptions({ ...baseOptions, dpr: "1.5" });
    expect(result.ok && result.value.dpr).toBe(1.5);
  });

  test("accepts a high density and rejects a density off the half-step grid", () => {
    expect(validateCaptureOptions({ ...baseOptions, dpr: 4 }).ok).toBe(true);
    expect(validateCaptureOptions({ ...baseOptions, dpr: "13.5" }).ok).toBe(true);
    expect(validateCaptureOptions({ ...baseOptions, dpr: 28.5 }).ok).toBe(true);
    expect(validateCaptureOptions({ ...baseOptions, dpr: 64 }).ok).toBe(true);
    for (const bad of [0.5, 0, 4.2, 16.25, 128.5, 200]) {
      expect(validateCaptureOptions({ ...baseOptions, dpr: bad })).toMatchObject({ ok: false, fields: ["dpr"] });
    }
  });

  test("accepts the canvas side limit and refuses one pixel more", () => {
    expect(validateCaptureOptions({ ...baseOptions, width: 65535, height: 65535 }).ok).toBe(true);
    expect(validateCaptureOptions({ ...baseOptions, width: 65536 })).toMatchObject({ ok: false, fields: ["width"] });
    expect(validateCaptureOptions({ ...baseOptions, height: 65536 })).toMatchObject({ ok: false, fields: ["height"] });
  });

  test("rejects unknown modes and formats", () => {
    expect(validateCaptureOptions({ ...baseOptions, mode: "tiles" })).toMatchObject({ ok: false, fields: ["mode"] });
    expect(validateCaptureOptions({ ...baseOptions, format: "webp" })).toMatchObject({ ok: false, fields: ["format"] });
  });

  test("uses the default quality when none is given", () => {
    const { quality: _omit, ...rest } = baseOptions;
    const result = validateCaptureOptions(rest);
    expect(result.ok && result.value.quality).toBe(LIMITS.defaultQuality);
  });

  test("rejects a missing options object", () => {
    expect(validateCaptureOptions(undefined)).toMatchObject({ ok: false });
  });
});

describe("assessOutput", () => {
  test("1440 × 900 at 1× is ok and gives 1440 × 900 px", () => {
    expect(assessOutput(1440, 900, 1)).toMatchObject({ outW: 1440, outH: 900, verdict: "ok" });
  });

  test("DPR multiplies the output size", () => {
    expect(assessOutput(1440, 900, 2)).toMatchObject({ outW: 2880, outH: 1800, verdict: "ok" });
  });

  test("about 64 MP asks for confirmation", () => {
    expect(assessOutput(4000, 4000, 2).verdict).toBe("confirm");
  });

  test("225 MP is refused on total pixels", () => {
    const result = assessOutput(5000, 5000, 3);
    expect(result.verdict).toBe("reject");
    expect(result.message).toContain("MP");
  });

  test("a side above the canvas limit is refused, with a density that fits", () => {
    // 40,000 × 2 = 80,000 px wide, past Chromium's 65,535 px canvas side.
    const result = assessOutput(40000, 1000, 2);
    expect(result.verdict).toBe("reject");
    expect(result.message).toContain("per side");
    expect(result.message).toContain("Use 1.5× or less");
  });

  test("16K in each direction at 1× is inside the canvas and one screenshot", () => {
    const caps = capsForDevice(32);
    expect(assessOutput(16384, 200, 1, caps)).toMatchObject({ verdict: "ok", singleShot: true });
    expect(assessOutput(16384, 16384, 1, caps)).toMatchObject({ verdict: "confirm", singleShot: false });
    // 2× is 32,768 px wide: past the old 32,767 limit, allowed and tiled on a 65,535 side canvas.
    expect(assessOutput(16384, 200, 2, caps)).toMatchObject({ outW: 32768, outH: 400, verdict: "ok", singleShot: false });
    expect(assessOutput(16384, 16384, 2, caps)).toMatchObject({ verdict: "reject" });
  });

  test("Chromium's 65,535 px side works at 1× and the 2^28 area cap rejects one row more", () => {
    const caps = capsForDevice(32);
    expect(assessOutput(32767, 200, 1, caps)).toMatchObject({ outW: 32767, outH: 200, verdict: "ok", singleShot: false });
    expect(assessOutput(65535, 200, 1, caps)).toMatchObject({ outW: 65535, outH: 200, verdict: "ok", singleShot: false });
    // 65,535 × 4,096 = 268,431,360 fits; the next row is 268,496,895, past 268,435,456.
    expect(assessOutput(65535, 4096, 1, caps)).toMatchObject({ verdict: "confirm", singleShot: false });
    expect(assessOutput(65535, 4097, 1, caps)).toMatchObject({ verdict: "reject" });
    expect(assessOutput(65535, 65535, 1, caps)).toMatchObject({ verdict: "reject" });
  });

  test("a side over the GPU cap but inside the canvas is tiled, not refused", () => {
    const result = assessOutput(9000, 1000, 2);
    expect(result).toMatchObject({ outW: 18000, outH: 2000, verdict: "ok", singleShot: false });
  });

  test("the RAM budget decides the pixel limit, so the same size can pass on a larger machine", () => {
    const small = capsForDevice(2);
    const large = capsForDevice(32);
    expect(assessOutput(1366, 768, 13.5, small).verdict).toBe("reject");
    expect(assessOutput(1366, 768, 13.5, large).verdict).toBe("confirm");
  });

  test("megapixel formatting keeps one decimal", () => {
    expect(toMegapixels(46_080_000)).toBe(46.1);
  });
});

describe("allowedDprs and validateRequest", () => {
  test("6K allows 1×, 1.5× and 2× but not 3× (3× is 18 432 px per side)", () => {
    expect(allowedDprs(6144, 3456, "viewport")).toEqual([1, 1.5, 2]);
  });

  test("full page uses a height estimate so impossible density options are disabled", () => {
    // 7680px wide at the estimated 6000px height: 1.5× would be 104 MP, over the 100 MP budget.
    expect(allowedDprs(7680, 0, "fullpage")).toEqual([1]);
    expect(allowedDprs(1440, 0, "fullpage")).toEqual([1, 1.5, 2, 3]);
    // 6K at 2× full page is 12 288 × 12 000 = 147.5 MP at the estimated height; the 100 MP
    // fallback budget refuses it up front.
    expect(allowedDprs(6144, 0, "fullpage")).toEqual([1, 1.5]);
  });

  test("1366 × 768 reaches far past 3× on a large machine", () => {
    // The 200 MP budget of a 16 GB report is the agreed target: about 13.5× at this size.
    const caps = capsForDevice(16);
    expect(maxDprFor(1366, 768, caps)).toBe(13.5);
    expect(highestDpr(1366, 768, "viewport", caps)).toBe(13.5);
    expect(allowedDprs(1366, 768, "viewport", caps)).toContain(8);
    expect(allowedDprs(1366, 768, "viewport", caps)).toContain(13.5);
    // 6× fits one screenshot; 11.5× (15712 × 8832) is past the 64 MP single-shot cap and is tiled.
    expect(assessOutput(1366, 768, 6, caps)).toMatchObject({ verdict: "ok", singleShot: true });
    expect(assessOutput(1366, 768, 11.5, caps)).toMatchObject({ verdict: "confirm", singleShot: false });
  });

  test("a small viewport reaches far past 16×, because the canvas allows it", () => {
    const caps = capsForDevice(32);
    expect(maxDprFor(390, 844, caps)).toBe(28.5);
    expect(maxDprFor(200, 200, caps)).toBe(81.5);
    expect(assessOutput(390, 844, 28.5, caps).verdict).toBe("confirm");
    expect(limitReason(390, 844, caps)).toBe("area");
    expect(limitReason(16384, 200, caps)).toBe("side");
  });

  test("a small budget refuses 10× but keeps the 6× goal", () => {
    const caps = { ...capsForDevice(8), maxPixels: 50_000_000 };
    expect(assessOutput(1366, 768, 10, caps).verdict).toBe("reject");
    expect(assessOutput(1366, 768, 6, caps).verdict).toBe("ok");
    // 6.5× is 44.3 MP, still inside 50 MP; 10× would be 105 MP.
    expect(highestDpr(1366, 768, "viewport", caps)).toBe(6.5);
    expect(limitReason(1366, 768, caps)).toBe("memory");
    expect(assessOutput(1366, 768, 10, caps).message).toContain("This machine allows about 50 MP");
  });

  test("1920 × 1080 stops at 11× on the canvas area, and Max PNG unlocks 12× and 16× for PNG only", () => {
    const caps = capsForDevice(32);
    expect(caps.maxPixels).toBe(268_435_456);
    expect(highestDpr(1920, 1080, "viewport", caps)).toBe(11);
    expect(allowedDprs(1920, 1080, "viewport", caps)).toContain(11);
    expect(allowedDprs(1920, 1080, "viewport", caps)).not.toContain(12);
    expect(allowedDprs(1920, 1080, "viewport", caps)).not.toContain(16);
    expect(limitReason(1920, 1080, caps)).toBe("area");
    const message = assessOutput(1920, 1080, 12, caps).message;
    expect(message).toContain("The browser canvas allows about 268.4 MP");
    expect(message).not.toContain("This machine");

    const png = capsForFormat(caps, "png", true);
    expect(highestDpr(1920, 1080, "viewport", png)).toBe(34);
    expect(allowedDprs(1920, 1080, "viewport", png)).toEqual(expect.arrayContaining([12, 16]));
    expect(limitReason(1920, 1080, png)).toBe("side");
    expect(capsForFormat(caps, "jpeg", true)).toEqual(caps);
    expect(allowedDprs(1920, 1080, "viewport", capsForFormat(caps, "jpeg", true))).not.toContain(16);
  });

  test("the menu lists the ladder plus the computed maximum", () => {
    const caps = capsForDevice(16);
    const choices = densityChoices(1366, 768, "viewport", caps);
    expect(choices).toContain(13.5);
    expect(choices).toContain(16);
    for (const dpr of DPR_LADDER) expect(choices).toContain(dpr);
    expect(choices).toEqual([...choices].sort((a, b) => a - b));
  });

  test("validateRequest refuses an oversized full-page density before capture", () => {
    const result = validateRequest({ ...baseOptions, mode: "fullpage", width: 6144, height: 3456, dpr: 2 });
    expect(result).toMatchObject({ ok: false, fields: ["width", "height", "dpr"] });
  });

  test("validateRequest refuses an oversized viewport and names both size fields", () => {
    const result = validateRequest({ ...baseOptions, width: 5000, height: 5000, dpr: 3 });
    expect(result).toMatchObject({ ok: false, fields: ["width", "height", "dpr"] });
  });

  test("validateRequest accepts a normal size", () => {
    expect(validateRequest(baseOptions).ok).toBe(true);
  });

  test("Max PNG lets PNG pass the RAM budget and canvas area, but not JPEG", () => {
    const caps = capsForDevice(2);
    const big = { ...baseOptions, width: 32_767, height: 8_193, dpr: 1, mode: "viewport" };
    expect(validateRequest({ ...big, format: "png", extreme: true }, caps).ok).toBe(true);
    expect(validateRequest({ ...big, format: "png", extreme: false }, caps).ok).toBe(false);
    expect(validateRequest({ ...big, format: "jpeg", extreme: true }, caps).ok).toBe(false);
    // The side cap still applies, and the option booleans survive validation.
    const checked = validateCaptureOptions({ ...baseOptions, format: "png", extreme: true, squoosh: true });
    expect(checked.ok && checked.value.extreme).toBe(true);
    expect(checked.ok && checked.value.squoosh).toBe(true);
    expect(validateCaptureOptions({ ...baseOptions, format: "png", extreme: true, width: 65_536 }).ok).toBe(false);
  });

  test("Max PNG unlocks the full side-limited density menu on a 2 GB machine", () => {
    const small = capsForDevice(2);
    const extended = capsForFormat(small, "png", true);
    expect(highestDpr(1366, 768, "viewport", small)).toBe(4.5);
    expect(highestDpr(1366, 768, "viewport", extended)).toBe(47.5);
    expect(assessOutput(390, 844, 28.5, extended).verdict).toBe("confirm");
  });

  test("region and element modes reach the computed maximum, bounded by the viewport", () => {
    const caps = capsForDevice(16);
    for (const mode of ["region", "element"] as const) {
      const choices = densityChoices(390, 844, mode, caps);
      const max = maxDprFor(390, 844, caps);
      expect(max).toBeGreaterThan(16);
      expect(choices).toContain(16);
      expect(choices).toContain(max);
      expect(Math.max(...choices)).toBe(max);
      // A pick is never larger than the viewport, so every density the viewport allows is offered.
      expect(allowedDprs(390, 844, mode, caps)).toEqual(choices);
      // A pick larger than the viewport is still gated in the worker after the pick.
      expect(allowedDprs(6144, 3456, mode, caps)).not.toContain(16);
    }
    expect(validateRequest({ ...baseOptions, mode: "region", width: 7680, height: 5000, dpr: 3 }).ok).toBe(true);
  });

  test("accepts the new tool options and a valid delay", () => {
    const result = validateCaptureOptions({
      ...baseOptions,
      delay: "5",
      hideFixed: true,
      saveAs: true,
      copyToClipboard: true,
      annotate: true,
      region: { x: 10, y: 20, width: 800, height: 600 },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.delay).toBe(5);
      expect(result.value.hideFixed).toBe(true);
      expect(result.value.saveAs).toBe(true);
      expect(result.value.copyToClipboard).toBe(true);
      expect(result.value.annotate).toBe(true);
      expect(result.value.region).toEqual({ x: 10, y: 20, width: 800, height: 600 });
    }
  });

  test("overlay motion is validated and defaults sensibly", () => {
    const on = validateCaptureOptions({ ...baseOptions, overlayMotion: true });
    expect(on.ok && on.value.overlayMotion).toBe(true);

    const off = validateCaptureOptions({ ...baseOptions, overlayMotion: false });
    expect(off.ok && off.value.overlayMotion).toBe(false);

    // A missing motion flag keeps animations on.
    const fallback = validateCaptureOptions({ ...baseOptions });
    expect(fallback.ok && fallback.value.overlayMotion).toBe(true);
  });

  test("picker timeout defaults off and can be enabled", () => {
    const off = validateCaptureOptions({ ...baseOptions });
    expect(off.ok && off.value.pickTimeout).toBe(false);
    const on = validateCaptureOptions({ ...baseOptions, pickTimeout: true });
    expect(on.ok && on.value.pickTimeout).toBe(true);
  });

  test("element padding is validated, and copy-only needs clipboard copy", () => {
    const padded = validateCaptureOptions({ ...baseOptions, padding: "8" });
    expect(padded.ok && padded.value.padding).toBe(8);
    expect(validateCaptureOptions({ ...baseOptions, padding: 65 })).toMatchObject({
      ok: false,
      fields: [],
      message: expect.stringContaining("Element padding"),
    });
    // On their own the sub-options would skip a save or open a choice with no effect.
    const dropped = validateCaptureOptions({ ...baseOptions, copyOnly: true, editorFormatChoice: true });
    expect(dropped.ok && dropped.value.copyOnly).toBe(false);
    expect(dropped.ok && dropped.value.editorFormatChoice).toBe(false);
    const kept = validateCaptureOptions({
      ...baseOptions, copyToClipboard: true, copyOnly: true, editorFormatChoice: true,
    });
    expect(kept.ok && kept.value.copyOnly).toBe(true);
    expect(kept.ok && kept.value.editorFormatChoice).toBe(true);
    expect(validateCaptureOptions({ ...baseOptions, hideFixedAfterFirstScreen: true })).toMatchObject({ ok: true });
    const after = validateCaptureOptions({ ...baseOptions, hideFixed: true, hideFixedAfterFirstScreen: true });
    expect(after.ok && after.value.hideFixedAfterFirstScreen).toBe(true);
    const fallback = validateCaptureOptions({ ...baseOptions, hideFixedAfterFirstScreen: true });
    expect(fallback.ok && fallback.value.hideFixedAfterFirstScreen).toBe(false);
  });

  test("the file name style and folder are bounded", () => {
    const named = validateCaptureOptions({
      ...baseOptions, filenameStyle: "site", filePrefix: "x".repeat(80), folder: "f".repeat(80),
    });
    expect(named.ok && named.value.filenameStyle).toBe("site");
    expect(named.ok && named.value.filePrefix).toHaveLength(32);
    expect(named.ok && named.value.folder).toHaveLength(40);
    const unknown = validateCaptureOptions({ ...baseOptions, filenameStyle: "hash" });
    expect(unknown.ok && unknown.value.filenameStyle).toBe("size");
  });

  test("rejects an invalid delay and a malformed region", () => {
    expect(validateCaptureOptions({ ...baseOptions, delay: 7 }).ok).toBe(false);
    // Malformed region geometry is ignored, not trusted — the worker picks the real region.
    const bad = validateCaptureOptions({ ...baseOptions, region: { x: 0, y: 0, width: -4, height: 10 } });
    expect(bad.ok).toBe(true);
    if (bad.ok) expect(bad.value.region).toBeUndefined();
  });
});

describe("density support for every mode and size", () => {
  const SIZES: ReadonlyArray<readonly [number, number]> = [
    [390, 844], [800, 600], [1366, 768], [1440, 900], [1920, 1080],
    [3840, 2160], [6144, 3456], [7680, 4320], [16384, 200], [16384, 16384],
    [32767, 200], [32767, 32767], [65535, 200], [65535, 4096], [65535, 4097],
  ];
  const MODES = ["viewport", "fullpage", "region", "element"] as const;
  const HEIGHTS = [null, 0, 6000, 12_000, 40_000];

  test("the enabled densities are exactly the ones that fit, with no gap in the menu", () => {
    for (const memory of [4, 8, 16, 32]) {
      const caps = capsForDevice(memory);
      for (const mode of MODES) {
        for (const [width, height] of SIZES) {
          for (const pageHeight of HEIGHTS) {
            const limit = densityHeight(height, mode, pageHeight);
            const choices = densityChoices(width, height, mode, caps, pageHeight);
            const allowed = allowedDprs(width, height, mode, caps, pageHeight);
            const where = `${mode} ${width}×${height} at ${limit} px, ${memory} GB`;
            // Ascending, no repeat, and the whole ladder is always shown so the user sees it exists.
            expect(new Set(choices).size, where).toBe(choices.length);
            expect(choices, where).toEqual([...choices].sort((a, b) => a - b));
            for (const dpr of DPR_LADDER) expect(choices, where).toContain(dpr);
            // Enabled options are a prefix: nothing is enabled above a disabled one.
            const top = allowed.length > 0 ? allowed[allowed.length - 1]! : 0;
            expect(allowed, where).toEqual(choices.filter((dpr) => dpr <= top));
            expect(highestDpr(width, height, mode, caps, pageHeight), where).toBe(allowed.length > 0 ? top : 1);
            // Every enabled option is allowed by the gate, and every greyed one is refused by it.
            for (const dpr of allowed) {
              expect(assessOutput(width, limit, dpr, caps).verdict, `${where} at ${dpr}×`).not.toBe("reject");
            }
            for (const dpr of choices.filter((value) => !allowed.includes(value))) {
              expect(assessOutput(width, limit, dpr, caps).verdict, `${where} at ${dpr}×`).toBe("reject");
            }
            // The menu's own top option passes the same request check the capture uses.
            if (allowed.length > 0 && mode !== "region" && mode !== "element") {
              const request = validateRequest({ ...baseOptions, mode, width, height, dpr: top }, caps, pageHeight);
              expect(request.ok, `${where} at ${top}×`).toBe(true);
            }
          }
        }
      }
    }
  });

  test("a measured page height replaces the fixed estimate", () => {
    const caps = capsForDevice(32);
    expect(densityHeight(900, "fullpage")).toBe(LIMITS.fullPageEstimateHeight);
    expect(densityHeight(900, "fullpage", 12_000)).toBe(12_000);
    // A missing, zero or negative value falls back to the estimate.
    expect(densityHeight(900, "fullpage", 0)).toBe(LIMITS.fullPageEstimateHeight);
    expect(densityHeight(900, "fullpage", -5)).toBe(LIMITS.fullPageEstimateHeight);
    // Other modes keep their own height.
    expect(densityHeight(900, "viewport", 12_000)).toBe(900);
    expect(densityHeight(844, "region", 12_000)).toBe(844);
    expect(densityHeight(844, "element", 12_000)).toBe(844);
    // 1440 wide at the 6000 estimate offers 5×; the real 12,000 px page stops at 3.5×, because
    // 4× is 5,760 × 48,000 = 276.5 MP, past the 268.4 MP canvas area cap. The 48,000 px side is
    // inside Chromium's 65,535 px side limit, so the budget is what stops it.
    expect(allowedDprs(1440, 900, "fullpage", caps)).toContain(5);
    expect(allowedDprs(1440, 900, "fullpage", caps, 12_000)).toEqual([1, 1.5, 2, 3, 3.5]);
    expect(highestDpr(1440, 900, "fullpage", caps, 12_000)).toBe(3.5);
    expect(limitReason(1440, densityHeight(900, "fullpage", 12_000), caps)).toBe("area");
  });

  test("a size that fits at no density greys out the whole menu", () => {
    const caps = capsForDevice(8);
    expect(allowedDprs(16_384, 16_384, "viewport", caps)).toEqual([]);
    expect(highestDpr(16_384, 16_384, "viewport", caps)).toBe(1);
    expect(limitReason(16_384, 16_384, caps)).toBe("memory");
    // The popup shows the reason instead of naming a highest density it cannot offer.
    expect(validateRequest({ ...baseOptions, width: 16_384, height: 16_384, dpr: 1 }, caps).ok).toBe(false);
  });

  test("a 4 GB machine's menu, warning and gate agree with each other", () => {
    // A 4 GB report is the 50 MP floor every machine gets, so this is the smallest budget in use.
    const caps = capsForDevice(4);
    expect(caps.maxPixels).toBe(50_000_000);
    for (const mode of ["viewport", "fullpage", "region", "element"] as const) {
      for (const [width, height] of SIZES) {
        const limit = densityHeight(height, mode);
        const choices = densityChoices(width, height, mode, caps);
        const allowed = allowedDprs(width, height, mode, caps);
        const top = allowed.length > 0 ? allowed[allowed.length - 1]! : 1;
        const where = `${mode} ${width}×${height}`;
        expect(highestDpr(width, height, mode, caps), where).toBe(top);
        for (const dpr of choices) {
          const verdict = assessOutput(width, limit, dpr, caps).verdict;
          // The menu enables a row exactly when the capture gate would not refuse it.
          expect(verdict === "reject", `${where} at ${dpr}×`).toBe(!allowed.includes(dpr));
          // The warning is shown exactly on the confirmation verdict, never on a refusal.
          const big = width * limit * dpr * dpr > caps.confirmPixels;
          expect(verdict === "confirm", `${where} at ${dpr}×`).toBe(big && verdict !== "reject");
        }
        if (allowed.length === 0 || mode === "region" || mode === "element") continue;
        // The menu's top row passes the request check, and one row above it does not.
        expect(validateRequest({ ...baseOptions, mode, width, height, dpr: top }, caps).ok, `${where} at ${top}×`).toBe(true);
        const above = choices.find((dpr) => dpr > top);
        if (above !== undefined) {
          expect(validateRequest({ ...baseOptions, mode, width, height, dpr: above }, caps).ok, `${where} at ${above}×`).toBe(false);
        }
      }
    }
  });

  test("validateRequest uses the measured height, so a real tall page is refused before capture", () => {
    const caps = capsForDevice(32);
    const full = { ...baseOptions, mode: "fullpage", width: 1440, height: 900 };
    expect(validateRequest({ ...full, dpr: 5 }, caps).ok).toBe(true);
    expect(validateRequest({ ...full, dpr: 5 }, caps, 12_000)).toMatchObject({ ok: false, fields: ["width", "height", "dpr"] });
    // 2.5× is 3600 × 30 000 px: inside the canvas side limit, but still a large picture.
    expect(validateRequest({ ...full, dpr: 2.5 }, caps, 12_000).ok).toBe(true);
    expect(assessOutput(1440, 12_000, 2.5, caps).verdict).toBe("confirm");
    // Area and Element are gated after the pick, so the height they are given changes nothing.
    const region = { ...baseOptions, mode: "region", width: 390, height: 844, dpr: 16 };
    expect(validateRequest(region, caps).ok).toBe(validateRequest(region, caps, 12_000).ok);
  });
});
