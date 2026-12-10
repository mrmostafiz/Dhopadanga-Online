import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  and,
  count,
  desc,
  eq,
  ilike,
  inArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { db } from './src/db/index.ts';
import {
  auditLogs,
  bookmarkGroups,
  bookmarks,
  datasets,
  DEFAULT_ROLE_PERMISSIONS,
  deviceSessions,
  importBatches,
  ocrDraftRecords,
  ocrJobs,
  searchHistory,
  users,
  voters,
  type UserPermissions,
} from './src/db/schema.ts';
import { ensureInitialSampleDataset } from './src/db/seed.ts';
import { extractBengaliVotersFromImage } from './src/lib/gemini-ocr.ts';
import {
  buildSearchText,
  hashPassword,
  maskSearchFilters,
  normalizeDigitsToEn,
  parseSerialNumber,
  sanitizeVoterForUser,
  signSessionToken,
  verifyPassword,
} from './src/lib/security.ts';
import {
  requireAdmin,
  requireAuth,
  requirePermission,
  type AuthRequest,
} from './src/middleware/auth.ts';
import { rateLimit } from './src/middleware/rateLimit.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env['PORT'] || 3000);

app.set('trust proxy', 1);
app.use(express.json({ limit: '16mb' }));

function getClientIp(req: Request): string {
  return (
    (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
    req.socket.remoteAddress ||
    'unknown'
  );
}

async function writeAuditLog(params: {
  userId?: number | null;
  actorEmail?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  details?: string;
  ipAddress?: string;
  severity?: 'info' | 'warning' | 'critical';
}) {
  try {
    await db.insert(auditLogs).values({
      userId: params.userId ?? null,
      actorEmail: params.actorEmail ?? null,
      action: params.action,
      targetType: params.targetType ?? null,
      targetId: params.targetId ?? null,
      details: params.details ?? null,
      ipAddress: params.ipAddress ?? null,
      severity: params.severity ?? 'info',
    });
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}

async function registerDeviceSession(
  userId: number,
  req: Request,
  deviceLabel?: string,
  platform?: string
) {
  const deviceId = String(req.headers['x-device-id'] || '').trim();
  if (!deviceId) return null;

  const existing = await db
    .select()
    .from(deviceSessions)
    .where(
      and(
        eq(deviceSessions.userId, userId),
        eq(deviceSessions.deviceId, deviceId)
      )
    )
    .limit(1);

  if (existing[0]) {
    if (existing[0].isRevoked) {
      return existing[0];
    }
    const [updated] = await db
      .update(deviceSessions)
      .set({
        lastActiveAt: new Date(),
        deviceLabel: deviceLabel || existing[0].deviceLabel,
        platform: platform || existing[0].platform,
      })
      .where(eq(deviceSessions.id, existing[0].id))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(deviceSessions)
    .values({
      userId,
      deviceId,
      deviceLabel: deviceLabel || 'Authorized Browser',
      platform: platform || 'Web PWA',
      isRevoked: false,
      offlineApproved: true,
    })
    .returning();
  return created;
}

const authLimiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  keyPrefix: 'auth',
});

const searchLimiter = rateLimit({
  windowMs: 60_000,
  max: 120,
  keyPrefix: 'search',
});

// ==================== AUTH & BOOTSTRAP ROUTES ====================

app.get('/api/auth/bootstrap-status', async (_req, res) => {
  try {
    await ensureInitialSampleDataset();
    const envPasscode = Boolean(process.env['ADMIN_PASSCODE']?.trim());
    const existingLocalAdmin = await db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(and(eq(users.role, 'admin')))
      .limit(5);

    const hasClaimedPasswordAdmin = existingLocalAdmin.some(
      (u) => Boolean(u.username)
    );

    res.json({
      needsInitialAdminClaim: !envPasscode && !hasClaimedPasswordAdmin,
      hasEnvPasscode: envPasscode,
    });
  } catch (error) {
    console.error('Bootstrap status failed:', error);
    res.status(500).json({ error: 'Database status check failed.' });
  }
});

app.post('/api/auth/claim-admin', authLimiter, async (req, res) => {
  try {
    const envPasscode = process.env['ADMIN_PASSCODE']?.trim();
    if (envPasscode) {
      res.status(403).json({
        error: 'Initial admin claim is locked because ADMIN_PASSCODE is configured.',
      });
      return;
    }

    const existingPasswordAdmin = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'admin'), sql`${users.passwordHash} IS NOT NULL`))
      .limit(1);

    if (existingPasswordAdmin[0]) {
      res.status(403).json({ error: 'Admin account has already been claimed.' });
      return;
    }

    const username = String(req.body?.username || '').trim().toLowerCase();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const displayName = String(req.body?.displayName || 'System Administrator').trim();
    const password = String(req.body?.password || '');

    if (!username || username.length < 3 || !/^[a-z0-9_.-]+$/.test(username)) {
      res.status(400).json({
        error: 'Username must be at least 3 characters (letters, numbers, _, ., -).',
      });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    const finalEmail = email || `${username}@votersearch.local`;
    const passwordHash = hashPassword(password);

    const [admin] = await db
      .insert(users)
      .values({
        uid: `local:${username}`,
        username,
        email: finalEmail,
        displayName,
        passwordHash,
        role: 'admin',
        permissions: DEFAULT_ROLE_PERMISSIONS.admin,
        isActive: true,
        lastLoginAt: new Date(),
      })
      .returning();

    const device = await registerDeviceSession(
      admin.id,
      req,
      String(req.body?.deviceLabel || ''),
      String(req.body?.platform || '')
    );

    const token = signSessionToken({
      uid: admin.uid,
      userId: admin.id,
      role: admin.role,
    });

    await writeAuditLog({
      userId: admin.id,
      actorEmail: admin.email,
      action: 'ADMIN_CLAIM',
      targetType: 'user',
      targetId: String(admin.id),
      details: `Initial admin account claimed (${username})`,
      ipAddress: getClientIp(req),
      severity: 'info',
    });

    res.json({
      token,
      user: {
        id: admin.id,
        uid: admin.uid,
        email: admin.email,
        username: admin.username,
        displayName: admin.displayName,
        role: admin.role,
        permissions: admin.permissions,
        isActive: admin.isActive,
      },
      device,
    });
  } catch (error) {
    console.error('Admin claim failed:', error);
    res.status(500).json({ error: 'Could not claim initial admin account.' });
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const identifier = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!identifier || !password) {
      res.status(400).json({ error: 'Username/email and password are required.' });
      return;
    }

    const envPasscode = process.env['ADMIN_PASSCODE']?.trim();

    const rows = await db
      .select()
      .from(users)
      .where(
        or(eq(users.username, identifier), eq(users.email, identifier))
      )
      .limit(1);

    let matchedUser = rows[0];

    // Support ADMIN_PASSCODE override for admin login when configured in Secrets
    if (envPasscode && identifier === 'admin' && password === envPasscode) {
      if (!matchedUser) {
        const [created] = await db
          .insert(users)
          .values({
            uid: 'local:admin',
            username: 'admin',
            email: process.env['ADMIN_EMAIL'] || 'admin@votersearch.local',
            displayName: 'System Administrator',
            passwordHash: hashPassword(envPasscode),
            role: 'admin',
            permissions: DEFAULT_ROLE_PERMISSIONS.admin,
            isActive: true,
          })
          .returning();
        matchedUser = created;
      }
    } else {
      if (!matchedUser || !matchedUser.passwordHash) {
        await writeAuditLog({
          actorEmail: identifier,
          action: 'LOGIN_FAILED',
          details: 'Invalid username or password attempt',
          ipAddress: getClientIp(req),
          severity: 'warning',
        });
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }

      const ok = verifyPassword(password, matchedUser.passwordHash);
      if (!ok) {
        await writeAuditLog({
          userId: matchedUser.id,
          actorEmail: matchedUser.email,
          action: 'LOGIN_FAILED',
          details: 'Password mismatch',
          ipAddress: getClientIp(req),
          severity: 'warning',
        });
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }
    }

    if (!matchedUser.isActive) {
      res.status(403).json({
        error: 'This account is currently deactivated. Contact your administrator.',
      });
      return;
    }

    const device = await registerDeviceSession(
      matchedUser.id,
      req,
      String(req.body?.deviceLabel || ''),
      String(req.body?.platform || '')
    );

    if (device?.isRevoked) {
      res.status(403).json({
        error: 'Access from this device has been revoked by an administrator.',
      });
      return;
    }

    await db
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, matchedUser.id));

    const token = signSessionToken({
      uid: matchedUser.uid,
      userId: matchedUser.id,
      role: matchedUser.role,
    });

    await writeAuditLog({
      userId: matchedUser.id,
      actorEmail: matchedUser.email,
      action: 'LOGIN',
      targetType: 'session',
      targetId: device?.deviceId || 'web',
      details: `Authenticated via username/password (${matchedUser.role})`,
      ipAddress: getClientIp(req),
      severity: 'info',
    });

    res.json({
      token,
      user: {
        id: matchedUser.id,
        uid: matchedUser.uid,
        email: matchedUser.email,
        username: matchedUser.username,
        displayName: matchedUser.displayName,
        role: matchedUser.role,
        permissions: matchedUser.permissions,
        isActive: matchedUser.isActive,
      },
      device,
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Authentication service failed.' });
  }
});

