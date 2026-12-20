/**
 * Minimal zero-dependency .xlsx (OOXML) reader that works in both
 * modern browsers (DecompressionStream) and Node.js (globalThis.DecompressionStream).
 *
 * Returns sheets with visibility state, sparse cell map, and merged cell ranges.
 */

const textDecoder = new TextDecoder('utf-8');

const XML_ENTITY_MAP = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'"
};

function decodeXmlEntities(str) {
    if (!str || str.indexOf('&') === -1) return str;
    return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity) => {
        if (entity[0] === '#') {
            const codePoint = entity[1] === 'x' || entity[1] === 'X'
                ? parseInt(entity.slice(2), 16)
                : parseInt(entity.slice(1), 10);
            return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
        }
        return Object.hasOwn(XML_ENTITY_MAP, entity) ? XML_ENTITY_MAP[entity] : match;
    });
}

function parseAttributes(attrText) {
    const attrs = {};
    const regex = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = regex.exec(attrText)) !== null) {
        attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
    }
    return attrs;
}

function getAttr(attrs, localName) {
    if (Object.hasOwn(attrs, localName)) return attrs[localName];
    for (const [key, value] of Object.entries(attrs)) {
        const colon = key.indexOf(':');
        if (colon !== -1 && key.slice(colon + 1) === localName) {
            return value;
        }
    }
    return undefined;
}

/**
 * Unescape Excel's _xHHHH_ escape sequences and normalize line endings.
 */
function normalizeExcelText(str) {
    return str
        .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\r\n?/g, '\n');
}

function extractTextRuns(xmlFragment) {
    if (!xmlFragment) return '';
    // Strip phonetic ruby hints (<rPh>...</rPh>) so they never pollute cell text.
    const cleaned = xmlFragment.replace(/<(?:[\w-]+:)?rPh\b[^>]*>[\s\S]*?<\/(?:[\w-]+:)?rPh>/g, '');
    const tRegex = /<(?:[\w-]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?t>|<(?:[\w-]+:)?t(?:\s[^>]*)?\/>/g;
    let result = '';
    let m;
    while ((m = tRegex.exec(cleaned)) !== null) {
        if (m[1] !== undefined) {
            const raw = m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
            result += decodeXmlEntities(raw);
        }
    }
    return normalizeExcelText(result);
}

export function columnLettersToIndex(letters) {
    let col = 0;
    const upper = letters.toUpperCase();
    for (let i = 0; i < upper.length; i++) {
        col = col * 26 + (upper.charCodeAt(i) - 64);
    }
    return col - 1; // 0-based
}

export function parseCellRef(ref) {
    const m = /^([A-Za-z]+)(\d+)$/.exec(ref.trim());
    if (!m) return null;
    return {
        col: columnLettersToIndex(m[1]),
        row: parseInt(m[2], 10) - 1 // 0-based
    };
}

export function parseRangeRef(ref) {
    const parts = ref.split(':');
    const start = parseCellRef(parts[0]);
    if (!start) return null;
    const end = parts[1] ? parseCellRef(parts[1]) : start;
    if (!end) return null;
    return {
        startRow: Math.min(start.row, end.row),
        endRow: Math.max(start.row, end.row),
        startCol: Math.min(start.col, end.col),
        endCol: Math.max(start.col, end.col)
    };
}

function normalizeZipPath(path) {
    const stripped = path.replace(/^\/+/, '').replace(/\\/g, '/');
    const segments = [];
    for (const part of stripped.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') segments.pop();
        else segments.push(part);
    }
    return segments.join('/');
}

function resolveZipTarget(baseFile, target) {
    if (target.startsWith('/')) {
        return normalizeZipPath(target);
    }
    const baseDir = baseFile.includes('/') ? baseFile.slice(0, baseFile.lastIndexOf('/') + 1) : '';
    return normalizeZipPath(baseDir + target);
}

function findEocdOffset(view) {
    const minOffset = Math.max(0, view.byteLength - 65557);
    for (let i = view.byteLength - 22; i >= minOffset; i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            return i;
        }
    }
    throw new Error('Not a valid .xlsx file (ZIP directory not found). Legacy .xls files must be saved as .xlsx first.');
}

async function inflateRaw(data) {
    if (typeof DecompressionStream !== 'undefined') {
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        const buffer = await new Response(stream).arrayBuffer();
        return new Uint8Array(buffer);
    }
    throw new Error('This environment does not support DecompressionStream deflate-raw.');
}

