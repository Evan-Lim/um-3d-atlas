import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  OperationType,
  auth,
  db,
  ensureContributorAuth,
  handleFirestoreError,
  isAtlasAdminUser,
} from './firebase';
import {
  REPORT_CATEGORIES,
  type CampusReport,
  type CommunityPlace,
  type CommunityPlaceCategory,
  type CommunityPlaceStatus,
  type ReportCategory,
  type ReportSeverity,
} from '../types/community';
import { isWithinUmCampusBounds, sanitizeExternalHttpsUrl } from '../utils/googleMapsBridge';

const REPORTS_COLLECTION = 'campus_reports';
const PLACES_COLLECTION = 'community_places';

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function toNullableMillis(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  return toMillis(val);
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function getPublicAuthorName(user: User | null): string {
  if (!user || user.isAnonymous) {
    return 'Anonymous Student';
  }
  const raw = (user.displayName || 'UM Student').trim();
  // Never expose raw email addresses in public Firestore documents
  const cleaned = raw.includes('@') ? raw.split('@')[0] : raw;
  return (cleaned || 'UM Student').slice(0, 64);
}

function mapReportDoc(snap: QueryDocumentSnapshot<DocumentData>): CampusReport {
  const d = snap.data();
  return {
    id: snap.id,
    category: (d.category as ReportCategory) || 'facility_status',
    title: String(d.title || ''),
    description: String(d.description || ''),
    severity: (d.severity as ReportSeverity) || 'warning',
    lat: Number(d.lat || 0),
    lng: Number(d.lng || 0),
    targetPlaceKey: String(d.targetPlaceKey || ''),
    targetPlaceName: String(d.targetPlaceName || ''),
    durationHours: Number(d.durationHours ?? 6),
    status: d.status === 'resolved' ? 'resolved' : 'active',
    authorUid: String(d.authorUid || ''),
    authorDisplayName: String(d.authorDisplayName || 'UM Student'),
    confirmCount: Number(d.confirmCount || 0),
    resolveCount: Number(d.resolveCount || 0),
    createdAtMs: toMillis(d.createdAt),
    updatedAtMs: toMillis(d.updatedAt),
    expiresAtMs: toNullableMillis(d.expiresAt),
  };
}

function mapPlaceDoc(snap: QueryDocumentSnapshot<DocumentData>): CommunityPlace {
  const d = snap.data();
  return {
    id: snap.id,
    name: String(d.name || ''),
    category: (d.category as CommunityPlaceCategory) || 'other',
    description: String(d.description || ''),
    floorNote: String(d.floorNote || ''),
    lat: Number(d.lat || 0),
    lng: Number(d.lng || 0),
    sourceUrl: String(d.sourceUrl || ''),
    status:
      d.status === 'verified'
        ? 'verified'
        : d.status === 'rejected'
          ? 'rejected'
          : 'unverified',
    authorUid: String(d.authorUid || ''),
    authorDisplayName: String(d.authorDisplayName || 'UM Student'),
    confirmCount: Number(d.confirmCount || 0),
    createdAtMs: toMillis(d.createdAt),
    updatedAtMs: toMillis(d.updatedAt),
  };
}

export function isReportCurrentlyActive(report: CampusReport, nowMs = Date.now()): boolean {
  if (report.status !== 'active') return false;
  if (report.expiresAtMs !== null && report.expiresAtMs <= nowMs) return false;
  return true;
}

export function subscribeCampusReports(
  onData: (reports: CampusReport[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, REPORTS_COLLECTION),
    where('status', 'in', ['active', 'resolved']),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map(mapReportDoc)
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, REPORTS_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeCommunityPlaces(
  includeRejectedForAdmin: boolean,
  onData: (places: CommunityPlace[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const statuses: CommunityPlaceStatus[] = includeRejectedForAdmin
    ? ['verified', 'unverified', 'rejected']
    : ['verified', 'unverified'];

  const q = query(
    collection(db, PLACES_COLLECTION),
    where('status', 'in', statuses),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map(mapPlaceDoc)
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, PLACES_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export interface CreateCampusReportInput {
  category: ReportCategory;
  title: string;
  description: string;
  severity: ReportSeverity;
  lat: number;
  lng: number;
  targetPlaceKey?: string;
  targetPlaceName?: string;
  durationHours?: number;
}

export async function createCampusReport(input: CreateCampusReportInput): Promise<string> {
  const user = await ensureContributorAuth();
  if (!isWithinUmCampusBounds(input.lat, input.lng)) {
    throw new Error('Report pin must be placed within Universiti Malaya campus bounds.');
  }

  const meta = REPORT_CATEGORIES[input.category];
  const title = input.title.trim().slice(0, 100);
  if (title.length < 3) {
    throw new Error('Report summary must be at least 3 characters.');
  }

  let durationHours =
    input.durationHours === undefined ? meta.defaultDurationHours : Number(input.durationHours);
  if (!Number.isFinite(durationHours)) {
    durationHours = meta.defaultDurationHours;
  }
  if (durationHours <= 0) {
    durationHours = 0;
  } else {
    durationHours = Math.min(
      meta.maxDurationHours,
      Math.max(meta.minDurationHours, durationHours),
    );
  }

  const expiresAt =
    durationHours === 0
      ? null
      : Timestamp.fromMillis(Date.now() + Math.round(durationHours * 3600 * 1000) + 60_000);

  const reportId = makeDocId('rep');
  const docPath = `${REPORTS_COLLECTION}/${reportId}`;

  try {
    await setDoc(doc(db, REPORTS_COLLECTION, reportId), {
      category: input.category,
      title,
      description: input.description.trim().slice(0, 500),
      severity: input.severity,
      lat: Number(input.lat.toFixed(6)),
      lng: Number(input.lng.toFixed(6)),
      targetPlaceKey: (input.targetPlaceKey || '').trim().slice(0, 120),
      targetPlaceName: (input.targetPlaceName || '').trim().slice(0, 120),
      durationHours,
      status: 'active',
      authorUid: user.uid,
      authorDisplayName: getPublicAuthorName(user),
      confirmCount: 0,
      resolveCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      expiresAt,
    });
    return reportId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function voteOnCampusReport(
  report: CampusReport,
  voteType: 'confirm' | 'resolve',
): Promise<void> {
  const user = await ensureContributorAuth();
  const reportRef = doc(db, REPORTS_COLLECTION, report.id);
  const voteRef = doc(db, REPORTS_COLLECTION, report.id, 'votes', user.uid);
  const path = `${REPORTS_COLLECTION}/${report.id}`;

  const existingVote = await getDoc(voteRef);
  if (existingVote.exists()) {
    throw new Error('You have already voted on this report.');
  }

  try {
    const batch = writeBatch(db);
    batch.set(voteRef, {
      uid: user.uid,
      voteType,
      createdAt: serverTimestamp(),
    });
    batch.update(
      reportRef,
      voteType === 'confirm'
        ? { confirmCount: report.confirmCount + 1, updatedAt: serverTimestamp() }
        : { resolveCount: report.resolveCount + 1, updatedAt: serverTimestamp() },
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function resolveCampusReport(reportId: string): Promise<void> {
  if (!isAtlasAdminUser(auth.currentUser)) {
    throw new Error('Only signed-in admins can dismiss or resolve reports early.');
  }
  const path = `${REPORTS_COLLECTION}/${reportId}`;
  try {
    await updateDoc(doc(db, REPORTS_COLLECTION, reportId), {
      status: 'resolved',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCampusReport(reportId: string): Promise<void> {
  if (!isAtlasAdminUser(auth.currentUser)) {
    throw new Error('Only signed-in admins can delete reports.');
  }
  const path = `${REPORTS_COLLECTION}/${reportId}`;
  try {
    await deleteDoc(doc(db, REPORTS_COLLECTION, reportId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface CreateCommunityPlaceInput {
  name: string;
  category: CommunityPlaceCategory;
  description: string;
  floorNote?: string;
  lat: number;
  lng: number;
  sourceUrl?: string;
  autoVerifyIfAdmin?: boolean;
}

export async function createCommunityPlace(input: CreateCommunityPlaceInput): Promise<string> {
  const user = await ensureContributorAuth();
  if (!isWithinUmCampusBounds(input.lat, input.lng)) {
    throw new Error('Place pin must lie inside Universiti Malaya campus bounds.');
  }
  const name = input.name.trim().slice(0, 100);
  if (name.length < 2) {
    throw new Error('Place name must be at least 2 characters.');
  }

  const isAdmin = isAtlasAdminUser(user);
  const status: CommunityPlaceStatus =
    isAdmin && input.autoVerifyIfAdmin ? 'verified' : 'unverified';

  const placeId = makeDocId('pl');
  const docPath = `${PLACES_COLLECTION}/${placeId}`;

  try {
    await setDoc(doc(db, PLACES_COLLECTION, placeId), {
      name,
      category: input.category,
      description: input.description.trim().slice(0, 500),
      floorNote: (input.floorNote || '').trim().slice(0, 80),
      lat: Number(input.lat.toFixed(6)),
      lng: Number(input.lng.toFixed(6)),
      sourceUrl: sanitizeExternalHttpsUrl(input.sourceUrl || ''),
      status,
      authorUid: user.uid,
      authorDisplayName: getPublicAuthorName(user),
      confirmCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return placeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function bulkImportCommunityPlaces(
  inputs: CreateCommunityPlaceInput[],
): Promise<number> {
  const user = await ensureContributorAuth();
  const isAdmin = isAtlasAdminUser(user);
  const valid = inputs.filter(
    (item) => item.name.trim().length >= 2 && isWithinUmCampusBounds(item.lat, item.lng),
  );
  if (valid.length === 0) return 0;

  let imported = 0;
  // Commit in chunks of 400 to stay safely below Firestore's 500-op batch ceiling
  for (let offset = 0; offset < valid.length; offset += 400) {
    const slice = valid.slice(offset, offset + 400);
    const batch = writeBatch(db);
    for (const item of slice) {
      const placeId = makeDocId('imp');
      const status: CommunityPlaceStatus =
        isAdmin && item.autoVerifyIfAdmin ? 'verified' : 'unverified';
      batch.set(doc(db, PLACES_COLLECTION, placeId), {
        name: item.name.trim().slice(0, 100),
        category: item.category,
        description: item.description.trim().slice(0, 500),
        floorNote: (item.floorNote || '').trim().slice(0, 80),
        lat: Number(item.lat.toFixed(6)),
        lng: Number(item.lng.toFixed(6)),
        sourceUrl: sanitizeExternalHttpsUrl(item.sourceUrl || ''),
        status,
        authorUid: user.uid,
        authorDisplayName: getPublicAuthorName(user),
        confirmCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
      imported += slice.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, PLACES_COLLECTION);
    }
  }
  return imported;
}

export async function confirmCommunityPlace(place: CommunityPlace): Promise<void> {
  const user = await ensureContributorAuth();
  const placeRef = doc(db, PLACES_COLLECTION, place.id);
  const voteRef = doc(db, PLACES_COLLECTION, place.id, 'votes', user.uid);
  const path = `${PLACES_COLLECTION}/${place.id}`;

  const existingVote = await getDoc(voteRef);
  if (existingVote.exists()) {
    throw new Error('You have already confirmed this place.');
  }

  try {
    const batch = writeBatch(db);
    batch.set(voteRef, {
      uid: user.uid,
      voteType: 'confirm',
      createdAt: serverTimestamp(),
    });
    batch.update(placeRef, {
      confirmCount: place.confirmCount + 1,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function setCommunityPlaceStatus(
  placeId: string,
  status: CommunityPlaceStatus,
): Promise<void> {
  if (!isAtlasAdminUser(auth.currentUser)) {
    throw new Error('Only signed-in admins can verify or reject community places.');
  }
  const path = `${PLACES_COLLECTION}/${placeId}`;
  try {
    await updateDoc(doc(db, PLACES_COLLECTION, placeId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCommunityPlace(placeId: string): Promise<void> {
  if (!isAtlasAdminUser(auth.currentUser)) {
    throw new Error('Only signed-in admins can delete community places.');
  }
  const path = `${PLACES_COLLECTION}/${placeId}`;
  try {
    await deleteDoc(doc(db, PLACES_COLLECTION, placeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
