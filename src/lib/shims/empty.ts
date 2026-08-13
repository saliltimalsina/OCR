/**
 * Empty stand-in for Node built-ins pulled in by browser bundles.
 *
 * `@techstark/opencv-js` (a transitive dependency of PaddleOCR's browser build) contains an
 * Emscripten preamble that `require`s `fs` and `path` for its Node code path. Those
 * branches never execute in a browser, but the bundler still has to resolve them, so they
 * are aliased here.
 */
export default {};
