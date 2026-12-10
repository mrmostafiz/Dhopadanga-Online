export type AppLanguage = 'bn' | 'en';
export type AppTheme = 'light' | 'dark';

export type AppPage =
  | 'dashboard'
  | 'search'
  | 'results'
  | 'detail'
  | 'bookmarks'
  | 'history'
  | 'data'
  | 'users'
  | 'audit'
  | 'profile'
  | 'settings'
  | 'offline';

export interface UserPermissions {
  canViewSensitive: boolean;
  canExportExcel: boolean;
  canPrint: boolean;
  canImportOcr: boolean;
  canApproveOffline: boolean;
  canManageUsers: boolean;
  allowedDistricts: string[];
}

export interface AuthUser {
  id: number;
  uid: string;
  email: string;
  username: string | null;
  displayName: string;
  role: 'admin' | 'verifier' | 'operator' | 'viewer' | string;
  permissions: UserPermissions;
  isActive: boolean;
  lastLoginAt?: string | null;
}

export interface VoterRecord {
  id: number;
  datasetId: number | null;
  serialNo: string;
  serialNum: number;
  voterNo: string;
  voterNameBn: string;
  voterNameEn: string | null;
  fatherName: string | null;
  motherName: string | null;
  spouseName: string | null;
  parentsStatus: string;
  dateOfBirth: string | null;
  age: number | null;
  gender: string;
  occupation: string | null;
  houseAddress: string | null;
  area: string;
  wardNo: string;
  unionMunicipality: string;
  upazila: string;
  district: string;
  division: string | null;
  sourceType: string;
  ocrConfidence: number | null;
  verificationStatus: string;
  notes: string | null;
  createdAt: string;
  isSensitiveMasked?: boolean;
}

export interface DatasetInfo {
  id: number;
  name: string;
  sourceAuthority: string;
  version: string;
  division: string | null;
  district: string;
  upazila: string;
  unionMunicipality: string;
  wardNo: string;
  area: string | null;
  recordCount: number;
  isActive: boolean;
  offlineAllowed: boolean;
  retentionDays: number;
  createdAt: string;
}

export interface SearchFilters {
  q: string;
  voterName: string;
  voterNo: string;
  serialNo: string;
  area: string;
  wardNo: string;
  unionMunicipality: string;
  upazila: string;
  district: string;
  gender: string;
  houseAddress: string;
  fatherName: string;
  motherName: string;
  dateOfBirth: string;
  parentsStatus: string;
  datasetId: string;
  verificationStatus: string;
  matchMode: 'partial' | 'exact';
}

export const EMPTY_FILTERS: SearchFilters = {
  q: '',
  voterName: '',
  voterNo: '',
  serialNo: '',
  area: 'all',
  wardNo: 'all',
  unionMunicipality: 'all',
  upazila: 'all',
  district: 'all',
  gender: 'all',
  houseAddress: '',
  fatherName: '',
  motherName: '',
  dateOfBirth: '',
  parentsStatus: 'all',
  datasetId: 'all',
  verificationStatus: 'all',
  matchMode: 'partial',
};

export interface BookmarkGroupItem {
  id: number;
  name: string;
  color: string;
}

export interface BookmarkItem {
  id: number;
  voterId: number;
  groupId: number | null;
  groupName: string | null;
  groupColor: string | null;
  note: string;
  createdAt: string;
  voter: VoterRecord;
}

export interface SearchHistoryItem {
  id: number;
  querySummary: string;
  filtersJson: Record<string, string> | null;
  resultCount: number;
  createdAt: string;
}

export interface OcrJobItem {
  id: number;
  fileName: string;
  datasetId: number | null;
  totalPages: number;
  processedPages: number;
  extractedCount: number;
  verifiedCount: number;
  status: string;
  createdAt: string;
}

export interface OcrDraftItem {
  id: number;
  jobId: number;
  pageNumber: number;
  serialNo: string | null;
  voterNo: string | null;
  voterNameBn: string;
  voterNameEn: string | null;
  fatherName: string | null;
  motherName: string | null;
  parentsStatus: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  occupation: string | null;
  houseAddress: string | null;
  area: string | null;
  wardNo: string | null;
  unionMunicipality: string | null;
  upazila: string | null;
  district: string | null;
  confidence: number;
  hasWarning: boolean;
  warningReason: string | null;
  reviewStatus: string;
  committedVoterId: number | null;
}

export interface DeviceSessionItem {
  id: number;
  userId: number;
  deviceId: string;
  deviceLabel: string;
  platform: string | null;
  isRevoked: boolean;
  offlineApproved: boolean;
  lastSyncAt: string | null;
  lastActiveAt: string;
  userEmail?: string;
  userName?: string;
}

export interface AuditLogItem {
  id: number;
  userId: number | null;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: string | null;
  ipAddress: string | null;
  severity: 'info' | 'warning' | 'critical' | string;
  createdAt: string;
}
