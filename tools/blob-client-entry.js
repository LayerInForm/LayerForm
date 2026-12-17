// Quelle für public/blob-client.js (Upload in den Vercel-Blob-Speicher aus dem internen Bereich).
// Neu bauen: npx esbuild tools/blob-client-entry.js --bundle --minify --format=iife --platform=browser --outfile=public/blob-client.js
import { upload } from '@vercel/blob/client';
window.LFBlob = { upload };
