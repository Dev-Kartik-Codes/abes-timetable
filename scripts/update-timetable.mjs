#!/usr/bin/env node
/**
 * CLI wrapper around the shared zero-dependency Excel parser.
 * Usage:
 *   node scripts/update-timetable.mjs <input.xlsx> [output.json]
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { parseTimetableWorkbook } from '../lib/timetable-parser.js';

const inputArg = process.argv[2];
const outputArg = process.argv[3] || 'data/timetable.json';

if (!inputArg) {
    console.error('Usage: node scripts/update-timetable.mjs <input.xlsx> [output.json]');
    process.exit(1);
}

const inputPath = resolve(inputArg);
const outputPath = resolve(outputArg);

async function main() {
    const fileBytes = await readFile(inputPath);
    const data = await parseTimetableWorkbook(fileBytes, {
        sourceFile: basename(inputPath),
        generatedAt: new Date().toISOString()
    });

    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');

    const totalClasses = data.sections.reduce((sum, s) => sum + s.classes.length, 0);
    console.log(
        `Parsed ${data.sections.length} section(s) (${data.sections.map(s => s.id).join(', ')}), ` +
        `${totalClasses} class block(s), w.e.f. ${data.meta.effectiveFrom || 'N/A'} -> ${outputPath}`
    );
    if (data.skippedSheets.length > 0) {
        console.log(`Skipped visible non-section sheet(s): ${data.skippedSheets.join(', ')}`);
    }
}

main().catch(err => {
    console.error(`Failed to parse timetable: ${err.message}`);
    process.exit(1);
});