app.post('/api/auth/request-reset', authLimiter, async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || '').trim().toLowerCase();
    if (!identifier) {
      res.status(400).json({ error: 'Username or email is required.' });
      return;
    }

    const found = await db
      .select()
      .from(users)
      .where(or(eq(users.username, identifier), eq(users.email, identifier)))
      .limit(1);

    if (found[0]) {
      const resetToken = crypto.randomBytes(16).toString('hex');
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await db
        .update(users)
        .set({
          passwordResetToken: resetToken,
          passwordResetExpiresAt: expiresAt,
        })
        .where(eq(users.id, found[0].id));

      await writeAuditLog({
        userId: found[0].id,
        actorEmail: found[0].email,
        action: 'PASSWORD_RESET_REQUEST',
        details: 'Password reset token issued; administrator approval or token required',
        ipAddress: getClientIp(req),
        severity: 'info',
      });
    }

    res.json({
      message:
        'If an active account matches that username or email, a password reset request has been logged for administrator verification.',
    });
  } catch (error) {
    console.error('Reset request failed:', error);
    res.status(500).json({ error: 'Failed to process reset request.' });
  }
});

app.post('/api/auth/reset-password', authLimiter, async (req, res) => {
  try {
    const token = String(req.body?.token || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    if (!token || newPassword.length < 8) {
      res.status(400).json({ error: 'Valid reset token and password (8+ chars) required.' });
      return;
    }

    const found = await db
      .select()
      .from(users)
      .where(eq(users.passwordResetToken, token))
      .limit(1);

    const user = found[0];
    if (
      !user ||
      !user.passwordResetExpiresAt ||
      user.passwordResetExpiresAt.getTime() < Date.now()
    ) {
      res.status(400).json({ error: 'Reset token is invalid or expired.' });
      return;
    }

    await db
      .update(users)
      .set({
        passwordHash: hashPassword(newPassword),
        passwordResetToken: null,
        passwordResetExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    await writeAuditLog({
      userId: user.id,
      actorEmail: user.email,
      action: 'PASSWORD_RESET_COMPLETE',
      details: 'Password updated via reset token',
      ipAddress: getClientIp(req),
      severity: 'info',
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Password reset error:', error);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureInitialSampleDataset();
    const user = req.authUser!;
    const device = await registerDeviceSession(
      user.id,
      req,
      String(req.headers['x-device-label'] || ''),
      String(req.headers['x-device-platform'] || '')
    );

    if (device?.isRevoked) {
      res.status(403).json({
        error: 'Device access revoked by administrator.',
        code: 'DEVICE_REVOKED',
      });
      return;
    }

    res.json({ user, device });
  } catch (error) {
    console.error('GET /api/auth/me failed:', error);
    res.status(500).json({ error: 'Failed to load account session.' });
  }
});

app.post('/api/auth/change-password', requireAuth, async (req: AuthRequest, res) => {
  try {
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    await db
      .update(users)
      .set({ passwordHash: hashPassword(newPassword), updatedAt: new Date() })
      .where(eq(users.id, req.authUser!.id));

    await writeAuditLog({
      userId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'PASSWORD_CHANGED',
      details: 'User updated account password',
      ipAddress: getClientIp(req),
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Change password failed:', error);
    res.status(500).json({ error: 'Could not update password.' });
  }
});

app.post('/api/auth/logout', requireAuth, async (req: AuthRequest, res) => {
  await writeAuditLog({
    userId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    action: 'LOGOUT',
    details: 'User signed out',
    ipAddress: getClientIp(req),
  });
  res.json({ success: true });
});

// ==================== DASHBOARD ROUTES ====================

app.get('/api/dashboard/summary', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureInitialSampleDataset();
    const user = req.authUser!;

    const [{ totalRecords }] = await db
      .select({ totalRecords: count() })
      .from(voters);

    const [{ totalDatasets }] = await db
      .select({ totalDatasets: count() })
      .from(datasets);

    const areaRows = await db
      .selectDistinct({ area: voters.area })
      .from(voters);

    const wardRows = await db
      .selectDistinct({
        wardNo: voters.wardNo,
        unionMunicipality: voters.unionMunicipality,
      })
      .from(voters);

    const genderCounts = await db
      .select({
        gender: voters.gender,
        count: count(),
      })
      .from(voters)
      .groupBy(voters.gender);

    const wardBreakdown = await db
      .select({
        area: voters.area,
        wardNo: voters.wardNo,
        count: count(),
      })
      .from(voters)
      .groupBy(voters.area, voters.wardNo)
      .limit(8);

    const recentSearches = await db
      .select()
      .from(searchHistory)
      .where(eq(searchHistory.userId, user.id))
      .orderBy(desc(searchHistory.createdAt))
      .limit(5);

    const recentImports = await db
      .select()
      .from(importBatches)
      .orderBy(desc(importBatches.createdAt))
      .limit(4);

    const [{ pendingOcr }] = await db
      .select({ pendingOcr: count() })
      .from(ocrDraftRecords)
      .where(eq(ocrDraftRecords.reviewStatus, 'pending'));

    const approvedDatasets = await db
      .select()
      .from(datasets)
      .where(and(eq(datasets.isActive, true), eq(datasets.offlineAllowed, true)));

    const deviceRow = req.deviceId
      ? await db
          .select()
          .from(deviceSessions)
          .where(
            and(
              eq(deviceSessions.userId, user.id),
              eq(deviceSessions.deviceId, req.deviceId)
            )
          )
          .limit(1)
      : [];

    const recentVoterRows = await db
      .select()
      .from(voters)
      .orderBy(desc(voters.updatedAt))
      .limit(5);

    res.json({
      totalRecords: Number(totalRecords),
      totalAreas: areaRows.length,
      totalWards: wardRows.length,
      totalDatasets: Number(totalDatasets),
      pendingOcrCount: Number(pendingOcr),
      genderBreakdown: genderCounts.map((g) => ({
        gender: g.gender,
        count: Number(g.count),
      })),
      wardBreakdown: wardBreakdown.map((w) => ({
        area: w.area,
        wardNo: w.wardNo,
        count: Number(w.count),
      })),
      recentSearches,
      recentImports,
      recentRecords: recentVoterRows.map((v) =>
        sanitizeVoterForUser(v, user.role, user.permissions)
      ),
      offlineApprovedDatasets: approvedDatasets,
      lastSyncAt: deviceRow[0]?.lastSyncAt ?? null,
    });
  } catch (error) {
    console.error('Dashboard summary error:', error);
    res.status(500).json({ error: 'Failed to load dashboard metrics.' });
  }
});

// ==================== VOTER FILTERS & SEARCH ====================

app.get('/api/voters/filters', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const allowedDistricts = user.permissions.allowedDistricts ?? [];

    const datasetRows = await db
      .select()
      .from(datasets)
      .where(eq(datasets.isActive, true))
      .orderBy(desc(datasets.createdAt));

    const whereClause =
      allowedDistricts.length > 0
        ? inArray(voters.district, allowedDistricts)
        : undefined;

    const distinctMeta = await db
      .selectDistinct({
        district: voters.district,
        upazila: voters.upazila,
        unionMunicipality: voters.unionMunicipality,
        wardNo: voters.wardNo,
        area: voters.area,
      })
      .from(voters)
      .where(whereClause);

    const districts = Array.from(new Set(distinctMeta.map((m) => m.district))).filter(Boolean);
    const upazilas = Array.from(new Set(distinctMeta.map((m) => m.upazila))).filter(Boolean);
    const unions = Array.from(new Set(distinctMeta.map((m) => m.unionMunicipality))).filter(Boolean);
    const wards = Array.from(new Set(distinctMeta.map((m) => m.wardNo))).filter(Boolean);
    const areas = Array.from(new Set(distinctMeta.map((m) => m.area))).filter(Boolean);

    res.json({
      districts,
      upazilas,
      unions,
      wards,
      areas,
      datasets: datasetRows,
    });
  } catch (error) {
    console.error('Filters lookup failed:', error);
    res.status(500).json({ error: 'Failed to load search filters.' });
  }
});

app.get('/api/voters/search', requireAuth, searchLimiter, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const q = String(req.query['q'] || '').trim();
    const voterName = String(req.query['voterName'] || '').trim();
    const voterNo = String(req.query['voterNo'] || '').trim();
    const serialNo = String(req.query['serialNo'] || '').trim();
    const area = String(req.query['area'] || '').trim();
    const wardNo = String(req.query['wardNo'] || '').trim();
    const unionMunicipality = String(req.query['unionMunicipality'] || '').trim();
    const upazila = String(req.query['upazila'] || '').trim();
    const district = String(req.query['district'] || '').trim();
    const gender = String(req.query['gender'] || '').trim();
    const houseAddress = String(req.query['houseAddress'] || '').trim();
    const fatherName = String(req.query['fatherName'] || '').trim();
    const motherName = String(req.query['motherName'] || '').trim();
    const dateOfBirth = String(req.query['dateOfBirth'] || '').trim();
    const parentsStatus = String(req.query['parentsStatus'] || '').trim();
    const datasetId = Number(req.query['datasetId'] || 0);
    const verificationStatus = String(req.query['verificationStatus'] || '').trim();
    const matchMode = String(req.query['matchMode'] || 'partial');
    const saveHistory = String(req.query['saveHistory'] || 'false') === 'true';

    const page = Math.max(1, Number(req.query['page'] || 1));
    const limit = Math.min(50, Math.max(1, Number(req.query['limit'] || 25)));
    const offset = (page - 1) * limit;

    const conditions: SQL[] = [];

    // Enforce district-level RBAC scoping on server
    const allowedDistricts = user.permissions.allowedDistricts ?? [];
    if (allowedDistricts.length > 0) {
      conditions.push(inArray(voters.district, allowedDistricts));
    }

    const canSearchSensitive =
      user.role === 'admin' || Boolean(user.permissions.canViewSensitive);

    if (q) {
      const normalizedQ = normalizeDigitsToEn(q).toLowerCase();
      conditions.push(
        or(
          ilike(voters.searchText, `%${normalizedQ}%`),
          ilike(voters.voterNameBn, `%${q}%`),
          ilike(voters.voterNameEn, `%${q}%`)
        )!
      );
    }

    const addTextFilter = (col: AnyPgColumn, val: string) => {
      if (!val) return;
      if (matchMode === 'exact') {
        conditions.push(eq(col, val));
      } else {
        conditions.push(ilike(col, `%${val}%`));
      }
    };

    if (voterName) {
      if (matchMode === 'exact') {
        conditions.push(
          or(eq(voters.voterNameBn, voterName), eq(voters.voterNameEn, voterName))!
        );
      } else {
        conditions.push(
          or(
            ilike(voters.voterNameBn, `%${voterName}%`),
            ilike(voters.voterNameEn, `%${voterName}%`)
          )!
        );
      }
    }

    if (voterNo) {
      const normVoter = normalizeDigitsToEn(voterNo).replace(/\s+/g, '');
      // Prevent unrestricted partial enumeration of voter IDs by low-privilege roles unless exact match
      if (!canSearchSensitive && normVoter.length < 6) {
        res.status(403).json({
          error: 'Enter at least 6 digits or request sensitive search clearance.',
        });
        return;
      }
      if (matchMode === 'exact') {
        conditions.push(eq(voters.voterNo, normVoter));
      } else {
        conditions.push(ilike(voters.voterNo, `%${normVoter}%`));
      }
    }

    if (serialNo) {
      const parsedSerial = parseSerialNumber(serialNo);
      if (matchMode === 'exact' && parsedSerial > 0) {
        conditions.push(eq(voters.serialNum, parsedSerial));
      } else {
        conditions.push(
          or(
            ilike(voters.serialNo, `%${serialNo}%`),
            parsedSerial > 0 ? eq(voters.serialNum, parsedSerial) : sql`false`
          )!
        );
      }
    }

    if (area && area !== 'all') addTextFilter(voters.area, area);
    if (wardNo && wardNo !== 'all') addTextFilter(voters.wardNo, wardNo);
    if (unionMunicipality && unionMunicipality !== 'all') {
      addTextFilter(voters.unionMunicipality, unionMunicipality);
    }
    if (upazila && upazila !== 'all') addTextFilter(voters.upazila, upazila);
    if (district && district !== 'all') addTextFilter(voters.district, district);
    if (gender && gender !== 'all') conditions.push(eq(voters.gender, gender));
    if (parentsStatus && parentsStatus !== 'all') {
      conditions.push(eq(voters.parentsStatus, parentsStatus));
    }
    if (datasetId > 0) conditions.push(eq(voters.datasetId, datasetId));
    if (verificationStatus && verificationStatus !== 'all') {
      conditions.push(eq(voters.verificationStatus, verificationStatus));
    }

    if (canSearchSensitive) {
      if (houseAddress) addTextFilter(voters.houseAddress, houseAddress);
      if (fatherName) addTextFilter(voters.fatherName, fatherName);
      if (motherName) addTextFilter(voters.motherName, motherName);
      if (dateOfBirth) {
        const normDob = normalizeDigitsToEn(dateOfBirth);
        addTextFilter(voters.dateOfBirth, normDob);
      }
    }

    const whereExpr = conditions.length > 0 ? and(...conditions) : undefined;

    const [{ total }] = await db
      .select({ total: count() })
      .from(voters)
      .where(whereExpr);

    const [{ grandTotal }] = await db.select({ grandTotal: count() }).from(voters);

    const rows = await db
      .select()
      .from(voters)
      .where(whereExpr)
      .orderBy(voters.serialNum, voters.id)
      .limit(limit)
      .offset(offset);

    if (saveHistory) {
      const { querySummary, maskedFilters } = maskSearchFilters({
        q,
        voterName,
        voterNo,
        serialNo,
        area,
        wardNo,
        unionMunicipality,
        upazila,
        district,
        gender,
        houseAddress,
        fatherName,
        motherName,
        dateOfBirth,
        parentsStatus,
      });

      await db.insert(searchHistory).values({
        userId: user.id,
        querySummary,
        filtersJson: maskedFilters,
        resultCount: Number(total),
      });
    }

    res.json({
      records: rows.map((r) => sanitizeVoterForUser(r, user.role, user.permissions)),
      total: Number(total),
      grandTotal: Number(grandTotal),
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(Number(total) / limit)),
    });
  } catch (error) {
    console.error('Voter search error:', error);
    res.status(500).json({ error: 'Search query failed.' });
  }
});

