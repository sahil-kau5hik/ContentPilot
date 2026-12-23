// Builds a valid sample campaign ZIP (placeholder content) so the whole flow can be tried without preparing files.
// Dev tool only: it uses `yazl`, which is a devDependency.
import zlib from 'node:zlib';
import yazl from 'yazl';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

// A solid-colour 8-bit RGB PNG.
export function makePng(width, height, [r, g, b]) {
  const row = Buffer.alloc(1 + width * 3); // first byte is the filter type (0 = none)
  for (let x = 0; x < width; x += 1) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

// A one-page PDF with a title line, with a correct cross-reference table.
export function makePdf(title) {
  const text = title.replace(/[\\()]/g, '\\$&');
  const stream = `BT /F1 28 Tf 72 700 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const hsl = (h) => {
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (0.5 - 0.3 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
};

export function buildSampleZip({ days = 30, root = '30-Day-Campaign' } = {}) {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    const manifest = { days: [] };
    for (let d = 1; d <= days; d += 1) {
      const dir = `Day-${String(d).padStart(2, '0')}`;
      zip.addBuffer(Buffer.from(`Day ${d} of my coding challenge.\n\nToday's problem (sample text): solved with a hash map in O(n) [see the PDF for the write-up].\n\n#DSA #Day${d}`), `${root}/${dir}/post.txt`);
      zip.addBuffer(makePng(1200, 630, hsl((d * 12) % 360)), `${root}/${dir}/image.png`);
      zip.addBuffer(makePdf(`Day ${d} solution`), `${root}/${dir}/solution.pdf`);
      manifest.days.push({ day: d, text: `${dir}/post.txt`, image: `${dir}/image.png`, pdf: `${dir}/solution.pdf` });
    }
    zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), `${root}/manifest.json`);
    zip.end();
    const chunks = [];
    zip.outputStream.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
  });
}
