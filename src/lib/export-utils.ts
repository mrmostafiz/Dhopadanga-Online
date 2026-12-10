import { readSheet as readExcelSheet } from 'read-excel-file/browser';
import writeXlsxFile, { type Row } from 'write-excel-file/browser';
import type { VoterRecord } from '../types.ts';

export async function exportVotersToExcel(
  records: VoterRecord[],
  fileName = 'authorized-voter-list.xlsx'
): Promise<void> {
  const headers = [
    'Serial No / ক্রমিক',
    'Voter No / ভোটার নং',
    'Voter Name (BN) / ভোটারের নাম',
    'Voter Name (EN)',
    "Father's Name / পিতার নাম",
    "Mother's Name / মাতার নাম",
    'Parents Status',
    'Date of Birth / জন্ম তারিখ',
    'Gender / লিঙ্গ',
    'Occupation / পেশা',
    'House / Address / ঠিকানা',
    'Area / এলাকা',
    'Ward / ওয়ার্ড',
    'Union / ইউনিয়ন',
    'Upazila / উপজেলা',
    'District / জেলা',
    'Verification Status',
  ];

  const headerRow: Row = headers.map((h) => ({
    value: h,
    fontWeight: 'bold',
  }));

  const dataRows: Row[] = records.map((r) => [
    { type: String, value: r.serialNo || '' },
    { type: String, value: r.voterNo || '' },
    { type: String, value: r.voterNameBn || '' },
    { type: String, value: r.voterNameEn || '' },
    { type: String, value: r.fatherName || '' },
    { type: String, value: r.motherName || '' },
    { type: String, value: r.parentsStatus || '' },
    { type: String, value: r.dateOfBirth || '' },
    { type: String, value: r.gender || '' },
    { type: String, value: r.occupation || '' },
    { type: String, value: r.houseAddress || '' },
    { type: String, value: r.area || '' },
    { type: String, value: r.wardNo || '' },
    { type: String, value: r.unionMunicipality || '' },
    { type: String, value: r.upazila || '' },
    { type: String, value: r.district || '' },
    { type: String, value: r.verificationStatus || '' },
  ]);

  await writeXlsxFile([headerRow, ...dataRows], {
    sheet: 'Authorized Voters',
  }).toFile(fileName);
}

function parseCsvText(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

function normalizeCellText(val: unknown): string {
  return String(val ?? '')
    .replace(/[\u200B\uFEFF]/g, '')
    .replace(/\u09C7\u09BE/g, '\u09CB')
    .replace(/\u09C7\u09D7/g, '\u09CC')
    .normalize('NFC')
    .trim();
}

function mapKeyValueRow(row: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(row).map(([rawKey, val]) => ({
    keyLower: rawKey.normalize('NFC').toLowerCase().trim(),
    val: normalizeCellText(val),
  }));

  const get = (
    exactKeys: string[],
    partialKeys: string[] = [],
    excludeKeys: string[] = []
  ) => {
    for (const exact of exactKeys) {
      const target = exact.normalize('NFC').toLowerCase();
      const hit = entries.find((e) => e.keyLower === target && e.val);
      if (hit) return hit.val;
    }
    for (const partial of partialKeys) {
      const target = partial.normalize('NFC').toLowerCase();
      const hit = entries.find(
        (e) =>
          e.val &&
          e.keyLower.includes(target) &&
          !excludeKeys.some((ex) => e.keyLower.includes(ex.toLowerCase()))
      );
      if (hit) return hit.val;
    }
    return '';
  };

  return {
    serialNo: get(
      ['serialno', 'serial_no', 'sl', 'সিরিয়াল', 'ক্রমিক'],
      ['serial', 'ক্রমিক', 'সিরিয়াল']
    ),
    voterNo: get(
      ['voterno', 'voter_no', 'nid', 'ভোটার নং', 'ভোটার নম্বর'],
      ['voter no', 'voterno', 'nid', 'ভোটার নং', 'ভোটার নম্বর']
    ),
    voterNameBn: get(
      ['voternamebn', 'voter_name_bn', 'name_bn', 'ভোটারের নাম', 'নাম', 'name'],
      ['voter name (bn)', 'voter name', 'ভোটারের নাম', 'name'],
      ['father', 'mother', 'spouse', 'english', 'name_en', 'voternameen', 'পিতা', 'মাতা', 'স্বামী', 'স্ত্রী']
    ),
    voterNameEn: get(
      ['voternameen', 'voter_name_en', 'name_en', 'voter name (en)'],
      ['voter name (en)', 'name_en', 'english']
    ),
    fatherName: get(
      ['fathername', 'father_name', 'পিতার নাম'],
      ['father', 'পিতা']
    ),
    motherName: get(
      ['mothername', 'mother_name', 'মাতার নাম'],
      ['mother', 'মাতা']
    ),
    parentsStatus: get(['parentsstatus', 'parents_status'], ['parents status', 'বাবা-মা']),
    dateOfBirth: get(
      ['dateofbirth', 'date_of_birth', 'dob', 'জন্ম তারিখ'],
      ['birth', 'dob', 'জন্ম']
    ),
    gender: get(['gender', 'লিঙ্গ', 'sex'], ['gender', 'লিঙ্গ', 'sex']),
    occupation: get(['occupation', 'পেশা'], ['occupation', 'পেশা']),
    houseAddress: get(
      ['houseaddress', 'house_address', 'address', 'ঠিকানা'],
      ['address', 'house', 'ঠিকানা', 'বাড়ি', 'বাড়ী']
    ),
    area: get(['area', 'এলাকা', 'গ্রাম'], ['area', 'এলাকা', 'village', 'গ্রাম']),
    wardNo: get(['wardno', 'ward_no', 'ward', 'ওয়ার্ড'], ['ward', 'ওয়ার্ড']),
    unionMunicipality: get(
      ['unionmunicipality', 'union_municipality', 'union', 'ইউনিয়ন'],
      ['union', 'municipality', 'ইউনিয়ন', 'পৌরসভা']
    ),
    upazila: get(['upazila', 'thana', 'উপজেলা'], ['upazila', 'thana', 'উপজেলা']),
    district: get(['district', 'জেলা'], ['district', 'জেলা']),
  };
}

export async function parseSpreadsheetFile(
  file: File
): Promise<Array<Record<string, unknown>>> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  if (ext === 'json') {
    const text = (await file.text()).replace(/^\uFEFF/, '');
    const parsed = JSON.parse(text);
    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.records)
        ? parsed.records
        : [];
    return arr.map((item: Record<string, unknown>) => mapKeyValueRow(item));
  }

  let matrix: unknown[][] = [];
  if (ext === 'csv') {
    const text = await file.text();
    matrix = parseCsvText(text);
  } else {
    matrix = await readExcelSheet(file);
  }

  if (matrix.length < 2) return [];
  const headers = matrix[0].map((h) => normalizeCellText(h));
  const objects: Array<Record<string, unknown>> = [];

  for (let i = 1; i < matrix.length; i++) {
    const cells = matrix[i];
    const obj: Record<string, unknown> = {};
    headers.forEach((header, idx) => {
      if (header) obj[header] = cells[idx] ?? '';
    });
    objects.push(mapKeyValueRow(obj));
  }

  return objects;
}
