# Private PDF staging and rollback

Only use an isolated database, accounts and origins in staging. No production change is approved.
Keep the migration manifest, Mongo dry run, private PDF copies and all secrets outside the repository, web root and CI.

1. Use Node 22 or newer. Run npm ci and npm test in the backend. LOCAL_RECOVERY optionally points to the private backup directory for tests against real files.
2. Bind PDFS to the isolated Workers Free KV namespace. Imported objects use notes/<original filename>/<zero-based part> in 16 MiB parts. Check the 29 exact keys and reassemble and hash all 21 files including unlinked files before enabling reads. The external manifest associates 18 note IDs, original URLs and subjects. No MongoDB update is required.
3. Deploy gateway.mjs only on the separate test Worker. Set PDF_SIGNING_KEY in Worker secrets and the backend environment to the same dedicated random 32-byte hex secret. Set PDF_ORIGINS to the exact comma-separated allowed browser origins (no spaces). Never log query strings or signed URLs. Disable Worker invocation logging before enabling signed requests. Set PDF_GATEWAY to the HTTPS Worker origin without trailing slash and update the storage-client.js allowlist if changing hosts.
4. In isolated Express set NOTE_STORAGE=kv, PDF_MANIFEST to the private migration-manifest.json absolute path, MONGO_URI to a disposable database, JWT_SECRET to an independent strong secret, FRONTEND_ORIGINS to the isolated UI origins. LOCAL_NOTES_UI=1 and NODE_ENV=development serve local same-origin UI on loopback. Use a same-origin API proxy for hosted staging. Static previews alone cannot run Express. Do not attach production credentials.
5. Verify 401/403 for missing and unauthorised student access, expiry and tampering, both PDF dispositions, registration, search, admin add/list/remove, allowed purchase fixtures, and mobile and desktop. A new PDF gets a unique uploads/ path. A successful GET must match its SHA-256 before an insert. Failed or deleted uploads can leave retained parts. Reconcile them against records before any separately approved cleanup. Allow KV propagation time. Track storage, reads, writes and Worker limits across the account. Reject uploads before exhausting capacity.
6. Prior to any cutover re-export links, check entitlements, confirm JWT compatibility and resolve payment verification. New purchase creation is disabled in staging because the legacy handler trusts a client-supplied amount. No old purchase is rewritten. The original public bucket and its broad listing policy still allow direct reads. Never call legacy public PDFs confidential. Keep premium additions private.
 
## Rollback

Before changes, record deployed frontend and backend commit IDs, existing environment values in a secret manager and a database snapshot. Freeze uploads during rollback. For staging with zero new records, stop the test services and leave the namespace and original backups untouched. No production rollback is needed. After any future approved cutover, set NOTE_STORAGE=supabase and restore the legacy Supabase URL and server key, retaining the signed gateway, signing secret, allowed origins and compatible API and UI for kv:// records. Restart, check original public file availability, verify both legacy and new notes, role checks, purchases and session behavior before reopening writes. If the old quota is exhausted, keep service read-only and use the verified KV mapping until restored. Never revert to legacy code while KV-only records exist. With zero KV-only records and separate approval, restore both previous releases and their matching environment and recheck endpoints. Do not delete either copy or change DNS. Revoke test-only credentials when no longer required.

## Release gate and rehearsal

Hosted staging runs stage/server.js under Node 22.22 with NN_ENV=isolated, STAGE_ACCESS and private STAGE_DATA fixtures. Never attach Mongo credentials. Login at the root and POST from /_checks. Tests use transient SQLite accounts and temporary uploads. Cold starts reset staging. The staging Worker expires new uploads after an hour. Never use it for live uploads.

From the backend with a private JSON array export containing _id, fileUrl, subject and isPremium, rehearse on disposable files only. Keep all exports, database tools configs and archives on encrypted private storage.

```powershell
node storage/references.js $manifest $notes --dry-run
node storage/references.js $manifest $notes --apply $mapping
node storage/references.js $manifest $notes --apply $mapping
./storage/rollback.ps1 $manifest $notes $mapping
./storage/rollback.ps1 $manifest $notes $mapping -Execute
./storage/rollback.ps1 $manifest $notes $mapping -Execute
```

Expect 18, 18, 0, 18, 18, 0 for a fresh .sqlite mapping. This sidecar rehearses matching and reversal only. The runtime reads the verified manifest directly. Stop on any drift. Never import the rehearsal database into MongoDB.