app.get('/api/voters/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid voter record ID.' });
      return;
    }

    const rows = await db.select().from(voters).where(eq(voters.id, id)).limit(1);
    const voter = rows[0];
    if (!voter) {
      res.status(404).json({ error: 'Record not found.' });
      return;
    }

    const user = req.authUser!;
    const allowedDistricts = user.permissions.allowedDistricts ?? [];
    if (allowedDistricts.length > 0 && !allowedDistricts.includes(voter.district)) {
      res.status(403).json({ error: 'Record is outside your authorized district.' });
      return;
    }

    const sanitized = sanitizeVoterForUser(voter, user.role, user.permissions);
    await writeAuditLog({
      userId: user.id,
      actorEmail: user.email,
      action: sanitized.isSensitiveMasked ? 'VIEW_RECORD' : 'VIEW_SENSITIVE',
      targetType: 'voter',
      targetId: String(voter.id),
      details: `Accessed voter record #${voter.serialNo}`,
      ipAddress: getClientIp(req),
    });

    res.json({ record: sanitized });
  } catch (error) {
    console.error('Get voter detail failed:', error);
    res.status(500).json({ error: 'Failed to load voter record.' });
  }
});

app.patch('/api/voters/:id', requireAuth, requirePermission('canImportOcr'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'Invalid record ID.' });
      return;
    }

    const existing = await db.select().from(voters).where(eq(voters.id, id)).limit(1);
    if (!existing[0]) {
      res.status(404).json({ error: 'Voter record not found.' });
      return;
    }

    const body = req.body ?? {};
    const nextSerialNo = String(body.serialNo ?? existing[0].serialNo);
    const nextVoterNo = normalizeDigitsToEn(String(body.voterNo ?? existing[0].voterNo));
    const nextNameBn = String(body.voterNameBn ?? existing[0].voterNameBn).trim();
    const nextNameEn = body.voterNameEn !== undefined ? String(body.voterNameEn).trim() : existing[0].voterNameEn;
    const nextFather = body.fatherName !== undefined ? String(body.fatherName).trim() : existing[0].fatherName;
    const nextMother = body.motherName !== undefined ? String(body.motherName).trim() : existing[0].motherName;
    const nextParentsStatus = String(body.parentsStatus ?? existing[0].parentsStatus);
    const nextDob = body.dateOfBirth !== undefined ? String(body.dateOfBirth).trim() : existing[0].dateOfBirth;
    const nextGender = String(body.gender ?? existing[0].gender);
    const nextOccupation = body.occupation !== undefined ? String(body.occupation).trim() : existing[0].occupation;
    const nextAddress = body.houseAddress !== undefined ? String(body.houseAddress).trim() : existing[0].houseAddress;
    const nextArea = String(body.area ?? existing[0].area).trim();
    const nextWard = String(body.wardNo ?? existing[0].wardNo).trim();
    const nextUnion = String(body.unionMunicipality ?? existing[0].unionMunicipality).trim();
    const nextUpazila = String(body.upazila ?? existing[0].upazila).trim();
    const nextDistrict = String(body.district ?? existing[0].district).trim();
    const nextStatus = String(body.verificationStatus ?? 'corrected');

    const [updated] = await db
      .update(voters)
      .set({
        serialNo: nextSerialNo,
        serialNum: parseSerialNumber(nextSerialNo),
        voterNo: nextVoterNo,
        voterNameBn: nextNameBn,
        voterNameEn: nextNameEn,
        fatherName: nextFather,
        motherName: nextMother,
        parentsStatus: nextParentsStatus,
        dateOfBirth: nextDob,
        gender: nextGender,
        occupation: nextOccupation,
        houseAddress: nextAddress,
        area: nextArea,
        wardNo: nextWard,
        unionMunicipality: nextUnion,
        upazila: nextUpazila,
        district: nextDistrict,
        verificationStatus: nextStatus,
        verifiedByUserId: req.authUser!.id,
        searchText: buildSearchText([
          nextSerialNo,
          nextVoterNo,
          nextNameBn,
          nextNameEn,
          nextFather,
          nextMother,
          nextAddress,
          nextArea,
          nextWard,
          nextUnion,
          nextUpazila,
          nextDistrict,
        ]),
        updatedAt: new Date(),
      })
      .where(eq(voters.id, id))
      .returning();

    await writeAuditLog({
      userId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'EDIT_RECORD',
      targetType: 'voter',
      targetId: String(id),
      details: `Updated/verified voter record #${updated.serialNo}`,
      ipAddress: getClientIp(req),
    });

    res.json({
      record: sanitizeVoterForUser(updated, req.authUser!.role, req.authUser!.permissions),
    });
  } catch (error) {
    console.error('Voter update error:', error);
    res.status(500).json({ error: 'Failed to update voter record.' });
  }
});