function readZipDirectory(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocdOffset = findEocdOffset(view);
    const entryCount = view.getUint16(eocdOffset + 10, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);

    const entries = new Map();
    let offset = cdOffset;
    for (let i = 0; i < entryCount; i++) {
        if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== 0x02014b50) {
            throw new Error('Corrupt ZIP central directory in .xlsx file.');
        }
        const method = view.getUint16(offset + 10, true);
        const compressedSize = view.getUint32(offset + 20, true);
        const uncompressedSize = view.getUint32(offset + 24, true);
        const nameLen = view.getUint16(offset + 28, true);
        const extraLen = view.getUint16(offset + 30, true);
        const commentLen = view.getUint16(offset + 32, true);
        const localHeaderOffset = view.getUint32(offset + 42, true);
        const name = textDecoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));

        entries.set(normalizeZipPath(name), {
            method,
            compressedSize,
            uncompressedSize,
            localHeaderOffset
        });

        offset += 46 + nameLen + extraLen + commentLen;
    }
    return { bytes, view, entries };
}

async function readZipText(zip, path) {
    const entry = zip.entries.get(normalizeZipPath(path));
    if (!entry) return null;

    const { bytes, view } = zip;
    const local = entry.localHeaderOffset;
    if (local + 30 > bytes.byteLength || view.getUint32(local, true) !== 0x04034b50) {
        throw new Error(`Corrupt local header for "${path}".`);
    }
    const localNameLen = view.getUint16(local + 26, true);
    const localExtraLen = view.getUint16(local + 28, true);
    const dataStart = local + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > bytes.byteLength) {
        throw new Error(`Truncated ZIP entry "${path}".`);
    }
    const slice = bytes.subarray(dataStart, dataEnd);

    let raw;
    if (entry.method === 0) {
        raw = slice;
    } else if (entry.method === 8) {
        raw = await inflateRaw(slice);
    } else {
        throw new Error(`Unsupported ZIP compression method (${entry.method}) in "${path}".`);
    }
    return textDecoder.decode(raw);
}

