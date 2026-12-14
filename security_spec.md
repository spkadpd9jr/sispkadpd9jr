# Security Specification — SISPKA DPD 9 JEMBER Firestore Rules

## 1. Data Invariants
1. Every document in `/users/{userId}` must belong to `request.auth.uid == userId`, must carry a verified email (`request.auth.token.email_verified == true`), and a user cannot self-assign `role: 'admin'` on creation or elevate `role` on update unless they are already an admin.
2. PII (`email`) in `/users/{userId}` is strictly isolated: only the document owner (`isOwner(userId)`) or an authenticated verified admin (`isAdmin()`) may read it; blanket `list` queries on `/users` are denied for non-admins.
3. `/admins/{userId}` can only be read by the owner or an admin and written only by an existing/bootstrapped admin (`spkadpd9jember2025@gmail.com` with `email_verified == true`).
4. `/public_portal/{docId}` is readable by anyone (public portal metadata) and writable only by verified admins (`isAdmin()`).
5. `/test/{docId}` (`connection` probe) is read-only (`get`) and denies all client writes.
6. All string fields enforce bounded `.size()`, all IDs match `^[a-zA-Z0-9_\-]+$`, and all timestamps (`createdAt`, `updatedAt`) enforce `== request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. Unauthenticated read of `/users/user_1` -> `PERMISSION_DENIED`
2. Non-owner authenticated read (`get`) of `/users/other_uid` -> `PERMISSION_DENIED`
3. Unauthenticated `list` on `/users` -> `PERMISSION_DENIED`
4. Non-admin `list` on `/users` -> `PERMISSION_DENIED`
5. Self-privilege escalation on create: `/users/attacker` with `role: 'admin'` -> `PERMISSION_DENIED`
6. Shadow field injection on create: `/users/attacker` with extra field `isSuperuser: true` -> `PERMISSION_DENIED`
7. Identity spoofing on create: `/users/attacker` with `uid: 'victim_uid'` -> `PERMISSION_DENIED`
8. Unverified email spoof on write: `email: 'spkadpd9jember2025@gmail.com'`, `email_verified: false` -> `PERMISSION_DENIED`
9. Client timestamp forgery: `/users/u1` with `createdAt` != `request.time` -> `PERMISSION_DENIED`
10. Role mutation by non-admin on update: `/users/u1` changing `role` from `'anggota'` to `'admin'` -> `PERMISSION_DENIED`
11. Oversized string poisoning: `/users/u1` with `displayName` > 120 chars or invalid path ID -> `PERMISSION_DENIED`
12. Unauthorized write to `/public_portal/summary` by non-admin or client write to `/test/connection` -> `PERMISSION_DENIED`
