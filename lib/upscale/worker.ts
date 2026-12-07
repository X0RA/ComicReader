/// <reference lib="webworker" />
import * as ort from "onnxruntime-web/webgpu";
import type { UpscaleModel } from "./models";
import { blendVerticalSeam, reflectPixel, tileAxisSpan, upscaleTiles, writeTileIntoRow } from "./tiles";

const scope = self as unknown as DedicatedWorkerGlobalScope;
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL("./", scope.location.href).href;
ort.env.webgpu.powerPreference = "high-performance";
let session: ort.InferenceSession | undefined;
let model: UpscaleModel | undefined;
let busy = false;

scope.onmessage = async ({ data }: MessageEvent<{ type: "init"; model: UpscaleModel; weights: ArrayBuffer } | { type: "render"; url: string }>) => {
  if (busy) { scope.postMessage({ type: "error", message: "The GPU worker is busy." }); return; }
  busy = true;
  let bitmap: ImageBitmap | undefined, source: OffscreenCanvas | undefined, output: OffscreenCanvas | undefined;
  try {
    if (data.type === "init") {
      const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter || adapter.info?.isFallbackAdapter || (adapter as { isFallbackAdapter?: boolean }).isFallbackAdapter) throw new Error("GPU upscaling is unavailable in this browser. Enable hardware acceleration or use a browser with WebGPU support.");
      model = data.model;
      session = await ort.InferenceSession.create(data.weights, { executionProviders: ["webgpu"], graphOptimizationLevel: "all", enableMemPattern: false });
      scope.postMessage({ type: "ready" });
    } else {
      if (!session || !model) throw new Error("The upscaler is not ready.");
      const started = performance.now();
      const response = await fetch(data.url);
      if (!response.ok) throw new Error("The page image is unavailable.");
      bitmap = await createImageBitmap(await response.blob());
      const { width, height } = bitmap, scale = model.scale;
      // Limit CPU output allocations as well as GPU tiles; originals remain readable.
      if (Math.max(width, height) * scale > 16384 || width * height * scale * scale > 64_000_000) { throw new Error("This page is too large for GPU upscaling at the selected scale. Try a 2× model."); }
      source = new OffscreenCanvas(width, height);
      const context = source.getContext("2d");
      if (!context) throw new Error("Cannot allocate a canvas for this page.");
      context.drawImage(bitmap, 0, 0); bitmap.close(); bitmap = undefined;
      const pixels = context.getImageData(0, 0, width, height).data;
      source.width = source.height = 1;
      output = new OffscreenCanvas(width * scale, height * scale);
      const target = output.getContext("2d");
      if (!target) throw new Error("Cannot allocate a canvas for the enhanced page.");
      const tileSize = 256, overlap = 16, blend = overlap / 2;
      const tiles = upscaleTiles(width, height, tileSize, overlap, model.multiple);
      const outPageWidth = width * scale;
      let currentRowY = -1, rowTop = 0, rowHeight = 0, rowSeamHeight = 0;
      let rowBuffer: Uint8ClampedArray | undefined;
      const flushRow = () => {
        if (!rowBuffer) return;
        if (rowSeamHeight > 0) blendVerticalSeam(rowBuffer, target.getImageData(0, rowTop, outPageWidth, rowSeamHeight).data, outPageWidth, rowSeamHeight);
        target.putImageData(new ImageData(new Uint8ClampedArray(rowBuffer.buffer as ArrayBuffer), outPageWidth, rowHeight), 0, rowTop);
        rowBuffer = undefined;
      };
      for (let index = 0; index < tiles.length; index++) {
        const tile = tiles[index], area = tile.inputWidth * tile.inputHeight;
        const ySpan = tileAxisSpan(tile.y, tile.height, height, tileSize, blend);
        const xSpan = tileAxisSpan(tile.x, tile.width, width, tileSize, blend);
        if (tile.y !== currentRowY) {
          flushRow();
          currentRowY = tile.y;
          rowTop = ySpan.start * scale;
          rowHeight = (ySpan.end - ySpan.start) * scale;
          rowSeamHeight = tile.y > 0 ? (ySpan.prevEnd - ySpan.start) * scale : 0;
          rowBuffer = new Uint8ClampedArray(outPageWidth * rowHeight * 4);
        }
        const input = new Float32Array(area * 3);
        for (let y = 0; y < tile.inputHeight; y++) for (let x = 0; x < tile.inputWidth; x++) {
          const sourceIndex = (reflectPixel(tile.top + y, height) * width + reflectPixel(tile.left + x, width)) * 4;
          const dest = y * tile.inputWidth + x, alpha = pixels[sourceIndex + 3] / 255;
          for (let c = 0; c < 3; c++) input[c * area + dest] = (pixels[sourceIndex + c] * alpha + 255 * (1 - alpha)) / 255;
        }
        const tensor = new ort.Tensor("float32", input, [1, 3, tile.inputHeight, tile.inputWidth]);
        let outputs: ort.InferenceSession.OnnxValueMapType | undefined;
        try {
          outputs = await session.run({ [session.inputNames[0]]: tensor });
          const result = outputs[session.outputNames[0]], values = result.data as Float32Array;
          const outWidth = tile.inputWidth * scale, outHeight = tile.inputHeight * scale;
          if (result.dims[2] !== outHeight || result.dims[3] !== outWidth) throw new Error("The model returned an unexpected image size.");
          writeTileIntoRow(rowBuffer!, outPageWidth, rowTop, values, tile, scale, xSpan, ySpan);
        } finally { tensor.dispose(); if (outputs) for (const tensor of Object.values(outputs)) tensor.dispose(); }
        scope.postMessage({ type: "progress", progress: (index + 1) / tiles.length });
      }
      flushRow();
      const blob = await output.convertToBlob({ type: "image/png" });
      scope.postMessage({ type: "result", blob, width: width * scale, height: height * scale, duration: performance.now() - started });
    }
  } catch (error) {
    scope.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) });
  } finally {
    bitmap?.close();
    if (source) source.width = source.height = 1;
    if (output) output.width = output.height = 1;
    busy = false;
  }
};