function parseSharedStrings(xml) {
    if (!xml) return [];
    const strings = [];
    const siRegex = /<(?:[\w-]+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?si>|<(?:[\w-]+:)?si(?:\s[^>]*)?\/>/g;
    let m;
    while ((m = siRegex.exec(xml)) !== null) {
        strings.push(m[1] !== undefined ? extractTextRuns(m[1]) : '');
    }
    return strings;
}

function parseRelationships(xml) {
    const rels = new Map();
    if (!xml) return rels;
    const relRegex = /<(?:[\w-]+:)?Relationship\b([^>]*?)\/?>/g;
    let m;
    while ((m = relRegex.exec(xml)) !== null) {
        const attrs = parseAttributes(m[1]);
        const id = getAttr(attrs, 'Id');
        const target = getAttr(attrs, 'Target');
        const targetMode = getAttr(attrs, 'TargetMode');
        if (id && target && targetMode !== 'External') {
            rels.set(id, target);
        }
    }
    return rels;
}

function parseWorkbookSheets(xml) {
    if (!xml) throw new Error('Missing xl/workbook.xml inside .xlsx file.');
    const sheets = [];
    const sheetRegex = /<(?:[\w-]+:)?sheet\b([^>]*?)\/?>/g;
    let m;
    while ((m = sheetRegex.exec(xml)) !== null) {
        const attrs = parseAttributes(m[1]);
        const name = getAttr(attrs, 'name');
        const state = (getAttr(attrs, 'state') || 'visible').toLowerCase();
        const rId = getAttr(attrs, 'id');
        if (name && rId) {
            sheets.push({
                name,
                state,
                hidden: state === 'hidden' || state === 'veryhidden',
                rId
            });
        }
    }
    return sheets;
}

function parseWorksheetXml(xml, sharedStrings) {
    const cells = new Map(); // key "r,c" -> string value
    const merges = [];
    let maxRow = 0;
    let maxCol = 0;

    const rowRegex = /<(?:[\w-]+:)?row\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/(?:[\w-]+:)?row>)/g;
    let rowMatch;
    let nextRowIndex = 0;
    while ((rowMatch = rowRegex.exec(xml)) !== null) {
        if (rowMatch[2] === undefined) {
            const emptyRowAttrs = parseAttributes(rowMatch[1]);
            const emptyRowNum = getAttr(emptyRowAttrs, 'r');
            nextRowIndex = emptyRowNum ? parseInt(emptyRowNum, 10) : nextRowIndex + 1;
            continue;
        }
        const rowAttrs = parseAttributes(rowMatch[1]);
        const rowNumAttr = getAttr(rowAttrs, 'r');
        const rowIdx = rowNumAttr ? parseInt(rowNumAttr, 10) - 1 : nextRowIndex;
        nextRowIndex = rowIdx + 1;

        const rowBody = rowMatch[2];
        const cellRegex = /<(?:[\w-]+:)?c\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/(?:[\w-]+:)?c>)/g;
        let cellMatch;
        let nextColIndex = 0;
        while ((cellMatch = cellRegex.exec(rowBody)) !== null) {
            const cellAttrs = parseAttributes(cellMatch[1]);
            const refAttr = getAttr(cellAttrs, 'r');
            const parsedRef = refAttr ? parseCellRef(refAttr) : null;
            const r = parsedRef ? parsedRef.row : rowIdx;
            const c = parsedRef ? parsedRef.col : nextColIndex;
            nextColIndex = c + 1;

            const body = cellMatch[2];
            if (!body) continue;

            const cellType = getAttr(cellAttrs, 't') || '';
            let value = '';

            if (cellType === 'inlineStr') {
                const isMatch = /<(?:[\w-]+:)?is(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?is>/.exec(body);
                if (isMatch) value = extractTextRuns(isMatch[1]);
            } else {
                const vMatch = /<(?:[\w-]+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?v>/.exec(body);
                if (vMatch) {
                    const rawVal = decodeXmlEntities(vMatch[1]);
                    if (cellType === 's') {
                        const idx = parseInt(rawVal, 10);
                        value = Number.isFinite(idx) && sharedStrings[idx] !== undefined
                            ? sharedStrings[idx]
                            : '';
                    } else if (cellType === 'b') {
                        value = rawVal === '1' ? 'TRUE' : 'FALSE';
                    } else if (cellType === 'e') {
                        value = '';
                    } else {
                        value = normalizeExcelText(rawVal);
                    }
                }
            }

            if (value !== '') {
                cells.set(`${r},${c}`, value);
                if (r + 1 > maxRow) maxRow = r + 1;
                if (c + 1 > maxCol) maxCol = c + 1;
            }
        }
    }

    const mergeRegex = /<(?:[\w-]+:)?mergeCell\b([^>]*?)\/?>/g;
    let mergeMatch;
    while ((mergeMatch = mergeRegex.exec(xml)) !== null) {
        const attrs = parseAttributes(mergeMatch[1]);
        const ref = getAttr(attrs, 'ref');
        const range = ref ? parseRangeRef(ref) : null;
        if (range) {
            merges.push(range);
            if (range.endRow + 1 > maxRow) maxRow = range.endRow + 1;
            if (range.endCol + 1 > maxCol) maxCol = range.endCol + 1;
        }
    }

    return { cells, merges, maxRow, maxCol };
}

/**
 * Parse an .xlsx ArrayBuffer / Uint8Array into workbook sheets.
 */
export async function readXlsxWorkbook(input) {
    const bytes = input instanceof Uint8Array
        ? input
        : input instanceof ArrayBuffer
            ? new Uint8Array(input)
            : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);

    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        throw new Error('Invalid file format. Please upload a valid .xlsx Excel workbook.');
    }

    const zip = readZipDirectory(bytes);
    const workbookXml = await readZipText(zip, 'xl/workbook.xml');
    const relsXml = await readZipText(zip, 'xl/_rels/workbook.xml.rels');
    const sharedStringsXml = await readZipText(zip, 'xl/sharedStrings.xml');

    const sharedStrings = parseSharedStrings(sharedStringsXml);
    const rels = parseRelationships(relsXml);
    const sheetDefs = parseWorkbookSheets(workbookXml);

    const sheets = [];
    for (const def of sheetDefs) {
        const target = rels.get(def.rId);
        if (!target) continue;
        const sheetPath = resolveZipTarget('xl/workbook.xml', target);
        const sheetXml = await readZipText(zip, sheetPath);
        if (!sheetXml) continue;

        const parsed = parseWorksheetXml(sheetXml, sharedStrings);
        sheets.push({
            name: def.name,
            state: def.state,
            hidden: def.hidden,
            ...parsed
        });
    }

    return { sheets };
}
