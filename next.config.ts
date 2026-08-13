import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    resolveAlias: {
      // See src/lib/shims/empty.ts — OpenCV.js's Emscripten preamble requires Node
      // built-ins on a code path the browser never takes.
      fs: { browser: './src/lib/shims/empty.ts' },
      path: { browser: './src/lib/shims/empty.ts' },
      crypto: { browser: './src/lib/shims/empty.ts' },
      // PaddleOCR's browser build imports the ONNX runtime by bare filename, expecting it
      // to be *served* rather than bundled. Point it at the installed copy.
      // PaddleOCR's browser build imports the ONNX runtime by bare filename, expecting it
      // to be served rather than bundled. Point it at the installed copy.
      'ort.bundle.min.mjs': './node_modules/onnxruntime-web/dist/ort.bundle.min.mjs',
    },
  },
  /* config options here */
};

export default nextConfig;
