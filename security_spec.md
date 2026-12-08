# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Organizer Exclusivity**: Only verified organizer accounts (`isAdmin()`) may update `/party/details`, upload/modify `/party/payment` (QR code and payment link), list all `/registrations`, change `approvalStatus`, or manage `/confirmed_guests`.
2. **No Self-Approval**: Guests may create their own registration (`/registrations/{uid}`) only with `approvalStatus == 'pending'` and `organizerNote == ''`, and may never modify `approvalStatus` or `organizerNote` on update.
3. **PII Isolation**: Guest emails, phone numbers, and payment references live exclusively in `/registrations/{uid}` (readable only by the owner or organizer). The public guest roster `/confirmed_guests` stores only `displayName`, `plusOnes`, `note`, `status`, and `confirmedAt`.
4. **URL & QR Safety**: `paymentLink` only accepts empty string, `https://...`, or `upi://...` schemes (`javascript:` and arbitrary schemes are blocked). `qrDataUrl` only accepts empty string or bounded `data:image/(png|jpeg|webp);base64,...` up to 150,000 bytes.
5. **Terminal Lock After Approval**: Once a guest's `approvalStatus` reaches `'approved'`, the guest can no longer mutate their registration fields (only the organizer can modify or revoke it).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Approval on Create**: Guest sends `approvalStatus: "approved"` when creating `/registrations/{uid}` -> DENIED.
2. **Ghost Field Injection**: Guest sends extra key `isVip: true` on `/registrations/{uid}` -> DENIED (`hasOnly` check).
3. **Identity Spoofing**: User A tries to create `/registrations/userB` or sets `uid: "userB"` -> DENIED.
4. **Privilege Escalation via Update**: Guest sends `affectedKeys` including `approvalStatus: "approved"` -> DENIED.
5. **Unverified Admin Email Spoof**: Token with `email: "adarshbtw@gmail.com"` and `email_verified: false` tries to update `/party/payment` -> DENIED.
6. **Guest Listing Registrations (PII Scrape)**: Non-admin calls `list` on `/registrations` -> DENIED.
7. **Cross-Guest Registration Read**: User A tries `get` on `/registrations/userB` -> DENIED.
8. **XSS Payment Link Injection**: Unauthenticated or non-admin (or even admin) tries `paymentLink: "javascript:alert(1)"` -> DENIED by regex guard.
9. **Oversized QR Payload (Denial of Wallet)**: Write `qrDataUrl` with > 150,000 chars -> DENIED.
10. **Forged Confirmed Guest**: Non-admin writes directly to `/confirmed_guests/fake1` -> DENIED.
11. **Post-Approval Tampering**: Guest whose `approvalStatus == 'approved'` attempts to increase `plusOnes` from `0` to `5` -> DENIED.
12. **Client Timestamp Forgery**: Payload sets `createdAt` or `updatedAt` to a past/future timestamp instead of `request.time` -> DENIED.
