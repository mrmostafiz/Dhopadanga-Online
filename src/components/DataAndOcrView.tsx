import React, { useEffect, useState } from 'react';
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
    unionMunicipality: 'লাহারকান্দি ইউনিয়ন',
    wardNo: '৩',
    area: 'হাবিবপুর',
    defaultGender: 'male',
  });
  const [committing, setCommitting] = useState(false);

  // Import state
  const [previewRows, setPreviewRows] = useState<Array<Record<string, unknown>>>([]);
  const [importFileName, setImportFileName] = useState('');
  const [importFormat, setImportFormat] = useState('csv');
  const [importDatasetName, setImportDatasetName] = useState('');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportBatchInfo | null>(null);

  // Datasets state
  const [datasets, setDatasets] = useState<DatasetInfo[]>([]);
  const [batches, setBatches] = useState<ImportBatchInfo[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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
  }, []);

  const loadJobDrafts = async (jobId: number) => {
    const res = await apiFetch<{ job: OcrJobItem; drafts: OcrDraftItem[] }>(
      `/api/ocr/jobs/${jobId}/drafts`
    );
    setActiveJob(res.job);
    setDrafts(res.drafts);
  };

  const handlePdfOrImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setError('');
    setNotice('');

    const file = files[0];
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

    try {
      const pageImages: Array<{ pageNumber: number; dataUrl: string; mimeType: string }> = [];

      if (isPdf) {
        setOcrProgress({
          running: true,
          current: 0,
          total: 1,
          statusText:
            lang === 'bn' ? 'PDF পৃষ্ঠাগুলো রেন্ডার হচ্ছে...' : 'Rendering PDF pages...',
        });
        const buf = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
        const maxPages = Math.min(pdf.numPages, 25);

        for (let p = 1; p <= maxPages; p++) {
          const page = await pdf.getPage(p);
          const viewport = page.getViewport({ scale: 2.0 });
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          if (ctx) {
            await page.render({ canvasContext: ctx, viewport, canvas }).promise;
            pageImages.push({
              pageNumber: p,
              dataUrl: canvas.toDataURL('image/jpeg', 0.9),
              mimeType: 'image/jpeg',
            });
          }
        }
      } else {
        for (let i = 0; i < files.length; i++) {
          const imgFile = files[i];
          const dataUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.readAsDataURL(imgFile);
          });
          pageImages.push({
            pageNumber: i + 1,
            dataUrl,
            mimeType: imgFile.type || 'image/png',
          });
        }
      }

      const previewMap: Record<number, string> = {};
      pageImages.forEach((p) => {
        previewMap[p.pageNumber] = p.dataUrl;
      });
      setPagePreviews(previewMap);
      setSelectedPagePreview(1);

      const created = await apiFetch<{ job: OcrJobItem }>('/api/ocr/jobs', {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          totalPages: pageImages.length,
          datasetName: ocrContext.datasetName || file.name.replace(/\.[^.]+$/, ''),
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

      for (let idx = 0; idx < pageImages.length; idx++) {
        const pg = pageImages[idx];
        setOcrProgress({
          running: true,
          current: idx + 1,
          total: pageImages.length,
          statusText:
            lang === 'bn'
              ? `পৃষ্ঠা ${toDisplayDigits(pg.pageNumber, lang)}/${toDisplayDigits(pageImages.length, lang)} থেকে বাংলা ওসিআর এক্সট্রাক্ট হচ্ছে...`
              : `Extracting Bengali voter records from page ${pg.pageNumber}/${pageImages.length}...`,
        });

        const res = await apiFetch<{
          job: OcrJobItem;
          drafts: OcrDraftItem[];
        }>(`/api/ocr/jobs/${created.job.id}/extract-page`, {
          method: 'POST',
          body: JSON.stringify({
            pageNumber: pg.pageNumber,
            imageBase64: pg.dataUrl,
            mimeType: pg.mimeType,
            context: ocrContext,
          }),
        });

        setActiveJob(res.job);
        setDrafts((prev) => [...prev, ...res.drafts]);
      }

      setNotice(
        lang === 'bn'
          ? 'পিডিএফ থেকে বাংলা তথ্য এক্সট্রাকশন সম্পন্ন হয়েছে। নিচে ভুল থাকলে সংশোধন করে ডেটাবেসে সংরক্ষণ করুন।'
          : 'Bengali PDF OCR extraction complete. Review warnings, correct any fields, and commit to PostgreSQL.'
      );
      loadJobsAndDatasets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF OCR extraction failed.');
    } finally {
      setOcrProgress({ running: false, current: 0, total: 0, statusText: '' });
    }
  };

  const handleUpdateDraft = async (
    draft: OcrDraftItem,
    patch: Partial<OcrDraftItem>
  ) => {
    const res = await apiFetch<{ draft: OcrDraftItem }>(
      `/api/ocr/drafts/${draft.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    setDrafts((prev) => prev.map((d) => (d.id === draft.id ? res.draft : d)));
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
    }
  };

  const handleRunImport = async () => {
    if (previewRows.length === 0) return;
    setImporting(true);
    setError('');
    try {
      const res = await apiFetch<{ batch: ImportBatchInfo }>('/api/import/batch', {
        method: 'POST',
        body: JSON.stringify({
          fileName: importFileName,
          format: importFormat,
          datasetName: importDatasetName || importFileName,
          rows: previewRows,
        }),
      });
      setImportResult(res.batch);
      setPreviewRows([]);
      await loadJobsAndDatasets();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleToggleDatasetField = async (
    ds: DatasetInfo,
    patch: Partial<DatasetInfo>
  ) => {
    await apiFetch(`/api/datasets/${ds.id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await loadJobsAndDatasets();
  };

  const handleBackupDataset = async (ds: DatasetInfo) => {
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
        <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error}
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
                      ? 'উচ্চ নির্ভুলতায় বাংলা যুক্তবর্ণ, ভোটার নং, পিতা-মাতার নাম ও জন্ম তারিখ স্বয়ংক্রিয়ভাবে এক্সট্রাক্ট হবে'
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
                    {lang === 'bn' ? 'টি রেকর্ড এক্সট্রাক্ট হয়েছে' : 'extracted records'}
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
                      {lang === 'bn' ? 'সব' : 'All'} ({drafts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraftFilter('warnings')}
                      className={`rounded-lg px-2.5 py-1 font-medium cursor-pointer ${
                        draftFilter === 'warnings' ? 'bg-white text-amber-700 shadow-sm dark:bg-slate-900' : ''
                      }`}
                    >
                      {lang === 'bn' ? 'সতর্কতা' : 'Warnings'} (
                      {drafts.filter((d) => d.hasWarning).length})
                    </button>
                  </div>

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
                {Object.keys(pagePreviews).length > 0 && (
                  <div className="xl:col-span-4 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                    <div className="flex items-center justify-between mb-2 text-xs">
                      <span className="font-semibold">
                        {lang === 'bn' ? 'মূল স্ক্যান করা পৃষ্ঠা' : 'Scanned Source Page'}
                      </span>
                      <select
                        value={selectedPagePreview}
                        onChange={(e) => setSelectedPagePreview(Number(e.target.value))}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
                      >
                        {Object.keys(pagePreviews).map((p) => (
                          <option key={p} value={p}>
                            {t.search.page} {p}
                          </option>
                        ))}
                      </select>
                    </div>
                    {pagePreviews[selectedPagePreview] && (
                      <img
                        src={pagePreviews[selectedPagePreview]}
                        alt={`Scanned page ${selectedPagePreview}`}
                        className="w-full rounded-lg border border-slate-200 object-contain max-h-[540px]"
                      />
                    )}
                  </div>
                )}

                {/* Editable Verification List */}
                <div
                  className={`${
                    Object.keys(pagePreviews).length > 0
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
                        <input
                          type="text"
                          defaultValue={d.houseAddress || ''}
                          onBlur={(e) =>
                            e.target.value !== (d.houseAddress || '') &&
                            handleUpdateDraft(d, { houseAddress: e.target.value })
                          }
                          placeholder={t.detail.address}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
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
                  {lang === 'bn' ? 'টি সারি পাওয়া গেছে' : 'rows parsed'}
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
                      ? t.common.loading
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
                    {lang === 'bn' ? 'ওয়ার্ড' : 'Ward'} {ds.wardNo} ·{' '}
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
                        ? 'সক্রিয়'
                        : 'Active'
                      : lang === 'bn'
                        ? 'নিষ্ক্রিয়'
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
