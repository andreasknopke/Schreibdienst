const path = require('path');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    typedRoutes: true,
    instrumentationHook: true
  },
  output: 'standalone',
  webpack(config) {
    // Speaker-Gate: der Worker importiert onnxruntime-web. Als ESM-Paket
    // hat der "/wasm"-Zweig zwei Ausgaenge – ein CJS-File und ein .mjs-Bundle,
    // das ueber `new URL(..., import.meta.url)` auf seinen Wasm-Loader zeigt.
    // Webpack nimmt bei import() den .mjs-Zweig und deponiert das angesprochene
    // File als Media-Asset, wo Terser scheitert, weil es dort nicht mehr als
    // Modul gilt. vad-web loest denselben Request per require() auf das
    // CJS-File – exakt dasselbe Artefakt, nur ohne den Umweg.
    config.resolve.alias = {
      ...config.resolve.alias,
      'onnxruntime-web/wasm$': path.join(
        __dirname,
        'node_modules/onnxruntime-web/dist/ort.wasm.min.js'
      ),
    };
    return config;
  }
};

module.exports = nextConfig;