app.post('/api/voters/export', requireAuth, requirePermission('canExportExcel'), async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.map(Number).filter(Number.isFinite)
      : [];
    const datasetId = Number(req.body?.datasetId || 0);
    const wardNo = String(req.body?.wardNo || '').trim();
    const area = String(req.body?.area || '').trim();

    if (ids.length === 0 && datasetId === 0 && !wardNo && !area) {
      res.status(400).json({
        error:
          'Bulk export of the entire database is prohibited. Select specific records or filter by dataset/ward/area.',
      });
      return;
    }

    const conditions: SQL[] = [];
    if (ids.length > 0) conditions.push(inArray(voters.id, ids.slice(0, 500)));
    if (datasetId > 0) conditions.push(eq(voters.datasetId, datasetId));
    if (wardNo && wardNo !== 'all') conditions.push(eq(voters.wardNo, wardNo));
    if (area && area !== 'all') conditions.push(eq(voters.area, area));

    const allowedDistricts = user.permissions.allowedDistricts ?? [];
    if (allowedDistricts.length > 0) {
      conditions.push(inArray(voters.district, allowedDistricts));
    }

    const rows = await db
      .select()
      .from(voters)
      .where(and(...conditions))
      .orderBy(voters.serialNum, voters.id)
      .limit(1000);

    await writeAuditLog({
      userId: user.id,
      actorEmail: user.email,
      action: 'EXPORT_EXCEL',
      targetType: 'voters',
      targetId: datasetId ? `dataset:${datasetId}` : 'filtered',
      details: `Exported ${rows.length} authorized voter records`,
      ipAddress: getClientIp(req),
      severity: 'warning',
    });

    res.json({
      records: rows.map((r) => sanitizeVoterForUser(r, user.role, user.permissions)),
    });
  } catch (error) {
    console.error('Export failed:', error);
    res.status(500).json({ error: 'Export failed.' });
  }
});

// ==================== BENGALI PDF OCR EXTRACTION & VERIFICATION ====================

app.get('/api/ocr/jobs', requireAuth, requirePermission('canImportOcr'), async (_req, res) => {
  try {
    const jobs = await db.select().from(ocrJobs).orderBy(desc(ocrJobs.createdAt)).limit(30);
    res.json({ jobs });
  } catch (error) {
    console.error('List OCR jobs failed:', error);
    res.status(500).json({ error: 'Failed to load OCR jobs.' });
  }
});

app.post('/api/ocr/jobs', requireAuth, requirePermission('canImportOcr'), async (req: AuthRequest, res) => {
  try {
    const fileName = String(req.body?.fileName || 'voter-roll.pdf').trim();
    const totalPages = Math.max(1, Number(req.body?.totalPages || 1));
    let datasetId = Number(req.body?.datasetId || 0);

    if (!datasetId) {
      const district = String(req.body?.district || 'লক্ষ্মীপুর').trim();
      const upazila = String(req.body?.upazila || 'লক্ষ্মীপুর সদর').trim();
      const unionMunicipality = String(req.body?.unionMunicipality || 'লাহারকান্দি ইউনিয়ন').trim();
      const wardNo = String(req.body?.wardNo || '৩').trim();
      const area = String(req.body?.area || '').trim();

      const [newDataset] = await db
        .insert(datasets)
        .values({
          name: String(req.body?.datasetName || `${fileName.replace(/\.pdf$/i, '')} (${district})`),
          sourceAuthority: String(
            req.body?.sourceAuthority || 'Authorized PDF OCR Import'
          ),
          version: 'v1.0-ocr',
          district,
          upazila,
          unionMunicipality,
          wardNo,
          area: area || null,
          isActive: true,
          offlineAllowed: false,
          importedByUserId: req.authUser!.id,
        })
        .returning();
      datasetId = newDataset.id;
    }

    const [job] = await db
      .insert(ocrJobs)
      .values({
        fileName,
        datasetId,
        totalPages,
        processedPages: 0,
        extractedCount: 0,
        verifiedCount: 0,
        status: 'processing',
        uploadedByUserId: req.authUser!.id,
      })
      .returning();

    res.json({ job });
  } catch (error) {
    console.error('Create OCR job failed:', error);
    res.status(500).json({ error: 'Failed to create OCR extraction job.' });
  }
});

