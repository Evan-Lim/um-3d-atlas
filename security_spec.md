# UM 3D Atlas — Firestore Security Specification (Phase 0 TDD)

## Data Invariants

1. **Zero Public PII**: No email addresses, phone numbers, or private account details are stored in `campus_reports`, `community_places`, or `votes`. Only `authorUid` and public `authorDisplayName` (max 64 chars, `"Anonymous Student"` for anonymous Auth sessions) are persisted.
2. **Geographic Containment**: Every report and community place coordinate MUST lie within Universiti Malaya campus bounds (`3.1035 <= lat <= 3.1425`, `101.6295 <= lng <= 101.6730`).
3. **Anonymous + Google Contributor Writes (`request.auth != null`)**:
   - Any authenticated Firebase session (including anonymous guest Auth via `signInAnonymously`) may create `campus_reports` (`status == 'active'`), create `community_places` (`status == 'unverified'`), and submit atomic single-use `+1` confirmation / cleared votes via `/votes/{request.auth.uid}`.
   - Unauthenticated `request.auth == null` writes are strictly rejected.
4. **Admin-Only Verification, Early Dismissal & Deletion**:
   - Anonymous and non-admin contributors may ONLY create `community_places` with `status == 'unverified'` and `confirmCount == 0`.
   - Anonymous and non-admin contributors may NEVER verify or reject `community_places`, dismiss `campus_reports` (`status = 'resolved'`) earlier than planned expiry, or delete reports/places.
   - Admin privileges belong exclusively to verified Google account `hyevanlim0183@gmail.com` (`email_verified == true`) or UIDs listed in `/admins/{uid}` (`isVerifiedUser()`).
5. **Bounded Per-Category or Unlimited Report Durations**:
   - Any category may specify `durationHours == 0` with `expiresAt == null` (unlimited until resolved by an admin).
   - Otherwise, positive finite durations require `expiresAt > createdAt` within category bounds:
     - `shuttle_crowd`: `0.5 <= durationHours <= 12`
     - `facility_status`: `1 <= durationHours <= 72`
     - `path_access`: `1 <= durationHours <= 720`
     - `map_correction`: `24 <= durationHours <= 2160`
6. **Temporal Integrity & Immutability**: `createdAt == request.time` on create; `createdAt` and `authorUid` are immutable on update; `updatedAt == request.time` on update.
7. **Atomic Single-Vote Enforcement**: Incrementing `confirmCount` or `resolveCount` by `+1` requires creating `/votes/{request.auth.uid}` atomically in the same batch (`existsAfter` / `getAfter`).
8. **Terminal State Locking**: Non-admins cannot mutate `campus_reports` once `status == 'resolved'` or `community_places` once `status == 'rejected'`.

## The Dirty Dozen Adversarial Payloads (Must All Return PERMISSION_DENIED)

1. **Identity Spoofing on Create**: User A submits `campus_reports/rep1` with `authorUid: "userB"`.
2. **Self-Verification Privilege Escalation**: Anonymous or non-admin user creates `community_places/pl1` with `status: "verified"` or updates an existing place to `"verified"`.
3. **Unauthorized Early Report Dismissal**: Anonymous or non-admin user attempts to set `status: "resolved"` on an active `campus_reports/rep1` before its planned `expiresAt`.
4. **Shadow Field Injection**: User submits `community_places/pl2` with an undeclared ghost key `isOfficial: true`.
5. **Email Spoofing Attack**: User with `email: "hyevanlim0183@gmail.com"` and `email_verified: false` (or anonymous account) attempts admin moderation.
6. **Out-of-Bounds Coordinate Spam**: User submits a place at `lat: 40.7128, lng: -74.0060` (outside UM campus).
7. **Duration Abuse Attack**: User creates a `shuttle_crowd` report with `durationHours: 99999`, negative `durationHours: -5`, or mismatched `durationHours: 6` with `expiresAt: null`.
8. **Counter Inflation Without Vote**: User updates `campus_reports/rep1` setting `confirmCount: 500` without creating `/votes/{uid}`.
9. **Double Voting Attack**: Anonymous or signed-in user tries to overwrite `/campus_reports/rep1/votes/{uid}` a second time.
10. **Terminal State Resurrection**: Non-admin tries to flip a `resolved` report back to `active` or vote on a `rejected` place.
11. **Immutable Field & Unauthorized Delete Attack**: Anonymous user attempts to alter `createdAt`/`authorUid` or delete any report/place.
12. **Admin Registry Self-Grant**: Anonymous or non-admin user attempts to create `/admins/{myUid}` or read another user's `/admins/{otherUid}` or `/votes/{otherUid}`.
