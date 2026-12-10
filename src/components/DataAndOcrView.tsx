import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  HardDriveDownload,
  RefreshCw,
  Save,
  ScanText,
  Upload,
} from 'lucide-react';
import { toDisplayDigits, TRANSLATIONS } from '../i18n.ts';
import { apiFetch } from '../lib/api.ts';
import { exportVotersToExcel, parseSpreadsheetFile } from '../lib/export-utils.ts';
import type {
  AppLanguage,
  AuthUser,
  DatasetInfo,
  OcrDraftItem,
  OcrJobItem,
  VoterRecord,
} from '../types.ts';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const MAX_OCR_IMAGE_DIMENSION = 2000;
// Keep each encoded page JPEG under ~2.4 MB binary (~3.2M base64 chars) for fast proxy upload
const MAX_OCR_BASE64_CHARS = 3_200_000;
const MAX_CACHED_PREVIEWS = 12;
const IMPORT_CHUNK_SIZE = 1000;

interface OcrPageTask {
  pageNumber: number;
  getPayload: () => Promise<{ dataUrl: string; mimeType: string }>;
}

function encodeCompactJpeg(canvas: HTMLCanvasElement): string {
  const qualities = [0.85, 0.74, 0.64];
  let best = '';
  for (const q of qualities) {
    best = canvas.toDataURL('image/jpeg', q);
    if (best.length <= MAX_OCR_BASE64_CHARS) {
      return best;
    }
  }

  // Downscale slightly if a dense high-DPI scan is still oversized
  const maxDim = Math.max(canvas.width, canvas.height, 1);
  if (maxDim > 1550) {
    const scale = 1550 / maxDim;
    const scaled = document.createElement('canvas');
    scaled.width = Math.max(1, Math.round(canvas.width * scale));
    scaled.height = Math.max(1, Math.round(canvas.height * scale));
    const sctx = scaled.getContext('2d');
    if (sctx) {
      sctx.fillStyle = '#ffffff';
      sctx.fillRect(0, 0, scaled.width, scaled.height);
      sctx.drawImage(canvas, 0, 0, scaled.width, scaled.height);
      best = scaled.toDataURL('image/jpeg', 0.74);
    }
    scaled.width = 0;
    scaled.height = 0;
  }

  return best;
}

async function renderPdfPageToJpeg(page: pdfjsLib.PDFPageProxy): Promise<string> {
  const baseViewport = page.getViewport({ scale: 1 });
  const maxBaseSide = Math.max(baseViewport.width, baseViewport.height, 1);
  const targetScale = Math.min(2.0, Math.max(1.5, MAX_OCR_IMAGE_DIMENSION / maxBaseSide));
  const viewport = page.getViewport({ scale: targetScale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    // Fill solid white background so transparent PDFs never render black in JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    return encodeCompactJpeg(canvas);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function normalizeImageFileToJpeg(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  const objectUrl = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = objectUrl;
    });
    const maxSide = Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
    const scale = maxSide > MAX_OCR_IMAGE_DIMENSION ? MAX_OCR_IMAGE_DIMENSION / maxSide : 1;
    const width = Math.max(1, Math.round((img.naturalWidth || 800) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 800) * scale));

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return {
      dataUrl: encodeCompactJpeg(canvas),
      mimeType: 'image/jpeg',
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    URL.revokeObjectURL(objectUrl);
  }
}

interface ImportBatchInfo {
  id: number;
  fileName: string;
  format: string;
  totalRows: number;
  insertedRows: number;
  duplicateRows: number;
  errorRows: number;
  errorReportJson: Array<{ row: number; reason: string }> | null;
  createdAt: string;
}