app.post('/api/ocr/jobs/:jobId/extract-page', requireAuth, requirePermission('canImportOcr'), async (req: AuthRequest, res) => {
  try {
    const jobId = Number(req.params['jobId']);
    const pageNumber = Math.max(1, Number(req.body?.pageNumber || 1));
    const imageBase64 = String(req.body?.imageBase64 || '');
    const mimeType = String(req.body?.mimeType || 'image/png');
    const context = req.body?.context ?? {};

    if (!Number.isFinite(jobId) || !imageBase64) {
      res.status(400).json({ error: 'Valid jobId and page image data are required.' });
      return;
    }

    const [job] = await db.select().from(ocrJobs).where(eq(ocrJobs.id, jobId)).limit(1);
    if (!job) {
      res.status(404).json({ error: 'OCR job not found.' });
      return;
    }

    const extracted = await extractBengaliVotersFromImage(imageBase64, mimeType, context);

    const insertedDrafts = extracted.voters.length
      ? await db
          .insert(ocrDraftRecords)
          .values(
            extracted.voters.map((v) => ({
              jobId,
              pageNumber,
              serialNo: v.serialNo,
              voterNo: v.voterNo,
              voterNameBn: v.voterNameBn,
              voterNameEn: v.voterNameEn,
              fatherName: v.fatherName,
              motherName: v.motherName,
              parentsStatus: v.parentsStatus,
              dateOfBirth: v.dateOfBirth,
              gender: v.gender,
              occupation: v.occupation,
              houseAddress: v.houseAddress,
              area: v.area,
              wardNo: v.wardNo,
              unionMunicipality: v.unionMunicipality,
              upazila: v.upazila,
              district: v.district,
              confidence: v.confidence,
              hasWarning: v.hasWarning,
              warningReason: v.warningReason,
              reviewStatus: 'pending',
            }))
          )
          .returning()
      : [];

    const nextProcessed = Math.min(job.totalPages, job.processedPages + 1);
    const nextExtracted = job.extractedCount + insertedDrafts.length;
    const nextStatus = nextProcessed >= job.totalPages ? 'needs_review' : 'processing';

    const [updatedJob] = await db
      .update(ocrJobs)
      .set({
        processedPages: nextProcessed,
        extractedCount: nextExtracted,
        status: nextStatus,
        updatedAt: new Date(),
      })
      .where(eq(ocrJobs.id, jobId))
      .returning();

    await writeAuditLog({
      userId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'OCR_EXTRACT',
      targetType: 'ocr_job',
      targetId: String(jobId),
      details: `Extracted ${insertedDrafts.length} Bengali voter records from page ${pageNumber}`,
      ipAddress: getClientIp(req),
    });

    res.json({
      job: updatedJob,
      detectedHeader: extracted.detectedHeader,
      drafts: insertedDrafts,
    });
  } catch (error) {
    console.error('OCR page extraction error:', error);
    const message = error instanceof Error ? error.message : 'OCR extraction failed.';
    res.status(500).json({ error: message });
  }
});

app.get('/api/ocr/jobs/:jobId/drafts', requireAuth, requirePermission('canImportOcr'), async (req: AuthRequest, res) => {
  try {
    const jobId = Number(req.params['jobId']);
    const [job] = await db.select().from(ocrJobs).where(eq(ocrJobs.id, jobId)).limit(1);
    if (!job) {
      res.status(404).json({ error: 'OCR job not found.' });
      return;
    }

    const drafts = await db
      .select()
      .from(ocrDraftRecords)
      .where(eq(ocrDraftRecords.jobId, jobId))
      .orderBy(ocrDraftRecords.pageNumber, ocrDraftRecords.id);

    res.json({ job, drafts });
  } catch (error) {
    console.error('Load OCR drafts failed:', error);
    res.status(500).json({ error: 'Failed to load extracted drafts.' });
  }
});

