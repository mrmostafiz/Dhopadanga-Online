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
    'Address / ঠিকানা',
    'Area / এলাকা',
    'Ward / ওয়ার্ড',
    'Union / ইউনিয়ন',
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

function parseCsvText(text: string): string[][] {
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

function mapKeyValueRow(row: Record<string, unknown>): Record<string, unknown> {
  const get = (keys: string[]) => {
    for (const k of keys) {
      for (const rowKey of Object.keys(row)) {
        if (rowKey.toLowerCase().includes(k.toLowerCase())) {
          const val = String(row[rowKey] ?? '').trim();
          if (val) return val;
        }
      }
    }
    return '';
  };

  return {
    serialNo: get(['serial', 'ক্রমিক', 'sl']),
    voterNo: get(['voter no', 'voterno', 'nid', 'ভোটার নং', 'ভোটার']),
    voterNameBn: get(['voter name (bn)', 'name_bn', 'ভোটারের নাম', 'নাম', 'name']),
    voterNameEn: get(['voter name (en)', 'name_en', 'english']),
    fatherName: get(['father', 'পিতা']),
    motherName: get(['mother', 'মাতা']),
    dateOfBirth: get(['birth', 'dob', 'জন্ম']),
    gender: get(['gender', 'লিঙ্গ', 'sex']),
    occupation: get(['occupation', 'পেশা']),
    houseAddress: get(['address', 'house', 'ঠিকানা', 'বাড়ি']),
    area: get(['area', 'এলাকা', 'village', 'গ্রাম']),
    wardNo: get(['ward', 'ওয়ার্ড']),
    unionMunicipality: get(['union', 'municipality', 'ইউনিয়ন', 'পৌরসভা']),
    upazila: get(['upazila', 'thana', 'উপজেলা']),
    district: get(['district', 'জেলা']),
  };
}

export async function parseSpreadsheetFile(
  file: File
): Promise<Array<Record<string, unknown>>> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  if (ext === 'json') {
    const text = await file.text();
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
  const headers = matrix[0].map((h) => String(h ?? '').trim());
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