## After separate release approval only

1. Reconfirm Render ad86316de68067207aabeae0eda3a8c2aed06b97 and Vercel 3ed04d519af811395c88aab3f4fc9ff5300b5e92 or capture newer rollback points. Save matching secret versions. Pause automatic releases and gate writes at ingress before snapshots. Verify payment provider, server-side order totals, signatures, captured status, currency, purchaser and idempotency against provider records. Reconcile historical receipts before enforcing verified-only access. Resolve legacy JWT rotation and communicate re-login.
2. Run `./storage/backup.ps1 -ConfigFile $privateConfig -Database $db -Directory $privateDir` with MongoDB Database Tools. Only add -Execute during an approved write freeze. Check SHA-256 and restore into an empty isolated cluster with `mongorestore --config=$isolatedConfig --archive=$archive --gzip --stopOnError`. Compare counts, IDs, indexes, user roles, purchases and the dry run against the frozen export. Abort if any mismatch.
3. Confirm Workers Free, separate live origin on the frontend allowlist and separate secrets. Disconnect staging writers before promoting any existing namespace. Verify zero temporary parts, 29 originals, all hashes, no expiration on originals. Bind PDFS, set exact PDF_ORIGINS and enable PDF_UPLOAD_MODE=durable only on the approved live Worker. Check a test upload survives beyond one hour. Set destination.origin in a private manifest copy only after verifying that origin. Never commit it.
4. Deploy the matching API with NODE_ENV=production, NN_READ_ONLY=1, live MONGO_URI, JWT_SECRET, FRONTEND_ORIGINS, PDF_MANIFEST, PDF_GATEWAY, PDF_SIGNING_KEY and NOTE_STORAGE=kv. Retain secure Supabase fallback settings. Deploy the UI immediately after API validation. Keep writes closed on failure.
5. Check TLS, canonical tags, sitemap, robots, home and all subject routes on phone and desktop. Check login, filters, all 18 inline previews, navigation, 206/416 ranges, native downloads and hashes, three private orphans, premium checks and admin-only GET /api/notes/storage-usage. Check 401/403, expiry, private no-store and no query logging. Compare cold and warm first preview times. Lift the freeze only after checks pass. Monitor 429/503, uploads and authentication. On failure restore read-only mode and follow rollback above. Never restore an old dump over new purchases.
6. After the rollback window and separate permission, inventory consumers and save existing bucket policies. Make notes private, remove anonymous listing/read policies scoped to notes and verify anonymous list and old public links fail after caches expire. Check authorized recovery access and all live PDFs again. Retain originals. Reopening public access requires independent approval.

## Free capacity

[KV pricing](https://developers.cloudflare.com/kv/platform/pricing/) and [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) apply account-wide. Stay on Free. Budget 100,000 Worker requests and KV reads each per UTC day, 1,000 each of writes, deletes and lists. Daily limits reset at midnight UTC. Capacity does not reset. 295,620,644 original bytes use about 30% of a conservative 1 GB budget. Allow for temporary parts and other namespaces. Each range can reread a whole 16 MiB part. Avoid full-file buffering in the 128 MB Worker and profile against the 10 ms CPU budget. The per-isolate IP throttle is best effort. Check provider metrics alongside the admin endpoint. Stop writes at 90% or earlier on drift. Back off on throttling and service errors. Platform limits can reject requests before app code runs. Never upgrade automatically. Inspect stale uploads against active operations and database references before any cleanup. Never remove notes/ keys.

## Regional read fallback

The release reserves 591,241,288 bytes for two copies inside the same free namespace. Regionally incomplete lists have been observed. GET checks notes/ first, then replica/notes/ on absence. Both prefixes are immutable through the Worker. Compare logical key coverage (29), primary and replica counts, unknown keys and complete response hashes before approval. Keep the independent offline backup. The 900 MB upload ceiling leaves about 309 MB for new uploads before other account usage. PDF_INVENTORY is the private compressed inventory in Render and replaces the file path for hosted production. NN_VERIFY_RELEASE=1 is for the initial frozen inventory only. Disable after success to avoid rechecking 39 streams on each cold start. The staging /_delivery tool accepts short-lived read tickets behind the existing gate and requires no production credentials.