app.patch('/api/ocr/drafts/:draftId', requireAuth, requirePermission('canImportOcr'), async (req: AuthRequest, res) => {
  try {
    const draftId = Number(req.params['draftId']);
    const body = req.body ?? {};

    const cleanVoterNo = body.voterNo !== undefined
      ? normalizeDigitsToEn(String(body.voterNo)).replace(/\s+/g, '')
      : undefined;

    const [updated] = await db
      .update(ocrDraftRecords)
      .set({
        ...(body.serialNo !== undefined ? { serialNo: String(body.serialNo) } : {}),
        ...(cleanVoterNo !== undefined ? { voterNo: cleanVoterNo } : {}),
        ...(body.voterNameBn !== undefined ? { voterNameBn: String(body.voterNameBn) } : {}),
        ...(body.voterNameEn !== undefined ? { voterNameEn: String(body.voterNameEn) } : {}),
        ...(body.fatherName !== undefined ? { fatherName: String(body.fatherName) } : {}),
        ...(body.motherName !== undefined ? { motherName: String(body.motherName) } : {}),
        ...(body.parentsStatus !== undefined ? { parentsStatus: String(body.parentsStatus) } : {}),
        ...(body.dateOfBirth !== undefined ? { dateOfBirth: String(body.dateOfBirth) } : {}),
        ...(body.gender !== undefined ? { gender: String(body.gender) } : {}),
        ...(body.occupation !== undefined ? { occupation: String(body.occupation) } : {}),
        ...(body.houseAddress !== undefined ? { houseAddress: String(body.houseAddress) } : {}),
        ...(body.area !== undefined ? { area: String(body.area) } : {}),
        ...(body.wardNo !== undefined ? { wardNo: String(body.wardNo) } : {}),
        ...(body.unionMunicipality !== undefined ? { unionMunicipality: String(body.unionMunicipality) } : {}),
        ...(body.upazila !== undefined ? { upazila: String(body.upazila) } : {}),
        ...(body.district !== undefined ? { district: String(body.district) } : {}),
        ...(body.reviewStatus !== undefined ? { reviewStatus: String(body.reviewStatus) } : { reviewStatus: 'corrected' }),
        hasWarning: Boolean(body.hasWarning ?? false),
        warningReason: body.hasWarning ? String(body.warningReason || '') : null,
      })
      .where(eq(ocrDraftRecords.id, draftId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Draft record not found.' });
      return;
    }

    res.json({ draft: updated });
  } catch (error) {
    console.error('Update OCR draft failed:', error);
    res.status(500).json({ error: 'Failed to update OCR draft.' });
  }
});

app.post('/api/ocr/jobs/:jobId/commit', requireAuth, requirePermission('canImportOcr'), async (req: AuthRequest, res) => {
  try {
    const jobId = Number(req.params['jobId']);
    const [job] = await db.select().from(ocrJobs).where(eq(ocrJobs.id, jobId)).limit(1);
    if (!job) {
      res.status(404).json({ error: 'OCR job not found.' });
      return;
    }

    const drafts = await db
      .select()
      .from(ocrDraftRecords)
      .where(
        and(
          eq(ocrDraftRecords.jobId, jobId),
          inArray(ocrDraftRecords.reviewStatus, ['pending', 'corrected', 'approved'])
        )
      );

    let committed = 0;
    let duplicates = 0;

    for (const draft of drafts) {
      if (draft.committedVoterId) continue;
      const cleanVoterNo = normalizeDigitsToEn(draft.voterNo || '').trim();
      if (!cleanVoterNo || !draft.voterNameBn) continue;

      const existing = await db
        .select({ id: voters.id })
        .from(voters)
        .where(eq(voters.voterNo, cleanVoterNo))
        .limit(1);

      if (existing[0]) {
        duplicates += 1;
        await db
          .update(ocrDraftRecords)
          .set({
            reviewStatus: 'rejected',
            hasWarning: true,
            warningReason: 'Duplicate Voter No already exists in database',
          })
          .where(eq(ocrDraftRecords.id, draft.id));
        continue;
      }

      const [inserted] = await db
        .insert(voters)
        .values({
          datasetId: job.datasetId,
          serialNo: draft.serialNo || '0',
          serialNum: parseSerialNumber(draft.serialNo || '0'),
          voterNo: cleanVoterNo,
          voterNameBn: draft.voterNameBn,
          voterNameEn: draft.voterNameEn || '',
          fatherName: draft.fatherName || '',
          motherName: draft.motherName || '',
          parentsStatus: draft.parentsStatus || 'both_alive',
          dateOfBirth: draft.dateOfBirth || '',
          gender: draft.gender || 'male',
          occupation: draft.occupation || '',
          houseAddress: draft.houseAddress || '',
          area: draft.area || 'Unknown',
          wardNo: draft.wardNo || '1',
          unionMunicipality: draft.unionMunicipality || 'Unknown',
          upazila: draft.upazila || 'Unknown',
          district: draft.district || 'Unknown',
          sourceType: 'ocr_pdf',
          ocrConfidence: draft.confidence,
          verificationStatus:
            draft.reviewStatus === 'corrected' ? 'corrected' : 'verified',
          verifiedByUserId: req.authUser!.id,
          searchText: buildSearchText([
            draft.serialNo,
            cleanVoterNo,
            draft.voterNameBn,
            draft.voterNameEn,
            draft.fatherName,
            draft.motherName,
            draft.houseAddress,
            draft.area,
            draft.wardNo,
            draft.unionMunicipality,
            draft.upazila,
            draft.district,
          ]),
        })
        .returning();

      await db
        .update(ocrDraftRecords)
        .set({
          reviewStatus: 'approved',
          committedVoterId: inserted.id,
        })
        .where(eq(ocrDraftRecords.id, draft.id));

      committed += 1;
    }

    if (job.datasetId) {
      const [{ total }] = await db
        .select({ total: count() })
        .from(voters)
        .where(eq(voters.datasetId, job.datasetId));

      await db
        .update(datasets)
        .set({ recordCount: Number(total) })
        .where(eq(datasets.id, job.datasetId));
    }

    await db
      .update(ocrJobs)
      .set({
        verifiedCount: job.verifiedCount + committed,
        status: 'completed',
        updatedAt: new Date(),
      })
      .where(eq(ocrJobs.id, jobId));

    await db.insert(importBatches).values({
      datasetId: job.datasetId,
      fileName: job.fileName,
      format: 'pdf_ocr',
      totalRows: drafts.length,
      insertedRows: committed,
      duplicateRows: duplicates,
      errorRows: 0,
      status: 'completed',
      importedByUserId: req.authUser!.id,
    });

    await writeAuditLog({
      userId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'OCR_VERIFY',
      targetType: 'ocr_job',
      targetId: String(jobId),
      details: `Verified and committed ${committed} voter records (${duplicates} duplicates skipped)`,
      ipAddress: getClientIp(req),
    });

    res.json({ committed, duplicates });
  } catch (error) {
    console.error('Commit OCR job failed:', error);
    res.status(500).json({ error: 'Failed to commit verified records.' });
  }
});

// ==================== DATA IMPORT & DATASET MANAGEMENT ====================

app.get('/api/datasets', requireAuth, async (_req, res) => {
  try {
    const list = await db.select().from(datasets).orderBy(desc(datasets.createdAt));
    const batches = await db
      .select()
      .from(importBatches)
      .orderBy(desc(importBatches.createdAt))
      .limit(20);
    res.json({ datasets: list, batches });
  } catch (error) {
    console.error('Load datasets failed:', error);
    res.status(500).json({ error: 'Failed to load authorized datasets.' });
  }
});

app.patch('/api/datasets/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = req.body ?? {};
    const [updated] = await db
      .update(datasets)
      .set({
        ...(body.isActive !== undefined ? { isActive: Boolean(body.isActive) } : {}),
        ...(body.offlineAllowed !== undefined ? { offlineAllowed: Boolean(body.offlineAllowed) } : {}),
        ...(body.version !== undefined ? { version: String(body.version) } : {}),
        ...(body.retentionDays !== undefined ? { retentionDays: Math.max(7, Number(body.retentionDays)) } : {}),
      })
      .where(eq(datasets.id, id))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }

    await writeAuditLog({
      userId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'DATASET_UPDATE',
      targetType: 'dataset',
      targetId: String(id),
      details: `Updated dataset "${updated.name}" (offlineAllowed=${updated.offlineAllowed}, version=${updated.version})`,
      ipAddress: getClientIp(req),
    });

    res.json({ dataset: updated });
  } catch (error) {
    console.error('Update dataset failed:', error);
    res.status(500).json({ error: 'Failed to update dataset.' });
  }
});

app.post('/api/datasets/:id/backup', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const [dataset] = await db.select().from(datasets).where(eq(datasets.id, id)).limit(1);
    if (!dataset) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }

    const rows = await db
      .select()
      .from(voters)
      .where(eq(voters.datasetId, id))
      .orderBy(voters.serialNum, voters.id)
      .limit(5000);

    await writeAuditLog({
      userId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'DATASET_BACKUP',
      targetType: 'dataset',
      targetId: String(id),
      details: `Generated administrative backup for "${dataset.name}" (${rows.length} rows)`,
      ipAddress: getClientIp(req),
      severity: 'warning',
    });

    res.json({
      backupVersion: dataset.version,
      exportedAt: new Date().toISOString(),
      dataset,
      records: rows,
    });
  } catch (error) {
    console.error('Dataset backup failed:', error);
    res.status(500).json({ error: 'Backup generation failed.' });
  }
});

