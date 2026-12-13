# Private PDF storage rehearsal

Keep the inventory, PDFs, manifests and credentials outside Git and static directories.
Use Node 22. Run commands from nerdy-notes-backend. No recovery command writes MongoDB.

## Recovery

Set SUPABASE_URL to the original project's HTTPS origin in the process environment.
The backup phase requires only Node, the private inventory and public read access.
Use a new private backup directory. Preserve the inventory alongside the backup.

    node storage/recover.js backup /private/NerdyNotes-inventory.json /private/documents

Wait for the quota reset on HTTP 402. Re-run the same command after an interrupted
download. Existing files are checked before reuse and are never overwritten.
The ETag check assumes 5 MiB multipart boundaries for multipart objects.
If a tag differs, stop and establish the original part size or independent checksums.
Do not skip integrity validation. Keep unreferenced PDFs, even those with identical tags.

## Isolated Filebase test

Use a private, empty Filebase S3 object storage (non-IPFS) bucket only after checking free allowances and
billing status. Disable public URLs and custom domains. Set the bucket's S3 CORS
configuration from storage/cors.json for the local UI. For a hosted test, replace
the origin with the exact HTTPS staging origin. No wildcard writes or credentials.
Use bucket-scoped object read/write credentials via server secrets only.
Set FILEBASE_BUCKET, FILEBASE_ACCESS_KEY_ID and FILEBASE_SECRET_ACCESS_KEY.
The account must remain on Free without payment details. Check storage, operations
and bandwidth before staging. Budget two complete reads for transfer and verification.
Filebase's detailed free plan documentation caps bandwidth at 5 GB per month.
A 403 must stop the migration. Do not retry by making the bucket public.
Tigris is excluded until the provider confirms zero financial liability on exhaustion.
Install with npm ci --legacy-peer-deps. Run npm test before connecting a real bucket.

    node storage/recover.js transfer /private/NerdyNotes-inventory.json /private/documents
    node storage/recover.js verify /private/NerdyNotes-inventory.json /private/documents

Transfer uses conditional writes, verifies every object by full read-back and
generates a new receipt. Verify independently re-reads each expected key.
Check the fresh bucket listing against the verified key set and compare counts,
total bytes and hashes. Compare a fresh note export and storage inventory with
the snapshot again before approval. A new or changed record must be reconciled.
Retain a second protected copy of the verified local backup.

## Development server and rollback

Use NODE_ENV=development, LOCAL_NOTES_UI=1, PORT=5000,
FRONTEND_ORIGINS=http://127.0.0.1:5000 and an isolated MONGO_URI.
Set JWT_SECRET to a unique random server secret of at least 32 characters.
Never reuse the old embedded key. A rotation requires signing in again.
Use development users and verified purchase fixtures. No real purchases.
Set NOTE_STORAGE=filebase and FILEBASE_VERIFIED_MANIFEST to the absolute path of the
verify receipt (not transfer). Start node server.js and visit http://127.0.0.1:5000.
Outside local testing, the UI needs a same-origin staging API reverse proxy.
The Vercel branch preview alone is static and cannot run the API.

Rollback by setting NOTE_STORAGE=supabase with SUPABASE_URL and SUPABASE_KEY
and restarting the API. Keep Filebase credentials and the same bucket so new Filebase-only
uploads still resolve. Never roll back by reverting just the frontend or deleting
objects. Supabase reads require its restriction to be lifted. Existing MongoDB URLs
remain untouched. The old public bucket cannot protect legacy premium files.
Keep new purchases closed until a payment verifier exists. Review existing purchase
records before granting premium access. Production cutover requires separate approval.
