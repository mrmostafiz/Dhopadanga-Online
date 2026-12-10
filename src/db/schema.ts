import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export interface UserPermissions {
  canViewSensitive: boolean;
  canExportExcel: boolean;
  canPrint: boolean;
  canImportOcr: boolean;
  canApproveOffline: boolean;
  canManageUsers: boolean;
  allowedDistricts: string[];
}

export const DEFAULT_ROLE_PERMISSIONS: Record<string, UserPermissions> = {
  admin: {
    canViewSensitive: true,
    canExportExcel: true,
    canPrint: true,
    canImportOcr: true,
    canApproveOffline: true,
    canManageUsers: true,
    allowedDistricts: [],
  },
  verifier: {
    canViewSensitive: true,
    canExportExcel: true,
    canPrint: true,
    canImportOcr: true,
    canApproveOffline: false,
    canManageUsers: false,
    allowedDistricts: [],
  },
  operator: {
    canViewSensitive: false,
    canExportExcel: false,
    canPrint: true,
    canImportOcr: true,
    canApproveOffline: false,
    canManageUsers: false,
    allowedDistricts: [],
  },
  viewer: {
    canViewSensitive: false,
    canExportExcel: false,
    canPrint: true,
    canImportOcr: false,
    canApproveOffline: false,
    canManageUsers: false,
    allowedDistricts: [],
  },
};

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  username: text('username').unique(),
  passwordHash: text('password_hash'),
  displayName: text('display_name').notNull(),
  role: text('role').notNull().default('viewer'),
  permissions: jsonb('permissions').$type<UserPermissions>().notNull().default(DEFAULT_ROLE_PERMISSIONS.viewer),
  isActive: boolean('is_active').notNull().default(true),
  passwordResetToken: text('password_reset_token'),
  passwordResetExpiresAt: timestamp('password_reset_expires_at'),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const deviceSessions = pgTable('device_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  deviceId: text('device_id').notNull(),
  deviceLabel: text('device_label').notNull(),
  platform: text('platform'),
  isRevoked: boolean('is_revoked').notNull().default(false),
  offlineApproved: boolean('offline_approved').notNull().default(false),
  lastSyncAt: timestamp('last_sync_at'),
  lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const datasets = pgTable('datasets', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  sourceAuthority: text('source_authority').notNull(),
  version: text('version').notNull().default('v1.0'),
  division: text('division').default('Chattogram'),
  district: text('district').notNull(),
  upazila: text('upazila').notNull(),
  unionMunicipality: text('union_municipality').notNull(),
  wardNo: text('ward_no').notNull(),
  area: text('area'),
  recordCount: integer('record_count').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  offlineAllowed: boolean('offline_allowed').notNull().default(false),
  retentionDays: integer('retention_days').notNull().default(365),
  importedByUserId: integer('imported_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const voters = pgTable(
  'voters',
  {
    id: serial('id').primaryKey(),
    datasetId: integer('dataset_id').references(() => datasets.id, { onDelete: 'set null' }),
    serialNo: text('serial_no').notNull(),
    serialNum: integer('serial_num').notNull().default(0),
    voterNo: text('voter_no').notNull(),
    voterNameBn: text('voter_name_bn').notNull(),
    voterNameEn: text('voter_name_en'),
    fatherName: text('father_name'),
    motherName: text('mother_name'),
    spouseName: text('spouse_name'),
    parentsStatus: text('parents_status').notNull().default('both_alive'),
    dateOfBirth: text('date_of_birth'),
    age: integer('age'),
    gender: text('gender').notNull().default('male'),
    occupation: text('occupation'),
    houseAddress: text('house_address'),
    area: text('area').notNull(),
    wardNo: text('ward_no').notNull(),
    unionMunicipality: text('union_municipality').notNull(),
    upazila: text('upazila').notNull(),
    district: text('district').notNull(),
    division: text('division').default('Chattogram'),
    sourceType: text('source_type').notNull().default('manual'),
    ocrConfidence: integer('ocr_confidence'),
    verificationStatus: text('verification_status').notNull().default('verified'),
    verifiedByUserId: integer('verified_by_user_id').references(() => users.id),
    notes: text('notes'),
    searchText: text('search_text').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_voters_voter_no').on(table.voterNo),
    index('idx_voters_serial_num').on(table.serialNum),
    index('idx_voters_district').on(table.district),
    index('idx_voters_upazila').on(table.upazila),
    index('idx_voters_union').on(table.unionMunicipality),
    index('idx_voters_ward').on(table.wardNo),
    index('idx_voters_area').on(table.area),
    index('idx_voters_gender').on(table.gender),
    index('idx_voters_status').on(table.verificationStatus),
    index('idx_voters_dataset').on(table.datasetId),
  ]
);

export const ocrJobs = pgTable('ocr_jobs', {
  id: serial('id').primaryKey(),
  fileName: text('file_name').notNull(),
  datasetId: integer('dataset_id').references(() => datasets.id, { onDelete: 'set null' }),
  totalPages: integer('total_pages').notNull().default(1),
  processedPages: integer('processed_pages').notNull().default(0),
  extractedCount: integer('extracted_count').notNull().default(0),
  verifiedCount: integer('verified_count').notNull().default(0),
  status: text('status').notNull().default('processing'),
  uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id),
  errorReport: text('error_report'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const ocrDraftRecords = pgTable('ocr_draft_records', {
  id: serial('id').primaryKey(),
  jobId: integer('job_id').references(() => ocrJobs.id, { onDelete: 'cascade' }).notNull(),
  pageNumber: integer('page_number').notNull().default(1),
  serialNo: text('serial_no'),
  voterNo: text('voter_no'),
  voterNameBn: text('voter_name_bn').notNull(),
  voterNameEn: text('voter_name_en'),
  fatherName: text('father_name'),
  motherName: text('mother_name'),
  parentsStatus: text('parents_status').default('both_alive'),
  dateOfBirth: text('date_of_birth'),
  gender: text('gender').default('male'),
  occupation: text('occupation'),
  houseAddress: text('house_address'),
  area: text('area'),
  wardNo: text('ward_no'),
  unionMunicipality: text('union_municipality'),
  upazila: text('upazila'),
  district: text('district'),
  confidence: integer('confidence').notNull().default(90),
  hasWarning: boolean('has_warning').notNull().default(false),
  warningReason: text('warning_reason'),
  reviewStatus: text('review_status').notNull().default('pending'),
  committedVoterId: integer('committed_voter_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const bookmarkGroups = pgTable('bookmark_groups', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  name: text('name').notNull(),
  color: text('color').notNull().default('#1d4ed8'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const bookmarks = pgTable('bookmarks', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  voterId: integer('voter_id').references(() => voters.id, { onDelete: 'cascade' }).notNull(),
  groupId: integer('group_id').references(() => bookmarkGroups.id, { onDelete: 'set null' }),
  note: text('note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const searchHistory = pgTable('search_history', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  querySummary: text('query_summary').notNull(),
  filtersJson: jsonb('filters_json').$type<Record<string, string>>(),
  resultCount: integer('result_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  actorEmail: text('actor_email'),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  details: text('details'),
  ipAddress: text('ip_address'),
  severity: text('severity').notNull().default('info'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const importBatches = pgTable('import_batches', {
  id: serial('id').primaryKey(),
  datasetId: integer('dataset_id').references(() => datasets.id, { onDelete: 'set null' }),
  fileName: text('file_name').notNull(),
  format: text('format').notNull(),
  totalRows: integer('total_rows').notNull().default(0),
  insertedRows: integer('inserted_rows').notNull().default(0),
  duplicateRows: integer('duplicate_rows').notNull().default(0),
  errorRows: integer('error_rows').notNull().default(0),
  errorReportJson: jsonb('error_report_json').$type<Array<{ row: number; reason: string }>>(),
  status: text('status').notNull().default('completed'),
  importedByUserId: integer('imported_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  bookmarks: many(bookmarks),
  bookmarkGroups: many(bookmarkGroups),
  searchHistory: many(searchHistory),
  deviceSessions: many(deviceSessions),
}));

export const votersRelations = relations(voters, ({ one, many }) => ({
  dataset: one(datasets, {
    fields: [voters.datasetId],
    references: [datasets.id],
  }),
  bookmarks: many(bookmarks),
}));

export const bookmarksRelations = relations(bookmarks, ({ one }) => ({
  user: one(users, {
    fields: [bookmarks.userId],
    references: [users.id],
  }),
  voter: one(voters, {
    fields: [bookmarks.voterId],
    references: [voters.id],
  }),
  group: one(bookmarkGroups, {
    fields: [bookmarks.groupId],
    references: [bookmarkGroups.id],
  }),
}));

export const ocrJobsRelations = relations(ocrJobs, ({ many }) => ({
  drafts: many(ocrDraftRecords),
}));

export const ocrDraftRecordsRelations = relations(ocrDraftRecords, ({ one }) => ({
  job: one(ocrJobs, {
    fields: [ocrDraftRecords.jobId],
    references: [ocrJobs.id],
  }),
}));