app.post('/api/import/batch', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const fileName = String(req.body?.fileName || 'import.csv');
    const format = String(req.body?.format || 'csv');
    const datasetName = String(req.body?.datasetName || fileName);
    const sourceAuthority = String(req.body?.sourceAuthority || 'Authorized Official Import');
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];

    if (rows.length === 0) {
      res.status(400).json({ error: 'No rows provided for import.' });
      return;
    }

    let datasetId = Number(req.body?.datasetId || 0);
    if (!datasetId) {
      const first = rows[0] ?? {};
      const [created] = await db
        .insert(datasets)
        .values({
          name: datasetName,
          sourceAuthority,
          version: 'v1.0',
          district: String(first.district || req.body?.district || 'লক্ষ্মীপুর'),
          upazila: String(first.upazila || req.body?.upazila || 'লক্ষ্মীপুর সদর'),
          unionMunicipality: String(
            first.unionMunicipality || req.body?.unionMunicipality || 'লাহারকান্দি ইউনিয়ন'
          ),
          wardNo: String(first.wardNo || req.body?.wardNo || '৩'),
          area: String(first.area || req.body?.area || ''),
          isActive: true,
          offlineAllowed: false,
          importedByUserId: req.authUser!.id,
        })
        .returning();
      datasetId = created.id;
    }

    let insertedRows = 0;
    let duplicateRows = 0;
    const errorReport: Array<{ row: number; reason: string }> = [];

    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i] ?? {};
      const voterNameBn = String(raw.voterNameBn || raw.name || '').trim();
      const voterNo = normalizeDigitsToEn(String(raw.voterNo || raw.nid || '')).trim();
      const serialNo = String(raw.serialNo || i + 1).trim();

      if (!voterNameBn || !voterNo) {
        errorReport.push({
          row: i + 1,
          reason: 'Missing required voter name or voter number',
        });
        continue;
      }

      const dup = await db
        .select({ id: voters.id })
        .from(voters)
        .where(eq(voters.voterNo, voterNo))
        .limit(1);

      if (dup[0]) {
        duplicateRows += 1;
        continue;
      }

      const areaVal = String(raw.area || req.body?.area || 'General').trim();
      const wardVal = String(raw.wardNo || req.body?.wardNo || '1').trim();
      const unionVal = String(raw.unionMunicipality || req.body?.unionMunicipality || 'General').trim();
      const upazilaVal = String(raw.upazila || req.body?.upazila || 'General').trim();
      const districtVal = String(raw.district || req.body?.district || 'General').trim();

      await db.insert(voters).values({
        datasetId,
        serialNo,
        serialNum: parseSerialNumber(serialNo),
        voterNo,
        voterNameBn,
        voterNameEn: String(raw.voterNameEn || '').trim(),
        fatherName: String(raw.fatherName || '').trim(),
        motherName: String(raw.motherName || '').trim(),
        parentsStatus: String(raw.parentsStatus || 'both_alive'),
        dateOfBirth: String(raw.dateOfBirth || '').trim(),
        gender: String(raw.gender || 'male').toLowerCase().includes('f') || String(raw.gender || '').includes('মহিলা')
          ? 'female'
          : 'male',
        occupation: String(raw.occupation || '').trim(),
        houseAddress: String(raw.houseAddress || '').trim(),
        area: areaVal,
        wardNo: wardVal,
        unionMunicipality: unionVal,
        upazila: upazilaVal,
        district: districtVal,
        sourceType: format,
        verificationStatus: 'verified',
        verifiedByUserId: req.authUser!.id,
        searchText: buildSearchText([
          serialNo,
          voterNo,
          voterNameBn,
          raw.voterNameEn,
          raw.fatherName,
          raw.motherName,
          raw.houseAddress,
          areaVal,
          wardVal,
          unionVal,
          upazilaVal,
          districtVal,
        ]),
      });

      insertedRows += 1;
    }

    const [{ total }] = await db
      .select({ total: count() })
      .from(voters)
      .where(eq(voters.datasetId, datasetId));

    await db
      .update(datasets)
      .set({ recordCount: Number(total) })
      .where(eq(datasets.id, datasetId));

    const [batch] = await db
      .insert(importBatches)
      .values({
        datasetId,
        fileName,
        format,
        totalRows: rows.length,
        insertedRows,
        duplicateRows,
        errorRows: errorReport.length,
        errorReportJson: errorReport,
        status: 'completed',
        importedByUserId: req.authUser!.id,
      })
      .returning();

    await writeAuditLog({
      userId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'IMPORT_DATA',
      targetType: 'import_batch',
      targetId: String(batch.id),
      details: `Imported ${insertedRows}/${rows.length} rows from ${fileName} (${duplicateRows} duplicates, ${errorReport.length} errors)`,
      ipAddress: getClientIp(req),
    });

    res.json({ batch });
  } catch (error) {
    console.error('Batch import failed:', error);
    res.status(500).json({ error: 'Import failed.' });
  }
});

// ==================== BOOKMARKS & SEARCH HISTORY ====================

app.get('/api/bookmark-groups', requireAuth, async (req: AuthRequest, res) => {
  const groups = await db
    .select()
    .from(bookmarkGroups)
    .where(eq(bookmarkGroups.userId, req.authUser!.id))
    .orderBy(bookmarkGroups.createdAt);
  res.json({ groups });
});

app.post('/api/bookmark-groups', requireAuth, async (req: AuthRequest, res) => {
  const name = String(req.body?.name || '').trim();
  const color = String(req.body?.color || '#1d4ed8').trim();
  if (!name) {
    res.status(400).json({ error: 'Group name is required.' });
    return;
  }
  const [group] = await db
    .insert(bookmarkGroups)
    .values({ userId: req.authUser!.id, name, color })
    .returning();
  res.json({ group });
});

app.delete('/api/bookmark-groups/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  await db
    .delete(bookmarkGroups)
    .where(and(eq(bookmarkGroups.id, id), eq(bookmarkGroups.userId, req.authUser!.id)));
  res.json({ success: true });
});

app.get('/api/bookmarks', requireAuth, async (req: AuthRequest, res) => {
  const user = req.authUser!;
  const rows = await db
    .select({
      bookmark: bookmarks,
      voter: voters,
      group: bookmarkGroups,
    })
    .from(bookmarks)
    .innerJoin(voters, eq(bookmarks.voterId, voters.id))
    .leftJoin(bookmarkGroups, eq(bookmarks.groupId, bookmarkGroups.id))
    .where(eq(bookmarks.userId, user.id))
    .orderBy(desc(bookmarks.createdAt));

  res.json({
    bookmarks: rows.map((r) => ({
      id: r.bookmark.id,
      voterId: r.bookmark.voterId,
      groupId: r.bookmark.groupId,
      groupName: r.group?.name ?? null,
      groupColor: r.group?.color ?? null,
      note: r.bookmark.note ?? '',
      createdAt: r.bookmark.createdAt,
      voter: sanitizeVoterForUser(r.voter, user.role, user.permissions),
    })),
  });
});

app.post('/api/bookmarks', requireAuth, async (req: AuthRequest, res) => {
  const voterId = Number(req.body?.voterId);
  const groupId = req.body?.groupId ? Number(req.body.groupId) : null;
  const note = String(req.body?.note || '').trim();
  if (!Number.isFinite(voterId)) {
    res.status(400).json({ error: 'Valid voterId is required.' });
    return;
  }

  const existing = await db
    .select()
    .from(bookmarks)
    .where(
      and(eq(bookmarks.userId, req.authUser!.id), eq(bookmarks.voterId, voterId))
    )
    .limit(1);

  if (existing[0]) {
    const [updated] = await db
      .update(bookmarks)
      .set({ groupId, note })
      .where(eq(bookmarks.id, existing[0].id))
      .returning();
    res.json({ bookmark: updated });
    return;
  }

  const [created] = await db
    .insert(bookmarks)
    .values({
      userId: req.authUser!.id,
      voterId,
      groupId,
      note,
    })
    .returning();
  res.json({ bookmark: created });
});

app.patch('/api/bookmarks/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  const [updated] = await db
    .update(bookmarks)
    .set({
      ...(req.body?.groupId !== undefined ? { groupId: req.body.groupId ? Number(req.body.groupId) : null } : {}),
      ...(req.body?.note !== undefined ? { note: String(req.body.note) } : {}),
    })
    .where(and(eq(bookmarks.id, id), eq(bookmarks.userId, req.authUser!.id)))
    .returning();
  res.json({ bookmark: updated });
});

app.delete('/api/bookmarks/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  await db
    .delete(bookmarks)
    .where(and(eq(bookmarks.id, id), eq(bookmarks.userId, req.authUser!.id)));
  res.json({ success: true });
});

app.get('/api/history', requireAuth, async (req: AuthRequest, res) => {
  const history = await db
    .select()
    .from(searchHistory)
    .where(eq(searchHistory.userId, req.authUser!.id))
    .orderBy(desc(searchHistory.createdAt))
    .limit(50);
  res.json({ history });
});

app.delete('/api/history/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  await db
    .delete(searchHistory)
    .where(and(eq(searchHistory.id, id), eq(searchHistory.userId, req.authUser!.id)));
  res.json({ success: true });
});

app.delete('/api/history', requireAuth, async (req: AuthRequest, res) => {
  await db.delete(searchHistory).where(eq(searchHistory.userId, req.authUser!.id));
  res.json({ success: true });
});

// ==================== OFFLINE SYNC (APPROVED DATASETS ONLY) ====================

