import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  normalizeBengaliText,
  normalizeDigitsToEn,
  normalizeDobFormat,
} from './security.ts';

const ai = new GoogleGenAI({
  apiKey: process.env['GEMINI_API_KEY'],
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export class GeminiOcrError extends Error {
  statusCode: number;
  retryable: boolean;

  constructor(message: string, statusCode = 500, retryable = false) {
    super(message);
    this.name = 'GeminiOcrError';
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

function parseGeminiApiError(err: unknown): {
  status: number;
  message: string;
  retryable: boolean;
} {
  const rawStatus =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  const rawMessage = err instanceof Error ? err.message : String(err);

  let parsedStatus = Number.isFinite(rawStatus) ? rawStatus : 500;
  let parsedMessage = rawMessage;

  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error?.code) parsedStatus = Number(parsed.error.code);
      if (parsed?.error?.message) parsedMessage = parsed.error.message;
    } catch {
      // keep original message
    }
  }

  const lower = `${rawMessage} ${parsedMessage}`.toLowerCase();
  const isTransient =
    parsedStatus === 503 ||
    parsedStatus === 429 ||
    parsedStatus === 502 ||
    parsedStatus === 504 ||
    parsedStatus === 500 ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('resource_exhausted') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('aborted') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed');

  if (parsedStatus === 503 || lower.includes('high demand') || lower.includes('unavailable')) {
    return {
      status: 503,
      message:
        'AI OCR service is temporarily busy due to high demand. Please wait a few seconds and try again.',
      retryable: true,
    };
  }

  if (parsedStatus === 429 || lower.includes('resource_exhausted')) {
    return {
      status: 429,
      message:
        'AI OCR rate limit reached temporarily. Please wait a moment before retrying.',
      retryable: true,
    };
  }

  if (parsedStatus === 403 || (parsedStatus === 400 && lower.includes('api key'))) {
    return {
      status: parsedStatus,
      message:
        'Gemini API key permission or configuration issue. Please check GEMINI_API_KEY in Settings > Secrets.',
      retryable: false,
    };
  }

  return {
    status: parsedStatus,
    message: parsedMessage || 'OCR extraction failed.',
    retryable: isTransient,
  };
}

function parseOcrJsonSafely(rawText: string): {
  detectedHeader?: Partial<OcrPageContext>;
  voters?: Array<Partial<OcrExtractedVoter>>;
} {
  const cleaned = (rawText ?? '{}')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();

  if (!cleaned) return { voters: [] };
  try {
    return JSON.parse(cleaned) as {
      detectedHeader?: Partial<OcrPageContext>;
      voters?: Array<Partial<OcrExtractedVoter>>;
    };
  } catch {
    // Salvage complete voter objects if a super-dense page hit output truncation
    const votersKeyIdx = cleaned.indexOf('"voters"');
    const arrayStart = votersKeyIdx !== -1 ? cleaned.indexOf('[', votersKeyIdx) : -1;
    if (arrayStart === -1) {
      throw new GeminiOcrError('OCR returned incomplete JSON. Please retry this page.', 502, true);
    }

    const salvagedVoters: Array<Partial<OcrExtractedVoter>> = [];
    let inString = false;
    let escaped = false;
    let depth = 0;
    let objStart = -1;

    for (let i = arrayStart + 1; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === '{') {
        if (depth === 0) objStart = i;
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0 && objStart !== -1) {
          try {
            salvagedVoters.push(
              JSON.parse(cleaned.slice(objStart, i + 1)) as Partial<OcrExtractedVoter>
            );
          } catch {
            // Skip malformed trailing item
          }
          objStart = -1;
        }
      }
    }

    if (salvagedVoters.length > 0) {
      return { voters: salvagedVoters };
    }
    throw new GeminiOcrError('OCR returned incomplete JSON. Please retry this page.', 502, true);
  }
}

