// Usage: npm run sample-zip [-- <days> <output.zip>]
import fs from 'node:fs';
import { buildSampleZip } from './sampleZip.js';

const days = Number(process.argv[2]) || 30;
const out = process.argv[3] || 'sample-campaign.zip';
const zip = await buildSampleZip({ days });
fs.writeFileSync(out, zip);
console.log(`Wrote ${out}: ${days} days (placeholder text, solid-colour PNG, one-page PDF), ${(zip.length / 1024).toFixed(0)} KB`);
console.log('Replace the files with your real content, or upload this as-is to try the flow.');
