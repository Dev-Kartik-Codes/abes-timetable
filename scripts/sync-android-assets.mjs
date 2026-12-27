import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPostLoginNavScript, buildWebViewExtractorScript } from '../lib/erp-dom-extractor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const assetsRoot = path.join(rootDir, 'android-app', 'app', 'src', 'main', 'assets');
const webDest = path.join(assetsRoot, 'web');

const WEB_FILES = [
    'index.html',
    'attendance.html',
    'style.css',
    'attendance.css',
    'script.js',
    'attendance.js',
    'manifest.webmanifest',
    'sw.js',
    'icons/icon.svg',
    'data/timetable.json',
    'lib/xlsx-reader.js',
    'lib/timetable-parser.js',
    'lib/attendance-parser.js',
    'lib/attendance-api.js',
    'lib/erp-dom-extractor.js'
];

fs.rmSync(webDest, { recursive: true, force: true });

for (const rel of WEB_FILES) {
    const src = path.join(rootDir, rel);
    const dst = path.join(webDest, rel);
    if (!fs.existsSync(src)) {
        throw new Error(`Missing required web asset: ${rel}`);
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
}

fs.mkdirSync(assetsRoot, { recursive: true });
const extractorPath = path.join(assetsRoot, 'erp-extractor.js');
fs.writeFileSync(extractorPath, `${buildWebViewExtractorScript()}\n`, 'utf8');

const autoNavPath = path.join(assetsRoot, 'erp-auto-nav.js');
fs.writeFileSync(autoNavPath, `${buildPostLoginNavScript()}\n`, 'utf8');

console.log(`Synced ${WEB_FILES.length} web assets to ${path.relative(rootDir, webDest)}`);
console.log(`Generated ${path.relative(rootDir, extractorPath)}`);
console.log(`Generated ${path.relative(rootDir, autoNavPath)}`);