const modelCooldownUntil: Record<string, number> = {};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripDeceasedTag(name: string): { cleanName: string; isDeceased: boolean } {
  const normalized = normalizeBengaliText(name);
  const deceasedRegex = /(\(\s*(?:মৃত|মৃঃ|স্বর্গীয়|স্বর্গীয়|late|deceased)\s*\)|(?:^|\s)(?:মৃত|মৃঃ)\s*$)/gi;
  const isDeceased = deceasedRegex.test(normalized) || /\b(?:মৃত|মৃঃ)\b/.test(normalized);
  const cleanName = normalized
    .replace(deceasedRegex, '')
    .replace(/^মৃত\s+/i, '')
    .trim();
  return { cleanName, isDeceased };
}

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
    throw new GeminiOcrError('GEMINI_API_KEY is not configured on the server.', 500, false);
  }

  const cleanBase64 = base64Data.includes(',')
    ? base64Data.split(',')[1] ?? base64Data
    : base64Data;

  const systemInstruction = `You are an expert Bengali OCR & Bangladesh Election Commission Voter Roll Specialist (ছবিসহ/ছবি ছাড়া ভোটার তালিকা).
Your task is to transcribe EVERY voter box/row on the scanned page with 100% spelling and digit accuracy.

Strict Extraction Rules:
1. Layout Awareness: Voter roll pages usually contain 2 or 3 columns of numbered voter boxes (e.g., ০১, ০২, ০৩...). Read every box completely left-to-right, top-to-bottom without skipping any box or mixing fields between adjacent boxes.
2. Exact Bengali Orthography: Preserve every juktakkhor (যুক্তবর্ণ), ref (রেফ), ja-fala, ra-fala, chandrabindu (ঁ), anusvara (ং), visarga (ঃ), and matra (e.g., মোঃ, ভুঁইয়া, ভূঁইয়া, আক্তার, চৌধুরী, পাটোয়ারী, লক্ষ্মীপুর, আহম্মদ, হোসেন, ইসলাম, রহমান, খাতুন, বেগম). Do not guess or alter names.
3. Digits & Numbers:
   - voterNo (ভোটার নং): Extract ONLY digits, converted cleanly to standard English digits (0-9). Official voter numbers are 10, 12, 13, or 17 digits. Never drop leading zeros.
   - serialNo (ক্রমিক নং): Extract the box serial number cleanly.
   - dateOfBirth (জন্ম তারিখ): Format strictly as DD/MM/YYYY using English digits (0-9).
4. Deceased Parent Detection: Look for "মৃত", "(মৃত)", or "মৃঃ" beside পিতা/স্বামী or মাতা. Set parentsStatus to "both_alive", "father_deceased", "mother_deceased", "both_deceased", or "unknown". Remove the word "(মৃত)" from fatherName/motherName itself.
5. Gender: Determine "male", "female", or "other" from the page title ("পুরুষ ভোটার"/"মহিলা ভোটার"), relation label ("পিতা" vs "স্বামী"), or contextual clues.
6. English Transliteration: Provide an accurate phonetic English spelling in voterNameEn (e.g., "Md Abdul Awal Bhuiyan").
7. Header Metadata: Extract জেলা, উপজেলা/থানা, ইউনিয়ন/পৌরসভা, ওয়ার্ড নং, ভোটার এলাকা from the page header if visible, falling back to provided context.
8. Honest Confidence & Warnings: Rate confidence 0-100. Set hasWarning=true with a clear reason if any digit or Bengali character is smudged, cropped, or uncertain, or if voterNo length is not 10/12/13/17.`;

  const promptText = `Extract all voter records from this scanned Bangladesh voter list page image in reading order.
Fallback administrative context (use when not explicitly printed on the page):
District: ${context.district || ''}
Upazila: ${context.upazila || ''}
Union/Municipality: ${context.unionMunicipality || ''}
Ward No: ${context.wardNo || ''}
Area: ${context.area || ''}
Default Gender: ${context.defaultGender || ''}`;

  const responseSchema = {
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
  };

  const modelAttempts: Array<{
    model: string;
    useLowThinking: boolean;
    retries: number;
  }> = [
    { model: 'gemini-4-hydrogen', useLowThinking: true, retries: 2 },
    { model: 'gemini-3.5-flash-lite', useLowThinking: false, retries: 5 },
  ];

  let lastParsedError: { status: number; message: string; retryable: boolean } | null = null;
  let responseText: string | undefined;
  const now = Date.now();

  for (let mIdx = 0; mIdx < modelAttempts.length; mIdx++) {
    const candidate = modelAttempts[mIdx];
    const hasNextModel = mIdx < modelAttempts.length - 1;
    if (hasNextModel && (modelCooldownUntil[candidate.model] ?? 0) > now) {
      continue;
    }

    for (let attempt = 0; attempt < candidate.retries; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: candidate.model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: mimeType || 'image/jpeg',
                  data: cleanBase64,
                },
              },
              { text: promptText },
            ],
          },
          config: {
            systemInstruction,
            temperature: 0,
            maxOutputTokens: 16384,
            abortSignal: AbortSignal.timeout(45_000),
            responseMimeType: 'application/json',
            responseSchema,
            ...(candidate.useLowThinking
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        });
        responseText = response.text;
        lastParsedError = null;
        break;
      } catch (err) {
        const rawErrMsg = err instanceof Error ? err.message : String(err);
        lastParsedError = parseGeminiApiError(err);
        if (!lastParsedError.retryable) {
          throw new GeminiOcrError(
            lastParsedError.message,
            lastParsedError.status,
            false
          );
        }
        // Fail over immediately on 429 quota/rate limits to preserve speed
        if (lastParsedError.status === 429 && hasNextModel) {
          const isDailyLimit = rawErrMsg.toLowerCase().includes('per day');
          modelCooldownUntil[candidate.model] =
            Date.now() + (isDailyLimit ? 15 * 60_000 : 120_000);
          break;
        }
        if (attempt < candidate.retries - 1) {
          const baseDelay = mIdx === 0 ? 600 : 900;
          const delayMs =
            Math.min(4500, baseDelay * Math.pow(1.7, attempt)) +
            Math.floor(Math.random() * 250);
          await sleep(delayMs);
        } else if (hasNextModel) {
          modelCooldownUntil[candidate.model] = Date.now() + 60_000;
        }
      }
    }

    if (responseText !== undefined && !lastParsedError) {
      break;
    }
  }

  if (lastParsedError || responseText === undefined) {
    throw new GeminiOcrError(
      lastParsedError?.message ||
        'AI OCR service is temporarily unavailable. Please try again shortly.',
      lastParsedError?.status || 503,
      lastParsedError?.retryable ?? true
    );
  }

  const parsed = parseOcrJsonSafely(responseText ?? '{}');

  const header = {
    district: normalizeBengaliText(parsed.detectedHeader?.district || context.district || ''),
    upazila: normalizeBengaliText(parsed.detectedHeader?.upazila || context.upazila || ''),
    unionMunicipality: normalizeBengaliText(
      parsed.detectedHeader?.unionMunicipality || context.unionMunicipality || ''
    ),
    wardNo: normalizeBengaliText(parsed.detectedHeader?.wardNo || context.wardNo || ''),
    area: normalizeBengaliText(parsed.detectedHeader?.area || context.area || ''),
  };

  const voters: OcrExtractedVoter[] = (parsed.voters ?? []).map((v, idx) => {
    const cleanVoterNo = normalizeDigitsToEn(String(v.voterNo ?? '')).replace(/[^0-9]/g, '');
    const cleanSerialNo = normalizeBengaliText(String(v.serialNo || idx + 1)).replace(/^[#.\s]+/, '');
    const cleanNameBn = normalizeBengaliText(String(v.voterNameBn || ''));
    const fatherParsed = stripDeceasedTag(String(v.fatherName || ''));
    const motherParsed = stripDeceasedTag(String(v.motherName || ''));
    const cleanDob = normalizeDobFormat(String(v.dateOfBirth || ''));

    const validLength = [10, 12, 13, 17].includes(cleanVoterNo.length);
    const validDob = !cleanDob || /^\d{2}\/\d{2}\/\d{4}$/.test(cleanDob);
    const hasWarning = Boolean(v.hasWarning) || !validLength || !cleanNameBn || !validDob;

    let warningReason = normalizeBengaliText(v.warningReason || '');
    if (!cleanNameBn && !warningReason) {
      warningReason = 'Voter name could not be read clearly';
    } else if (!validLength && !warningReason) {
      warningReason = `Voter number length (${cleanVoterNo.length}) needs review`;
    } else if (!validDob && !warningReason) {
      warningReason = 'Date of birth format needs review (DD/MM/YYYY)';
    }

    const rawGender = normalizeBengaliText(v.gender || context.defaultGender || 'male').toLowerCase();
    const gender: 'male' | 'female' | 'other' =
      rawGender.includes('female') || rawGender.includes('মহিলা') || rawGender.includes('নারী')
        ? 'female'
        : rawGender.includes('other') || rawGender.includes('অন্যান্য')
          ? 'other'
          : 'male';

    const rawParents = String(v.parentsStatus || '').toLowerCase();
    let parentsStatus: OcrExtractedVoter['parentsStatus'] =
      rawParents === 'father_deceased' ||
      rawParents === 'mother_deceased' ||
      rawParents === 'both_deceased' ||
      rawParents === 'unknown'
        ? rawParents
        : 'both_alive';

    if (fatherParsed.isDeceased && motherParsed.isDeceased) {
      parentsStatus = 'both_deceased';
    } else if (fatherParsed.isDeceased) {
      parentsStatus = parentsStatus === 'mother_deceased' ? 'both_deceased' : 'father_deceased';
    } else if (motherParsed.isDeceased) {
      parentsStatus = parentsStatus === 'father_deceased' ? 'both_deceased' : 'mother_deceased';
    }

    return {
      serialNo: cleanSerialNo || String(idx + 1),
      voterNo: cleanVoterNo || String(v.voterNo || '').trim(),
      voterNameBn: cleanNameBn,
      voterNameEn: String(v.voterNameEn || '').replace(/\s+/g, ' ').trim(),
      fatherName: fatherParsed.cleanName,
      motherName: motherParsed.cleanName,
      parentsStatus,
      dateOfBirth: cleanDob,
      gender,
      occupation: normalizeBengaliText(String(v.occupation || '')),
      houseAddress: normalizeBengaliText(String(v.houseAddress || '')),
      area: normalizeBengaliText(String(v.area || header.area || '')),
      wardNo: normalizeBengaliText(String(v.wardNo || header.wardNo || '')),
      unionMunicipality: normalizeBengaliText(
        String(v.unionMunicipality || header.unionMunicipality || '')
      ),
      upazila: normalizeBengaliText(String(v.upazila || header.upazila || '')),
      district: normalizeBengaliText(String(v.district || header.district || '')),
      confidence: Math.min(100, Math.max(0, Number(v.confidence ?? 90))),
      hasWarning,
      warningReason,
    };
  });

  return { detectedHeader: header, voters };
}