app.post('/api/offline/sync', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const datasetId = Number(req.body?.datasetId || 0);
    const pendingNotes = Array.isArray(req.body?.pendingBookmarkNotes)
      ? req.body.pendingBookmarkNotes
      : [];

    // Sync any offline queued bookmark note changes
    for (const item of pendingNotes) {
      if (item?.voterId && typeof item.note === 'string') {
        const existing = await db
          .select()
          .from(bookmarks)
          .where(
            and(
              eq(bookmarks.userId, user.id),
              eq(bookmarks.voterId, Number(item.voterId))
            )
          )
          .limit(1);
        if (existing[0]) {
          await db
            .update(bookmarks)
            .set({ note: item.note })
            .where(eq(bookmarks.id, existing[0].id));
        } else {
          await db.insert(bookmarks).values({
            userId: user.id,
            voterId: Number(item.voterId),
            note: item.note,
          });
        }
      }
    }

    // Check explicit admin approval on the requested dataset
    const approvedList = await db
      .select()
      .from(datasets)
      .where(
        and(
          eq(datasets.isActive, true),
          eq(datasets.offlineAllowed, true),
          datasetId > 0 ? eq(datasets.id, datasetId) : sql`true`
        )
      )
      .limit(1);

    const targetDataset = approvedList[0];
    if (!targetDataset) {
      res.status(403).json({
        error: 'No offline-approved dataset available. An administrator must approve a ward dataset for offline caching.',
      });
      return;
    }

    // Strict cap: minimum necessary records (max 500 per approved ward dataset)
    const rows = await db
      .select()
      .from(voters)
      .where(eq(voters.datasetId, targetDataset.id))
      .orderBy(voters.serialNum, voters.id)
      .limit(500);

    const now = new Date();
    if (req.deviceId) {
      await db
        .update(deviceSessions)
        .set({ lastSyncAt: now, lastActiveAt: now })
        .where(
          and(
            eq(deviceSessions.userId, user.id),
            eq(deviceSessions.deviceId, req.deviceId)
          )
        );
    }

    await writeAuditLog({
      userId: user.id,
      actorEmail: user.email,
      action: 'OFFLINE_SYNC',
      targetType: 'dataset',
      targetId: String(targetDataset.id),
      details: `Synced ${rows.length} approved offline records from "${targetDataset.name}"`,
      ipAddress: getClientIp(req),
    });

    res.json({
      dataset: targetDataset,
      syncedAt: now.toISOString(),
      records: rows.map((r) => sanitizeVoterForUser(r, user.role, user.permissions)),
    });
  } catch (error) {
    console.error('Offline sync error:', error);
    res.status(500).json({ error: 'Offline synchronization failed.' });
  }
});

// ==================== ADMIN PANEL ROUTES ====================

app.get('/api/admin/users', requireAuth, requireAdmin, async (_req, res) => {
  const list = await db
    .select({
      id: users.id,
      uid: users.uid,
      email: users.email,
      username: users.username,
      displayName: users.displayName,
      role: users.role,
      permissions: users.permissions,
      isActive: users.isActive,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(desc(users.createdAt));

  res.json({ users: list });
});

app.post('/api/admin/users', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const displayName = String(req.body?.displayName || '').trim();
    const password = String(req.body?.password || '');
    const role = String(req.body?.role || 'viewer');
    const customPermissions = req.body?.permissions as Partial<UserPermissions> | undefined;

    if (!username || !displayName || password.length < 8) {
      res.status(400).json({
        error: 'Username, display name, and password (8+ chars) are required.',
      });
      return;
    }

    const basePerms = DEFAULT_ROLE_PERMISSIONS[role] ?? DEFAULT_ROLE_PERMISSIONS.viewer;
    const mergedPerms: UserPermissions = {
      ...basePerms,
      ...(customPermissions ?? {}),
    };

    const [created] = await db
      .insert(users)
      .values({
        uid: `local:${username}`,
        username,
        email: email || `${username}@votersearch.local`,
        displayName,
        passwordHash: hashPassword(password),
        role,
        permissions: mergedPerms,
        isActive: true,
      })
      .returning({
        id: users.id,
        uid: users.uid,
        email: users.email,
        username: users.username,
        displayName: users.displayName,
        role: users.role,
        permissions: users.permissions,
        isActive: users.isActive,
        createdAt: users.createdAt,
      });

    await writeAuditLog({
      userId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'USER_CREATE',
      targetType: 'user',
      targetId: String(created.id),
      details: `Created user ${username} with role ${role}`,
      ipAddress: getClientIp(req),
    });

    res.json({ user: created });
  } catch (error) {
    console.error('Create user failed:', error);
    res.status(500).json({ error: 'Could not create user (username may already exist).' });
  }
});

app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = req.body ?? {};
    const updates: Record<string, unknown> = { updatedAt: new Date() };

    if (body.displayName !== undefined) updates.displayName = String(body.displayName);
    if (body.role !== undefined) updates.role = String(body.role);
    if (body.permissions !== undefined) updates.permissions = body.permissions;
    if (body.isActive !== undefined) updates.isActive = Boolean(body.isActive);
    if (body.newPassword && String(body.newPassword).length >= 8) {
      updates.passwordHash = hashPassword(String(body.newPassword));
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, id))
      .returning({
        id: users.id,
        uid: users.uid,
        email: users.email,
        username: users.username,
        displayName: users.displayName,
        role: users.role,
        permissions: users.permissions,
        isActive: users.isActive,
        lastLoginAt: users.lastLoginAt,
      });

    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    await writeAuditLog({
      userId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'USER_UPDATE',
      targetType: 'user',
      targetId: String(id),
      details: `Updated user ${updated.email} (role=${updated.role}, active=${updated.isActive})`,
      ipAddress: getClientIp(req),
      severity: updated.isActive ? 'info' : 'warning',
    });

    res.json({ user: updated });
  } catch (error) {
    console.error('Update user failed:', error);
    res.status(500).json({ error: 'Failed to update user.' });
  }
});

app.delete('/api/admin/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  if (id === req.authUser!.id) {
    res.status(400).json({ error: 'You cannot delete your own active admin account.' });
    return;
  }
  await db.delete(users).where(eq(users.id, id));
  await writeAuditLog({
    userId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    action: 'USER_DELETE',
    targetType: 'user',
    targetId: String(id),
    details: `Deleted user ID ${id}`,
    ipAddress: getClientIp(req),
    severity: 'critical',
  });
  res.json({ success: true });
});

app.get('/api/admin/devices', requireAuth, requireAdmin, async (_req, res) => {
  const rows = await db
    .select({
      device: deviceSessions,
      userEmail: users.email,
      userName: users.displayName,
    })
    .from(deviceSessions)
    .innerJoin(users, eq(deviceSessions.userId, users.id))
    .orderBy(desc(deviceSessions.lastActiveAt))
    .limit(50);

  res.json({
    devices: rows.map((r) => ({
      ...r.device,
      userEmail: r.userEmail,
      userName: r.userName,
    })),
  });
});

app.post('/api/admin/devices/:id/revoke', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  const revoke = Boolean(req.body?.isRevoked ?? true);
  const [updated] = await db
    .update(deviceSessions)
    .set({ isRevoked: revoke, offlineApproved: revoke ? false : true })
    .where(eq(deviceSessions.id, id))
    .returning();

  await writeAuditLog({
    userId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    action: 'DEVICE_REVOKE',
    targetType: 'device',
    targetId: String(id),
    details: `${revoke ? 'Revoked' : 'Restored'} device access (${updated?.deviceLabel || id})`,
    ipAddress: getClientIp(req),
    severity: revoke ? 'critical' : 'info',
  });

  res.json({ device: updated });
});

app.get('/api/admin/audit-logs', requireAuth, requireAdmin, async (req, res) => {
  const severity = String(req.query['severity'] || 'all');
  const logs = await db
    .select()
    .from(auditLogs)
    .where(severity !== 'all' ? eq(auditLogs.severity, severity) : undefined)
    .orderBy(desc(auditLogs.createdAt))
    .limit(100);
  res.json({ logs });
});

// ==================== VITE / STATIC SERVING ====================

async function startServer() {
  const isProd = process.env['NODE_ENV'] === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) return next();
        let code = result.code;
        const transportStart = code.indexOf('const transport = normalizeModuleRunnerTransport(');
        const transportEnd = code.indexOf('let willUnload = false;', transportStart);
        if (transportStart !== -1 && transportEnd !== -1) {
          code =
            code.slice(0, transportStart) +
            'const transport = normalizeModuleRunnerTransport({ connect() {}, send() {}, disconnect() {} });\n' +
            code.slice(transportEnd);
        }
        res.setHeader('Content-Type', 'application/javascript');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(code);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Voter List Premium Search server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
