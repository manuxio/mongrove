/// <reference types="electron-vite/node" />

// Vite's `?raw` import: the file's text (used for the brand SVGs inlined by the splash).
declare module '*.svg?raw' {
  const content: string
  export default content
}