export const DataAndOcrView: React.FC<{
  lang: AppLanguage;
  user: AuthUser;
  onDataMutated: () => void;
}> = ({ lang, user, onDataMutated }) => {
  const t = TRANSLATIONS[lang];
  const isAdmin = user.role === 'admin' || user.permissions.canManageUsers;
  const [subTab, setSubTab] = useState<'ocr' | 'import' | 'datasets'>('ocr');

  // OCR state
  const [jobs, setJobs] = useState<OcrJobItem[]>([]);
  const [activeJob, setActiveJob] = useState<OcrJobItem | null>(null);
  const [drafts, setDrafts] = useState<OcrDraftItem[]>([]);
  const [pagePreviews, setPagePreviews] = useState<Record<number, string>>({});
  const [selectedPagePreview, setSelectedPagePreview] = useState<number>(1);
  const [draftFilter, setDraftFilter] = useState<'all' | 'warnings' | 'pending'>('all');
  const [ocrProgress, setOcrProgress] = useState<{
    running: boolean;
    current: number;
    total: number;
    statusText: string;
  }>({ running: false, current: 0, total: 0, statusText: '' });
  const [ocrContext, setOcrContext] = useState({
    datasetName: '',
    sourceAuthority: 'Bangladesh Election Commission — Authorized Ward Roll',
    district: 'লক্ষ্মীপুর',
    upazila: 'লক্ষ্মীপুর সদর',
    unionMunicipality: 'লাহারকান্দি ইউনিয়ন',
    wardNo: '৩',
    area: 'হাবিবপুর',
    defaultGender: 'male',
  });
  const [committing, setCommitting] = useState(false);
  const [verifyingAll, setVerifyingAll] = useState(false);

  // Import state
  const [previewRows, setPreviewRows] = useState<Array<Record<string, unknown>>>([]);
  const [importFileName, setImportFileName] = useState('');
  const [importFormat, setImportFormat] = useState('csv');
  const [importDatasetName, setImportDatasetName] = useState('');
  const [importing, setImporting] = useState(false);
  const [importProgressText, setImportProgressText] = useState('');
  const [importResult, setImportResult] = useState<ImportBatchInfo | null>(null);

  // Datasets state
  const [datasets, setDatasets] = useState<DatasetInfo[]>([]);
  const [batches, setBatches] = useState<ImportBatchInfo[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [totalTaskPages, setTotalTaskPages] = useState(0);
  const activePdfTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null);
  const pageTasksMapRef = useRef<Record<number, OcrPageTask>>({});
  const [pendingRetryBatch, setPendingRetryBatch] = useState<{
    jobId: number;
    pages: OcrPageTask[];
    startIdx: number;
  } | null>(null);

  const loadJobsAndDatasets = async () => {
    try {
      const [jobsRes, dsRes] = await Promise.all([
        apiFetch<{ jobs: OcrJobItem[] }>('/api/ocr/jobs'),
        apiFetch<{ datasets: DatasetInfo[]; batches: ImportBatchInfo[] }>('/api/datasets'),
      ]);
      setJobs(jobsRes.jobs);
      setDatasets(dsRes.datasets);
      setBatches(dsRes.batches);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load data.');
    }
  };

  useEffect(() => {
    loadJobsAndDatasets();
    return () => {
      if (activePdfTaskRef.current) {
        activePdfTaskRef.current.destroy().catch(() => {});
        activePdfTaskRef.current = null;
      }
    };
  }, []);

  const loadJobDrafts = async (jobId: number) => {
    setError('');
    if (activeJob?.id !== jobId) {
      setPagePreviews({});
      setTotalTaskPages(0);
      pageTasksMapRef.current = {};
      setPendingRetryBatch(null);
    }
    try {
      const res = await apiFetch<{ job: OcrJobItem; drafts?: OcrDraftItem[] }>(
        `/api/ocr/jobs/${jobId}/drafts`
      );
      if (res?.job) setActiveJob(res.job);
      setDrafts(Array.isArray(res?.drafts) ? res.drafts : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load OCR drafts.');
    }
  };

  const cachePagePreview = (pageNumber: number, dataUrl: string) => {
    if (!dataUrl) return;
    setPagePreviews((prev) => {
      const next: Record<number, string> = { ...prev, [pageNumber]: dataUrl };
      const keys = Object.keys(next).map(Number);
      if (keys.length > MAX_CACHED_PREVIEWS) {
        keys.sort((a, b) => a - b);
        for (const k of keys.slice(0, keys.length - MAX_CACHED_PREVIEWS)) {
          if (k !== selectedPagePreview && k !== pageNumber) {
            delete next[k];
          }
        }
      }
      return next;
    });
  };

  const handleSelectPagePreview = async (pageNum: number) => {
    setSelectedPagePreview(pageNum);
    if (!pagePreviews[pageNum] && pageTasksMapRef.current[pageNum]) {
      try {
        const rendered = await pageTasksMapRef.current[pageNum].getPayload();
        if (rendered.dataUrl) {
          cachePagePreview(pageNum, rendered.dataUrl);
        }
      } catch {
        // Ignore transient preview render failure
      }
    }
  };

  const extractSinglePageWithRetry = async (
    jobId: number,
    pg: OcrPageTask
  ) => {
    const payload = await pg.getPayload();
    if (!payload.dataUrl) {
      throw new Error(
        lang === 'bn'
          ? `পৃষ্ঠা ${toDisplayDigits(pg.pageNumber, lang)} রেন্ডার করা যায়নি।`
          : `Could not render page ${pg.pageNumber}.`
      );
    }
    cachePagePreview(pg.pageNumber, payload.dataUrl);

    for (let clientTry = 0; clientTry < 3; clientTry++) {
      try {
        return await apiFetch<{
          job: OcrJobItem;
          drafts: OcrDraftItem[];
        }>(`/api/ocr/jobs/${jobId}/extract-page`, {
          method: 'POST',
          body: JSON.stringify({
            pageNumber: pg.pageNumber,
            imageBase64: payload.dataUrl,
            mimeType: payload.mimeType,
            context: ocrContext,
          }),
        });
      } catch (pageErr) {
        const msg = pageErr instanceof Error ? pageErr.message.toLowerCase() : '';
        const errRetryable =
          typeof pageErr === 'object' &&
          pageErr !== null &&
          'retryable' in pageErr &&
          Boolean((pageErr as { retryable?: boolean }).retryable);
        const isTransient =
          errRetryable ||
          msg.includes('503') ||
          msg.includes('502') ||
          msg.includes('504') ||
          msg.includes('429') ||
          msg.includes('high demand') ||
          msg.includes('temporarily busy') ||
          msg.includes('unavailable') ||
          msg.includes('rate limit') ||
          msg.includes('unexpected response') ||
          msg.includes('html response') ||
          msg.includes('failed to fetch') ||
          msg.includes('network') ||
          msg.includes('timeout') ||
          msg.includes('aborted');
        if (isTransient && clientTry < 2) {
          await new Promise((r) => setTimeout(r, 1500 * (clientTry + 1)));
          continue;
        }
        throw pageErr;
      }
    }
    throw new Error('OCR page extraction failed.');
  };

  const mergeSortedDrafts = (prev: OcrDraftItem[], incoming: OcrDraftItem[]): OcrDraftItem[] => {
    if (incoming.length === 0) return prev;
    const byId = new Map<number, OcrDraftItem>();
    for (const d of prev) byId.set(d.id, d);
    for (const d of incoming) byId.set(d.id, d);
    return Array.from(byId.values()).sort(
      (a, b) => a.pageNumber - b.pageNumber || a.id - b.id
    );
  };

  const runPageExtractionSequence = async (
    jobId: number,
    pageTasks: OcrPageTask[],
    startIdx = 0
  ) => {
    setPendingRetryBatch(null);
    setError('');
    if (startIdx >= pageTasks.length) return;

    let completedCount = startIdx;
    const updateProgress = (labelPageNumber: number) => {
      setOcrProgress({
        running: true,
        current: Math.min(pageTasks.length, completedCount + 1),
        total: pageTasks.length,
        statusText:
          lang === 'bn'
            ? `পৃষ্ঠা ${toDisplayDigits(labelPageNumber, lang)}/${toDisplayDigits(pageTasks.length, lang)} থেকে বাংলা ওসিআর এক্সট্রাক্ট হচ্ছে...`
            : `Extracting Bengali voter records from page ${labelPageNumber}/${pageTasks.length}...`,
      });
    };

    // Probe the first pending page sequentially so any rate-limit cooldown triggers once cleanly
    const firstPage = pageTasks[startIdx];
    updateProgress(firstPage.pageNumber);
    try {
      const firstRes = await extractSinglePageWithRetry(jobId, firstPage);
      if (firstRes.job) setActiveJob(firstRes.job);
      const firstDrafts = Array.isArray(firstRes.drafts) ? firstRes.drafts : [];
      setDrafts((prev) => mergeSortedDrafts(prev, firstDrafts));
      completedCount += 1;
    } catch (err) {
      setPendingRetryBatch({ jobId, pages: pageTasks, startIdx });
      throw err;
    }

    // Extract remaining pages concurrently (2 workers) for fast throughput & bounded RAM
    const remaining = pageTasks.slice(startIdx + 1);
    if (remaining.length > 0) {
      let nextCursor = 0;
      let firstErrorIdx = -1;
      let firstError: unknown = null;

      const worker = async () => {
        while (nextCursor < remaining.length && firstError === null) {
          const localIdx = nextCursor++;
          const globalIdx = startIdx + 1 + localIdx;
          const pg = remaining[localIdx];
          updateProgress(pg.pageNumber);
          try {
            const res = await extractSinglePageWithRetry(jobId, pg);
            if (res.job) setActiveJob(res.job);
            const newDrafts = Array.isArray(res.drafts) ? res.drafts : [];
            setDrafts((prev) => mergeSortedDrafts(prev, newDrafts));
            completedCount += 1;
          } catch (err) {
            if (firstError === null) {
              firstError = err;
              firstErrorIdx = globalIdx;
            } else {
              firstErrorIdx = Math.min(firstErrorIdx, globalIdx);
            }
            break;
          }
        }
      };

      const concurrency = Math.min(2, remaining.length);
      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      if (firstError !== null) {
        setPendingRetryBatch({
          jobId,
          pages: pageTasks,
          startIdx: firstErrorIdx >= 0 ? firstErrorIdx : startIdx + 1,
        });
        throw firstError;
      }
    }

    setPendingRetryBatch(null);
    setNotice(
      lang === 'bn'
        ? 'পিডিএফ থেকে বাংলা তথ্য এক্সট্রাকশন সম্পন্ন হয়েছে। নিচে ভুল থাকলে সংশোধন করে ডেটাবেসে সংরক্ষণ করুন।'
        : 'Bengali PDF OCR extraction complete. Review warnings, correct any fields, and commit to PostgreSQL.'
    );
    loadJobsAndDatasets();
  };

  const handleOcrError = (err: unknown) => {
    const rawMsg = err instanceof Error ? err.message : 'PDF OCR extraction failed.';
    const lower = rawMsg.toLowerCase();
    const isBusyOrProxy =
      lower.includes('503') ||
      lower.includes('502') ||
      lower.includes('504') ||
      lower.includes('high demand') ||
      lower.includes('temporarily busy') ||
      lower.includes('unavailable') ||
      lower.includes('unexpected response') ||
      lower.includes('html response') ||
      lower.includes('timeout') ||
      lower.includes('aborted');
    if (isBusyOrProxy) {
      setError(
        lang === 'bn'
          ? 'সার্ভারের সাময়িক চাপ বা সংযোগ বিঘ্নের কারণে এই পৃষ্ঠার অনুরোধটি সম্পন্ন হয়নি। যে পৃষ্ঠায় থেমেছে সেখান থেকেই চালিয়ে নিতে "পুনরায় চেষ্টা করুন" চাপুন।'
          : 'Temporary server load or connection interruption prevented completing this page. Click Retry to resume seamlessly from this page.'
      );
    } else {
      setError(rawMsg);
    }
    loadJobsAndDatasets();
  };

  const handleRetryPendingBatch = async () => {
    if (!pendingRetryBatch) return;
    const batch = pendingRetryBatch;
    try {
      await runPageExtractionSequence(batch.jobId, batch.pages, batch.startIdx);
    } catch (err) {
      handleOcrError(err);
    } finally {
      setOcrProgress({ running: false, current: 0, total: 0, statusText: '' });
    }
  };

  const handlePdfOrImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setError('');
    setNotice('');
    setPendingRetryBatch(null);

    const fileList = Array.from(files);
    const firstFile = fileList[0];
    const isPdf =
      firstFile.type === 'application/pdf' ||
      firstFile.name.toLowerCase().endsWith('.pdf');

    try {
      if (activePdfTaskRef.current) {
        await activePdfTaskRef.current.destroy().catch(() => {});
        activePdfTaskRef.current = null;
      }

      const pageTasks: OcrPageTask[] = [];
      let firstPreviewUrl = '';

      if (isPdf) {
        setOcrProgress({
          running: true,
          current: 0,
          total: 1,
          statusText:
            lang === 'bn' ? 'PDF ফাইল পড়া হচ্ছে...' : 'Reading PDF document...',
        });
        const buf = await firstFile.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
        activePdfTaskRef.current = loadingTask;
        const pdf = await loadingTask.promise;

        for (let p = 1; p <= pdf.numPages; p++) {
          pageTasks.push({
            pageNumber: p,
            getPayload: async () => {
              const page = await pdf.getPage(p);
              try {
                const dataUrl = await renderPdfPageToJpeg(page);
                return { dataUrl, mimeType: 'image/jpeg' };
              } finally {
                try {
                  page.cleanup();
                } catch {
                  // ignore cleanup errors
                }
              }
            },
          });
        }

        if (pageTasks.length > 0) {
          const firstRendered = await pageTasks[0].getPayload();
          firstPreviewUrl = firstRendered.dataUrl;
        }
      } else {
        setOcrProgress({
          running: true,
          current: 0,
          total: fileList.length,
          statusText:
            lang === 'bn' ? 'ছবি অপ্টিমাইজ করা হচ্ছে...' : 'Preparing uploaded images...',
        });
        fileList.forEach((file, idx) => {
          pageTasks.push({
            pageNumber: idx + 1,
            getPayload: () => normalizeImageFileToJpeg(file),
          });
        });
        if (pageTasks.length > 0) {
          const firstRendered = await pageTasks[0].getPayload();
          firstPreviewUrl = firstRendered.dataUrl;
        }
      }

      if (pageTasks.length === 0) {
        throw new Error(
          lang === 'bn'
            ? 'কোনো পৃষ্ঠা বা ছবি পড়া যায়নি।'
            : 'No readable PDF pages or images were found.'
        );
      }

      const taskMap: Record<number, OcrPageTask> = {};
      for (const task of pageTasks) {
        taskMap[task.pageNumber] = task;
      }
      pageTasksMapRef.current = taskMap;
      setTotalTaskPages(pageTasks.length);
      setPagePreviews(firstPreviewUrl ? { 1: firstPreviewUrl } : {});
      setSelectedPagePreview(1);

      const created = await apiFetch<{ job: OcrJobItem }>('/api/ocr/jobs', {
        method: 'POST',
        body: JSON.stringify({
          fileName: firstFile.name,
          totalPages: pageTasks.length,
          datasetName: ocrContext.datasetName || firstFile.name.replace(/\.[^.]+$/, ''),
          sourceAuthority: ocrContext.sourceAuthority,
          district: ocrContext.district,
          upazila: ocrContext.upazila,
          unionMunicipality: ocrContext.unionMunicipality,
          wardNo: ocrContext.wardNo,
          area: ocrContext.area,
        }),
      });

      setActiveJob(created.job);
      setDrafts([]);

      await runPageExtractionSequence(created.job.id, pageTasks, 0);
    } catch (err) {
      handleOcrError(err);
    } finally {
      e.target.value = '';
      setOcrProgress({ running: false, current: 0, total: 0, statusText: '' });
    }
  };

  const handleUpdateDraft = async (
    draft: OcrDraftItem,
    patch: Partial<OcrDraftItem>
  ) => {
    setError('');
    try {
      const res = await apiFetch<{ draft: OcrDraftItem }>(
        `/api/ocr/drafts/${draft.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      setDrafts((prev) => prev.map((d) => (d.id === draft.id ? res.draft : d)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update draft.');
    }
  };

  const handleVerifyAll = async () => {
    if (!activeJob) return;
    setVerifyingAll(true);
    setError('');
    try {
      await apiFetch(`/api/ocr/jobs/${activeJob.id}/verify-all`, {
        method: 'POST',
      });
      setDrafts((prev) =>
        prev.map((d) =>
          d.reviewStatus === 'committed'
            ? d
            : { ...d, hasWarning: false, reviewStatus: 'approved' }
        )
      );
      setNotice(
        lang === 'bn'
          ? 'সব খসড়া রেকর্ড যাচাইকৃত হিসেবে চিহ্নিত হয়েছে।'
          : 'All draft records marked as verified.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk verify failed.');
    } finally {
      setVerifyingAll(false);
    }
  };

  const handleCommitJob = async () => {
    if (!activeJob) return;
    setCommitting(true);
    setError('');
    try {
      const res = await apiFetch<{ committed: number; duplicates: number }>(
        `/api/ocr/jobs/${activeJob.id}/commit`,
        { method: 'POST' }
      );
      setNotice(
        lang === 'bn'
          ? `${toDisplayDigits(res.committed, lang)} টি যাচাইকৃত রেকর্ড ডেটাবেসে সংরক্ষিত হয়েছে (${toDisplayDigits(res.duplicates, lang)} টি ডুপ্লিকেট বাদ দেওয়া হয়েছে)।`
          : `Committed ${res.committed} verified records to PostgreSQL (${res.duplicates} duplicates skipped).`
      );
      await loadJobDrafts(activeJob.id);
      await loadJobsAndDatasets();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Commit failed.');
    } finally {
      setCommitting(false);
    }
  };

  const handleExportDraftsExcel = () => {
    const mapped: VoterRecord[] = drafts.map((d) => ({
      id: d.id,
      datasetId: activeJob?.datasetId ?? null,
      serialNo: d.serialNo || '',
      serialNum: Number(d.serialNo || 0),
      voterNo: d.voterNo || '',
      voterNameBn: d.voterNameBn,
      voterNameEn: d.voterNameEn,
      fatherName: d.fatherName,
      motherName: d.motherName,
      spouseName: null,
      parentsStatus: d.parentsStatus || 'both_alive',
      dateOfBirth: d.dateOfBirth,
      age: null,
      gender: d.gender || 'male',
      occupation: d.occupation,
      houseAddress: d.houseAddress,
      area: d.area || '',
      wardNo: d.wardNo || '',
      unionMunicipality: d.unionMunicipality || '',
      upazila: d.upazila || '',
      district: d.district || '',
      division: null,
      sourceType: 'ocr_pdf',
      ocrConfidence: d.confidence,
      verificationStatus: d.reviewStatus,
      notes: d.warningReason,
      createdAt: new Date().toISOString(),
    }));
    exportVotersToExcel(mapped, `ocr-review-${activeJob?.id || 'drafts'}.xlsx`);
  };

  const handleSpreadsheetSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setImportResult(null);
    try {
      const parsed = await parseSpreadsheetFile(file);
      setPreviewRows(parsed);
      setImportFileName(file.name);
      const ext = file.name.split('.').pop()?.toLowerCase() || 'csv';
      setImportFormat(ext === 'xlsx' || ext === 'xls' ? 'excel' : ext);
      setImportDatasetName(file.name.replace(/\.[^.]+$/, ''));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not parse file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleRunImport = async () => {
    if (previewRows.length === 0) return;
    setImporting(true);
    setImportProgressText('');
    setError('');
    try {
      let datasetId = 0;
      let totalInserted = 0;
      let totalDuplicates = 0;
      let totalErrors = 0;
      const combinedErrors: Array<{ row: number; reason: string }> = [];
      let lastBatch: ImportBatchInfo | null = null;
      const totalChunks = Math.ceil(previewRows.length / IMPORT_CHUNK_SIZE);

      for (let i = 0; i < previewRows.length; i += IMPORT_CHUNK_SIZE) {
        const chunkIdx = Math.floor(i / IMPORT_CHUNK_SIZE) + 1;
        setImportProgressText(
          lang === 'bn'
            ? `ব্যাচ ${toDisplayDigits(chunkIdx, lang)}/${toDisplayDigits(totalChunks, lang)} ইমপোর্ট হচ্ছে...`
            : `Importing chunk ${chunkIdx}/${totalChunks}...`
        );
        const chunkRows = previewRows.slice(i, i + IMPORT_CHUNK_SIZE);
        const res = await apiFetch<{
          batch: ImportBatchInfo & { datasetId?: number | null };
        }>('/api/import/batch', {
          method: 'POST',
          body: JSON.stringify({
            fileName: importFileName,
            format: importFormat,
            datasetName: importDatasetName || importFileName,
            ...(datasetId > 0 ? { datasetId } : {}),
            rows: chunkRows,
          }),
        });
        if (!datasetId && res.batch?.datasetId) {
          datasetId = Number(res.batch.datasetId);
        }
        lastBatch = res.batch;
        totalInserted += Number(res.batch?.insertedRows || 0);
        totalDuplicates += Number(res.batch?.duplicateRows || 0);
        totalErrors += Number(res.batch?.errorRows || 0);
        if (Array.isArray(res.batch?.errorReportJson)) {
          for (const errItem of res.batch.errorReportJson) {
            if (combinedErrors.length < 50) {
              combinedErrors.push({
                row: errItem.row + i,
                reason: errItem.reason,
              });
            }
          }
        }
      }

      if (lastBatch) {
        setImportResult({
          ...lastBatch,
          totalRows: previewRows.length,
          insertedRows: totalInserted,
          duplicateRows: totalDuplicates,
          errorRows: totalErrors,
          errorReportJson: combinedErrors,
        });
      }
      setPreviewRows([]);
      await loadJobsAndDatasets();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch import failed.');
    } finally {
      setImporting(false);
      setImportProgressText('');
    }
  };

  const handleToggleDatasetField = async (
    ds: DatasetInfo,
    patch: Partial<DatasetInfo>
  ) => {
    setError('');
    try {
      await apiFetch(`/api/datasets/${ds.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await loadJobsAndDatasets();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update dataset.');
    }
  };

  const handleBackupDataset = async (ds: DatasetInfo) => {
    setError('');
    try {
      const data = await apiFetch<Record<string, unknown>>(
        `/api/datasets/${ds.id}/backup`,
        { method: 'POST' }
      );
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dataset-${ds.id}-backup-${ds.version}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dataset backup failed.');
    }
  };

  const filteredDrafts = drafts.filter((d) => {
    if (draftFilter === 'warnings') return d.hasWarning;
    if (draftFilter === 'pending') return d.reviewStatus === 'pending';
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            {lang === 'bn'
              ? 'ডেটা ম্যানেজমেন্ট ও বাংলা পিডিএফ OCR'
              : 'Data Management & Bengali PDF OCR'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {lang === 'bn'
              ? 'ছবি-আকারের বাংলা ভোটার লিস্ট PDF থেকে স্বয়ংক্রিয় তথ্য এক্সট্রাক্ট, যাচাই, সংশোধন, এক্সেল/CSV ইমপোর্ট ও ব্যাকআপ'
              : 'Extract scanned Bengali voter list PDFs with AI OCR, verify & correct errors side-by-side, and import CSV/Excel/JSON'}
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setSubTab('ocr')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer ${
              subTab === 'ocr'
                ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-400'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <ScanText className="h-3.5 w-3.5" />
            <span>{lang === 'bn' ? 'PDF বাংলা OCR' : 'PDF Bengali OCR'}</span>
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setSubTab('import')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer ${
                  subTab === 'import'
                    ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>{lang === 'bn' ? 'CSV/Excel ইমপোর্ট' : 'CSV / Excel'}</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('datasets')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer ${
                  subTab === 'datasets'
                    ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Database className="h-3.5 w-3.5" />
                <span>{lang === 'bn' ? 'তালিকা ও ব্যাকআপ' : 'Datasets & Backup'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          <span>{error}</span>
          {pendingRetryBatch && !ocrProgress.running && (
            <button
              type="button"
              onClick={handleRetryPendingBatch}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 cursor-pointer shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{lang === 'bn' ? 'পুনরায় চেষ্টা করুন' : 'Retry Remaining Pages'}</span>
            </button>
          )}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-3.5 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
          {notice}
        </div>
      )}

      {subTab === 'ocr' && (
        <div className="space-y-5">
          {/* Upload & Context Panel */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {lang === 'bn'
                ? '১. স্ক্যান করা ভোটার তালিকা PDF বা ছবি আপলোড করুন'
                : '1. Upload Scanned Voter List PDF or Page Images'}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-600 dark:text-slate-300">
                  {t.search.district}
                </label>
                <input
                  type="text"
                  value={ocrContext.district}
                  onChange={(e) =>
                    setOcrContext({ ...ocrContext, district: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-600 dark:text-slate-300">
                  {t.search.upazila}
                </label>
                <input
                  type="text"
                  value={ocrContext.upazila}
                  onChange={(e) =>
                    setOcrContext({ ...ocrContext, upazila: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-600 dark:text-slate-300">
                  {t.search.union}
                </label>
                <input
                  type="text"
                  value={ocrContext.unionMunicipality}
                  onChange={(e) =>
                    setOcrContext({
                      ...ocrContext,
                      unionMunicipality: e.target.value,
                    })
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-600 dark:text-slate-300">
                  {t.search.ward} & {t.search.selectArea}
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    type="text"
                    value={ocrContext.wardNo}
                    onChange={(e) =>
                      setOcrContext({ ...ocrContext, wardNo: e.target.value })
                    }
                    placeholder="৩"
                    className="w-20 rounded-xl border border-slate-300 px-2.5 py-2 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    type="text"
                    value={ocrContext.area}
                    onChange={(e) =>
                      setOcrContext({ ...ocrContext, area: e.target.value })
                    }
                    placeholder="এলাকা"
                    className="flex-1 rounded-xl border border-slate-300 px-2.5 py-2 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-xl border border-dashed border-blue-300 bg-blue-50/50 p-4 dark:border-blue-800 dark:bg-blue-950/20">
              <div className="flex items-center gap-3">
                <FileText className="h-8 w-8 text-blue-700 dark:text-blue-400 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {lang === 'bn'
                      ? 'ছবি-আকারের পিডিএফ (PDF) অথবা স্ক্যান করা পেজ ছবি নির্বাচন করুন'
                      : 'Select Scanned PDF or Image Pages (.pdf, .png, .jpg)'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {lang === 'bn'
                      ? 'উচ্চ নির্ভুলতায় বাংলা যুক্তবর্ণ, ভোটার নং, পিতা-মাতার নাম ও জন্ম তারিখ স্বয়ংক্রিয়ভাবে এক্সট্রাক্ট হবে'
                      : 'Extracts Bengali Unicode names, father/mother status, voter numbers, DOB, and address page-by-page'}
                  </p>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 cursor-pointer whitespace-nowrap shrink-0">
                <Upload className="h-4 w-4" />
                <span>
                  {lang === 'bn' ? 'PDF / ছবি আপলোড' : 'Upload PDF / Images'}
                </span>
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  multiple
                  disabled={ocrProgress.running}
                  onChange={handlePdfOrImageUpload}
                  className="hidden"
                />
              </label>
            </div>

            {ocrProgress.running && (
              <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-3.5 dark:border-blue-900 dark:bg-blue-950/40">
                <div className="flex items-center justify-between text-xs font-semibold text-blue-800 dark:text-blue-200">
                  <span className="flex items-center gap-2">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    {ocrProgress.statusText}
                  </span>
                  <span className="font-mono-tabular">
                    {Math.round(
                      (ocrProgress.current / Math.max(1, ocrProgress.total)) * 100
                    )}
                    %
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-blue-200 dark:bg-blue-900 overflow-hidden">
                  <div
                    className="h-full bg-blue-700 transition-all"
                    style={{
                      width: `${Math.round(
                        (ocrProgress.current / Math.max(1, ocrProgress.total)) * 100
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Previous OCR Jobs Selector */}
          {jobs.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2.5">
                {lang === 'bn' ? 'সাম্প্রতিক OCR জবসমূহ:' : 'Recent OCR Extraction Jobs:'}
              </p>
              <div className="flex flex-wrap gap-2">
                {jobs.slice(0, 6).map((job) => (
                  <button
                    type="button"
                    key={job.id}
                    onClick={() => loadJobDrafts(job.id)}
                    className={`rounded-xl border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                      activeJob?.id === job.id
                        ? 'border-blue-700 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950 dark:text-blue-200'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {job.fileName} · {toDisplayDigits(job.extractedCount, lang)}{' '}
                    {lang === 'bn' ? 'টি' : 'rows'} ({job.status})
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Side-by-Side Error Correction & Verification Workbench */}
          {activeJob && drafts.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {lang === 'bn'
                      ? '২. বাংলা OCR ত্রুটি সংশোধন ও যাচাইকরণ'
                      : '2. Error Correction & Verification Workbench'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono-tabular">
                    {activeJob.fileName} · {toDisplayDigits(drafts.length, lang)}{' '}
                    {lang === 'bn' ? 'টি রেকর্ড এক্সট্রাক্ট হয়েছে' : 'extracted records'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex rounded-xl bg-slate-100 p-1 text-xs dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setDraftFilter('all')}
                      className={`rounded-lg px-2.5 py-1 font-medium cursor-pointer ${
                        draftFilter === 'all' ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900' : ''
                      }`}
                    >
                      {lang === 'bn' ? 'সব' : 'All'} ({toDisplayDigits(drafts.length, lang)})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraftFilter('warnings')}
                      className={`rounded-lg px-2.5 py-1 font-medium cursor-pointer ${
                        draftFilter === 'warnings' ? 'bg-white text-amber-700 shadow-sm dark:bg-slate-900' : ''
                      }`}
                    >
                      {lang === 'bn' ? 'সতর্কতা' : 'Warnings'} (
                      {toDisplayDigits(drafts.filter((d) => d.hasWarning).length, lang)})
                    </button>
                  </div>

                  {drafts.some((d) => d.reviewStatus !== 'approved' && d.reviewStatus !== 'committed') && (
                    <button
                      type="button"
                      disabled={verifyingAll}
                      onClick={handleVerifyAll}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-60 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200 cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>
                        {verifyingAll
                          ? t.common.loading
                          : lang === 'bn'
                            ? 'সব যাচাই করুন'
                            : 'Verify All'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleExportDraftsExcel}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    <span>{lang === 'bn' ? 'এক্সেলে নিন' : 'Export Excel'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={committing}
                    onClick={handleCommitJob}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      {committing
                        ? t.common.loading
                        : lang === 'bn'
                          ? 'যাচাইকৃত তথ্য ডেটাবেসে সংরক্ষণ করুন'
                          : 'Commit Verified Records to DB'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                {/* Original Scanned Page Preview */}
                {(Object.keys(pagePreviews).length > 0 || totalTaskPages > 0) && (
                  <div className="xl:col-span-4 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                    <div className="flex items-center justify-between mb-2 text-xs">
                      <span className="font-semibold">
                        {lang === 'bn' ? 'মূল স্ক্যান করা পৃষ্ঠা' : 'Scanned Source Page'}
                      </span>
                      <select
                        value={selectedPagePreview}
                        onChange={(e) => handleSelectPagePreview(Number(e.target.value))}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
                      >
                        {(totalTaskPages > 0
                          ? Array.from({ length: totalTaskPages }, (_, i) => i + 1)
                          : Object.keys(pagePreviews).map(Number).sort((a, b) => a - b)
                        ).map((p) => (
                          <option key={p} value={p}>
                            {t.search.page} {toDisplayDigits(p, lang)}
                          </option>
                        ))}
                      </select>
                    </div>
                    {pagePreviews[selectedPagePreview] ? (
                      <img
                        src={pagePreviews[selectedPagePreview]}
                        alt={`Scanned page ${selectedPagePreview}`}
                        className="w-full rounded-lg border border-slate-200 object-contain max-h-[540px]"
                      />
                    ) : (
                      <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-slate-300 text-xs text-slate-500 dark:border-slate-700">
                        {lang === 'bn' ? 'পৃষ্ঠার ছবি লোড হচ্ছে...' : 'Loading page preview...'}
                      </div>
                    )}
                  </div>
                )}

                {/* Editable Verification List */}
                <div
                  className={`${
                    Object.keys(pagePreviews).length > 0 || totalTaskPages > 0
                      ? 'xl:col-span-8'
                      : 'xl:col-span-12'
                  } space-y-3 max-h-[600px] overflow-y-auto pr-1`}
                >
                  {filteredDrafts.map((d) => (
                    <div
                      key={d.id}
                      className={`rounded-xl border p-3.5 space-y-2.5 text-xs ${
                        d.hasWarning
                          ? 'border-amber-300 bg-amber-50/40 dark:border-amber-800 dark:bg-amber-950/20'
                          : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-mono-tabular">
                          <span className="font-bold text-blue-700 dark:text-blue-400">
                            {t.search.page} {d.pageNumber} · #{d.serialNo}
                          </span>
                          <span className="text-slate-500">
                            OCR {d.confidence}%
                          </span>
                          <span className="text-slate-500">· {d.reviewStatus}</span>
                        </div>
                        {d.hasWarning && (
                          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {d.warningReason || 'Check Bengali text / Voter No'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          defaultValue={d.serialNo || ''}
                          onBlur={(e) =>
                            e.target.value !== (d.serialNo || '') &&
                            handleUpdateDraft(d, { serialNo: e.target.value })
                          }
                          placeholder={t.search.serialNo}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                        />
                        <input
                          type="text"
                          defaultValue={d.voterNameBn}
                          onBlur={(e) =>
                            e.target.value !== d.voterNameBn &&
                            handleUpdateDraft(d, { voterNameBn: e.target.value })
                          }
                          placeholder={t.search.voterName}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-semibold dark:border-slate-700 dark:bg-slate-800"
                        />
                        <input
                          type="text"
                          defaultValue={d.voterNameEn || ''}
                          onBlur={(e) =>
                            e.target.value !== (d.voterNameEn || '') &&
                            handleUpdateDraft(d, { voterNameEn: e.target.value })
                          }
                          placeholder={lang === 'bn' ? 'নাম (ইংরেজি)' : 'Name (English)'}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                        />
                        <input
                          type="text"
                          defaultValue={d.voterNo || ''}
                          onBlur={(e) =>
                            e.target.value !== (d.voterNo || '') &&
                            handleUpdateDraft(d, { voterNo: e.target.value })
                          }
                          placeholder={t.detail.voterNo}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                        />
                        <input
                          type="text"
                          defaultValue={d.dateOfBirth || ''}
                          onBlur={(e) =>
                            e.target.value !== (d.dateOfBirth || '') &&
                            handleUpdateDraft(d, { dateOfBirth: e.target.value })
                          }
                          placeholder={t.detail.dob}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                        />
                        <input
                          type="text"
                          defaultValue={d.occupation || ''}
                          onBlur={(e) =>
                            e.target.value !== (d.occupation || '') &&
                            handleUpdateDraft(d, { occupation: e.target.value })
                          }
                          placeholder={t.detail.occupation}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                        />
                        <input
                          type="text"
                          defaultValue={d.fatherName || ''}
                          onBlur={(e) =>
                            e.target.value !== (d.fatherName || '') &&
                            handleUpdateDraft(d, { fatherName: e.target.value })
                          }
                          placeholder={t.detail.fatherName}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                        />
                        <input
                          type="text"
                          defaultValue={d.motherName || ''}
                          onBlur={(e) =>
                            e.target.value !== (d.motherName || '') &&
                            handleUpdateDraft(d, { motherName: e.target.value })
                          }
                          placeholder={t.detail.motherName}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                        />
                        <select
                          value={d.parentsStatus || 'both_alive'}
                          onChange={(e) =>
                            handleUpdateDraft(d, { parentsStatus: e.target.value })
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                        >
                          <option value="both_alive">{t.search.bothAlive}</option>
                          <option value="father_deceased">{t.search.fatherDeceased}</option>
                          <option value="mother_deceased">{t.search.motherDeceased}</option>
                          <option value="both_deceased">{t.search.bothDeceased}</option>
                        </select>
                        <select
                          value={d.gender || 'male'}
                          onChange={(e) =>
                            handleUpdateDraft(d, { gender: e.target.value })
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                        >
                          <option value="male">{t.search.male}</option>
                          <option value="female">{t.search.female}</option>
                          <option value="other">{t.search.other}</option>
                        </select>
                        <input
                          type="text"
                          defaultValue={d.area || ''}
                          onBlur={(e) =>
                            e.target.value !== (d.area || '') &&
                            handleUpdateDraft(d, { area: e.target.value })
                          }
                          placeholder={t.search.selectArea}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                        />
                        <input
                          type="text"
                          defaultValue={d.wardNo || ''}
                          onBlur={(e) =>
                            e.target.value !== (d.wardNo || '') &&
                            handleUpdateDraft(d, { wardNo: e.target.value })
                          }
                          placeholder={t.search.ward}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular dark:border-slate-700 dark:bg-slate-800"
                        />
                        <input
                          type="text"
                          defaultValue={d.houseAddress || ''}
                          onBlur={(e) =>
                            e.target.value !== (d.houseAddress || '') &&
                            handleUpdateDraft(d, { houseAddress: e.target.value })
                          }
                          placeholder={t.detail.address}
                          className="sm:col-span-3 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                        />
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateDraft(d, {
                              hasWarning: false,
                              reviewStatus: 'approved',
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1 font-semibold text-blue-700 hover:bg-blue-100 dark:bg-blue-950 dark:text-blue-300 cursor-pointer"
                        >
                          <Save className="h-3 w-3" />
                          <span>{t.common.verify}</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'import' && isAdmin && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {lang === 'bn'
                  ? 'CSV / Excel (.xlsx) / JSON ডেটা ইমপোর্ট'
                  : 'CSV / Excel (.xlsx) / JSON Data Import'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {lang === 'bn'
                  ? 'স্বয়ংক্রিয় ভ্যালিডেশন, ডুপ্লিকেট শনাক্তকরণ এবং ইমপোর্ট প্রিভিউ'
                  : 'Automatic validation, duplicate detection, preview, and error reporting'}
              </p>
            </div>
            <label className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 cursor-pointer">
              <Upload className="h-4 w-4" />
              <span>{lang === 'bn' ? 'ফাইল নির্বাচন করুন' : 'Select CSV / Excel / JSON'}</span>
              <input
                type="file"
                accept=".csv,.xlsx,.xls,.json"
                onChange={handleSpreadsheetSelect}
                className="hidden"
              />
            </label>
          </div>

          {previewRows.length > 0 && (
            <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs font-semibold">
                  {importFileName} · {toDisplayDigits(previewRows.length, lang)}{' '}
                  {lang === 'bn' ? 'টি সারি পাওয়া গেছে' : 'rows parsed'}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={importDatasetName}
                    onChange={(e) => setImportDatasetName(e.target.value)}
                    placeholder="Dataset Name"
                    className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    disabled={importing}
                    onClick={handleRunImport}
                    className="rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 cursor-pointer"
                  >
                    {importing
                      ? importProgressText || t.common.loading
                      : lang === 'bn'
                        ? 'ইমপোর্ট শুরু করুন'
                        : 'Confirm & Import'}
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800">
                    <tr>
                      <th className="p-2.5">#</th>
                      <th className="p-2.5">{t.search.voterName}</th>
                      <th className="p-2.5">{t.detail.voterNo}</th>
                      <th className="p-2.5">{t.detail.fatherName}</th>
                      <th className="p-2.5">{t.search.selectArea}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {previewRows.slice(0, 8).map((r, idx) => (
                      <tr key={idx}>
                        <td className="p-2.5 font-mono-tabular">{String(r.serialNo || idx + 1)}</td>
                        <td className="p-2.5 font-semibold">{String(r.voterNameBn || '—')}</td>
                        <td className="p-2.5 font-mono-tabular">{String(r.voterNo || '—')}</td>
                        <td className="p-2.5">{String(r.fatherName || '—')}</td>
                        <td className="p-2.5">{String(r.area || '—')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {importResult && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-xs space-y-1 dark:border-blue-900 dark:bg-blue-950/40">
              <p className="font-bold text-blue-900 dark:text-blue-200">
                {importResult.fileName} — {lang === 'bn' ? 'ইমপোর্ট রিপোর্ট' : 'Import Report'}
              </p>
              <p>
                Inserted: {importResult.insertedRows} · Duplicates skipped:{' '}
                {importResult.duplicateRows} · Errors: {importResult.errorRows}
              </p>
            </div>
          )}

          <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
            <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
              {lang === 'bn' ? 'পূর্ববর্তী ইমপোর্ট ইতিহাস' : 'Import Batch History'}
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {batches.map((b) => (
                <div key={b.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold">{b.fileName}</span>{' '}
                    <span className="text-slate-500">({b.format})</span>
                  </div>
                  <div className="font-mono-tabular text-slate-600 dark:text-slate-300">
                    +{b.insertedRows} / dup {b.duplicateRows} / err {b.errorRows}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'datasets' && isAdmin && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {lang === 'bn'
              ? 'অনুমোদিত ডেটাসেট, ভার্সন ও অফলাইন অনুমোদন'
              : 'Authorized Datasets, Versions & Offline Approval'}
          </h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {datasets.map((ds) => (
              <div
                key={ds.id}
                className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {ds.name}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono-tabular">
                    {ds.district} · {ds.upazila} · {ds.unionMunicipality} ·{' '}
                    {lang === 'bn' ? 'ওয়ার্ড' : 'Ward'} {ds.wardNo} ·{' '}
                    {toDisplayDigits(ds.recordCount, lang)} {lang === 'bn' ? 'রেকর্ড' : 'records'} ·{' '}
                    {ds.version}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      handleToggleDatasetField(ds, {
                        offlineAllowed: !ds.offlineAllowed,
                      })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-semibold cursor-pointer ${
                      ds.offlineAllowed
                        ? 'border-blue-700 bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                        : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <HardDriveDownload className="h-3.5 w-3.5" />
                    <span>
                      {ds.offlineAllowed
                        ? lang === 'bn'
                          ? 'অফলাইন অনুমোদিত'
                          : 'Offline Approved'
                        : lang === 'bn'
                          ? 'অফলাইন অনুমোদন দিন'
                          : 'Approve Offline'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      handleToggleDatasetField(ds, { isActive: !ds.isActive })
                    }
                    className="rounded-xl border border-slate-200 px-3 py-1.5 font-semibold dark:border-slate-700 cursor-pointer"
                  >
                    {ds.isActive
                      ? lang === 'bn'
                        ? 'সক্রিয়'
                        : 'Active'
                      : lang === 'bn'
                        ? 'নিষ্ক্রিয়'
                        : 'Inactive'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleBackupDataset(ds)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 dark:bg-blue-700 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{lang === 'bn' ? 'ব্যাকআপ' : 'Backup'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
