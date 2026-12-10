import { GoogleGenAI, Type } from '@google/genai';
import { normalizeDigitsToEn } from './security.ts';

const ai = new GoogleGenAI({
  apiKey: process.env['GEMINI_API_KEY'],
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export interface OcrExtractedVoter {
  serialNo: string;
  voterNo: string;
  voterNameBn: string;
  voterNameEn: string;
  fatherName: string;
  motherName: string;
  parentsStatus: 'both_alive' | 'father_deceased' | 'mother_deceased' | 'both_deceased' | 'unknown';
  dateOfBirth: string;
  gender: 'male' | 'female' | 'other';
  occupation: string;
  houseAddress: string;
  area: string;
  wardNo: string;
  unionMunicipality: string;
  upazila: string;
  district: string;
  confidence: number;
  hasWarning: boolean;
  warningReason: string;
}

export interface OcrPageContext {
  district?: string;
  upazila?: string;
  unionMunicipality?: string;
  wardNo?: string;
  area?: string;
  defaultGender?: string;
}

export async function extractBengaliVotersFromImage(
  base64Data: string,
  mimeType: string,
  context: OcrPageContext = {}
): Promise<{
  detectedHeader: {
    district: string;
    upazila: string;
    unionMunicipality: string;
    wardNo: string;
    area: string;
  };
  voters: OcrExtractedVoter[];
}> {
  if (!process.env['GEMINI_API_KEY']) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const cleanBase64 = base64Data.includes(',')
    ? base64Data.split(',')[1] ?? base64Data
    : base64Data;

  const systemInstruction = `You are a precision Bengali OCR specialist for official Bangladesh Election Commission voter list pages (ছবিসহ/ছবি ছাড়া ভোটার তালিকা).
Your job is to extract EVERY voter entry visible on this scanned page with maximum Bengali Unicode accuracy.

Rules:
1. Preserve exact Bengali spelling, matras, ref, juktakkhor (যুক্তবর্ণ), and chandrabindu (e.g., মোঃ, ভুঁইয়া, আক্তার, চৌধুরী, ইসলাম).
2. Extract voter number (ভোটার নং) as normalized 10, 13, or 17 digits (convert Bengali digits ০-৯ to standard digits OR keep exact digits clearly, and flag if digit count looks unusual).
3. Extract serial number (ক্রমিক নং) cleanly.
4. Detect if father or mother is marked deceased (e.g., "মৃত" or "(মৃত)" next to পিতা/মাতা) and set parentsStatus accordingly: "both_alive", "father_deceased", "mother_deceased", "both_deceased", or "unknown".
5. Detect gender ("male", "female", "other") from page header ("পুরুষ ভোটার"/"মহিলা ভোটার") or entry context.
6. Provide a clean English phonetic transliteration in voterNameEn so users can search in both Bangla and English.
7. Estimate confidence (0-100) honestly for each record. Set hasWarning=true and explain in warningReason if ink is smudged, digits are unclear, voterNo length is unexpected, or any required field is missing.
8. Extract header metadata (জেলা, উপজেলা/থানা, ইউনিয়ন/পৌরসভা, ওয়ার্ড নং, ভোটার এলাকা) if visible on the page, falling back to provided context.`;

  const promptText = `Extract all voter records from this Bangladesh voter list page image.
Fallback administrative context if not visible in header:
District: ${context.district || ''}
Upazila: ${context.upazila || ''}
Union/Municipality: ${context.unionMunicipality || ''}
Ward No: ${context.wardNo || ''}
Area: ${context.area || ''}
Default Gender: ${context.defaultGender || ''}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType || 'image/png',
            data: cleanBase64,
          },
        },
        { text: promptText },
      ],
    },
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          detectedHeader: {
            type: Type.OBJECT,
            properties: {
              district: { type: Type.STRING },
              upazila: { type: Type.STRING },
              unionMunicipality: { type: Type.STRING },
              wardNo: { type: Type.STRING },
              area: { type: Type.STRING },
            },
          },
          voters: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                serialNo: { type: Type.STRING },
                voterNo: { type: Type.STRING },
                voterNameBn: { type: Type.STRING },
                voterNameEn: { type: Type.STRING },
                fatherName: { type: Type.STRING },
                motherName: { type: Type.STRING },
                parentsStatus: { type: Type.STRING },
                dateOfBirth: { type: Type.STRING },
                gender: { type: Type.STRING },
                occupation: { type: Type.STRING },
                houseAddress: { type: Type.STRING },
                area: { type: Type.STRING },
                wardNo: { type: Type.STRING },
                unionMunicipality: { type: Type.STRING },
                upazila: { type: Type.STRING },
                district: { type: Type.STRING },
                confidence: { type: Type.INTEGER },
                hasWarning: { type: Type.BOOLEAN },
                warningReason: { type: Type.STRING },
              },
              required: ['voterNameBn', 'voterNo', 'serialNo'],
            },
          },
        },
      },
    },
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as {
    detectedHeader?: Partial<OcrPageContext>;
    voters?: Array<Partial<OcrExtractedVoter>>;
  };

  const header = {
    district: parsed.detectedHeader?.district || context.district || '',
    upazila: parsed.detectedHeader?.upazila || context.upazila || '',
    unionMunicipality:
      parsed.detectedHeader?.unionMunicipality || context.unionMunicipality || '',
    wardNo: parsed.detectedHeader?.wardNo || context.wardNo || '',
    area: parsed.detectedHeader?.area || context.area || '',
  };

  const voters: OcrExtractedVoter[] = (parsed.voters ?? []).map((v, idx) => {
    const cleanVoterNo = normalizeDigitsToEn(String(v.voterNo ?? '')).replace(/\s+/g, '');
    const validLength = [10, 12, 13, 17].includes(cleanVoterNo.length);
    const hasWarning = Boolean(v.hasWarning) || !validLength || !v.voterNameBn;
    let warningReason = v.warningReason || '';
    if (!validLength && !warningReason) {
      warningReason = `Voter number length (${cleanVoterNo.length}) needs review`;
    }
    const rawGender = (v.gender || context.defaultGender || 'male').toLowerCase();
    const gender: 'male' | 'female' | 'other' =
      rawGender.includes('female') || rawGender.includes('মহিলা')
        ? 'female'
        : rawGender.includes('other')
          ? 'other'
          : 'male';

    const rawParents = (v.parentsStatus || 'both_alive').toLowerCase();
    const parentsStatus: OcrExtractedVoter['parentsStatus'] =
      rawParents === 'father_deceased' ||
      rawParents === 'mother_deceased' ||
      rawParents === 'both_deceased' ||
      rawParents === 'unknown'
        ? rawParents
        : 'both_alive';

    return {
      serialNo: String(v.serialNo || idx + 1),
      voterNo: cleanVoterNo || String(v.voterNo || ''),
      voterNameBn: String(v.voterNameBn || '').trim(),
      voterNameEn: String(v.voterNameEn || '').trim(),
      fatherName: String(v.fatherName || '').trim(),
      motherName: String(v.motherName || '').trim(),
      parentsStatus,
      dateOfBirth: String(v.dateOfBirth || '').trim(),
      gender,
      occupation: String(v.occupation || '').trim(),
      houseAddress: String(v.houseAddress || '').trim(),
      area: String(v.area || header.area || '').trim(),
      wardNo: String(v.wardNo || header.wardNo || '').trim(),
      unionMunicipality: String(
        v.unionMunicipality || header.unionMunicipality || ''
      ).trim(),
      upazila: String(v.upazila || header.upazila || '').trim(),
      district: String(v.district || header.district || '').trim(),
      confidence: Math.min(100, Math.max(0, Number(v.confidence ?? 88))),
      hasWarning,
      warningReason,
    };
  });

  return { detectedHeader: header, voters };
}
