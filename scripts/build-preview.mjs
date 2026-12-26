import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const rawPath = '/tmp/atoms-spike-app.html';
const previewDir = resolve(root, 'spikes');
const mockPath = resolve(root, 'scripts/mock-molecule-db.js');

const html = readFileSync(rawPath, 'utf8');
const mock = readFileSync(mockPath, 'utf8');

if (!html.includes('</head>')) {
  throw new Error('Generated HTML does not contain </head>');
}

mkdirSync(previewDir, { recursive: true });
mkdirSync(resolve(previewDir, 'screenshots'), { recursive: true });

copyFileSync(rawPath, resolve(previewDir, 'team-polls-raw.html'));

const preview = html.replace('</head>', `<script>\n${mock}\n</script>\n</head>`);
writeFileSync(resolve(previewDir, 'team-polls-preview.html'), preview, 'utf8');

console.log(
  JSON.stringify(
    {
      raw: resolve(previewDir, 'team-polls-raw.html'),
      preview: resolve(previewDir, 'team-polls-preview.html'),
      previewBytes: Buffer.byteLength(preview, 'utf8'),
    },
    null,
    2,
  ),
);
