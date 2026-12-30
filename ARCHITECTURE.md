# Architecture

> Matches `Code.gs` as shipped in this folder and `admin.html` version `v11-2026-12-27`.

## Overview

A **serverless, three-tier application built entirely on Google's free-tier infrastructure**:

```mermaid
graph TB
    A[index.html<br/>Public Form] -->|fetch POST/GET JSON| C[Code.gs<br/>Apps Script Web App]
    B[admin.html<br/>Admin Dashboard] -->|fetch POST JSON| C
    C --> D[(Google Sheet<br/>data / admins / auditLog / registration / examForm / deleted / sessions)]
    C --> E[(Google Drive<br/>live folder · backups · archived folders)]
    C --> F[MailApp<br/>built-in email]
```

There is no application server, database server or separate hosting. `index.html` and `admin.html` can be served from anywhere static files can be hosted (or opened locally); both talk straight to the Apps Script Web App URL over HTTPS.

The live Sheet and the live Drive folder hold **one academic session at a time**; finished sessions are archived (see [Sessions](#sessions-archive-and-reset)).

---

## Components

### 1. `Code.gs` — the backend

Deployed via **Deploy → New deployment → Web app**, it exposes one HTTPS endpoint:

- `doGet(e)` — one unauthenticated read action: `?action=search`.
- `doPost(e)` — a router over the JSON body's `action`:

| Action | Caller | Purpose |
|---|---|---|
| `submit` | public | New application, or an edit (`isEdit: true`) |
| `loadForEdit` | public | Aadhaar + mobile check; returns the record for editing |
| `searchReveal` | public | Exchanges a reveal token + Aadhaar for the full record |
| `adminLogin` | staff | Returns a signed session token |
| `adminList` | staff | Paginated, filtered record list (search, class, extra filters) |
| `adminExport` | `admin` only | Every record matching search + class + the extra filters (same as `adminList`, unpaginated) |
| `adminUpdate` | staff | Edit plain fields; file replacement is `admin` only |
| `adminDelete` | staff | Save a restorable copy of the row, delete it, move its files to the Drive trash |
| `adminStatusMatch` | staff | **Preview only** — match an uploaded file's IDs or student list to one class |
| `adminSetStatus` | staff | Mark applications Done / not done (registration or exam form) |
| `getImage` | staff | Fetch one private file's bytes |
| `adminSessionInfo` | `admin` only | Current session name, counts, list of archived sessions |
| `adminSessionSnapshot` | `admin` only | Backup copy of the Sheet in Drive; changes nothing |
| `adminSessionArchive` | `admin` only | Close the session: archive Sheet + Drive files, clear live data |
| `adminCleanupFiles` | `admin` only | Count (`apply:false`) or trash (`apply:true`) unused upload files |
| `adminDeletedList` | staff | List deleted applications of the current session (no sensitive columns) |
| `adminDeletedRestore` | staff | Put a deleted row back into `data` and take its files out of the Drive trash |
| `adminDeletedPurge` | `admin` only | Erase a deleted record's saved copy for good |

The script executes as the account that owns the deployment ("Execute as: Me"), which is what lets it read/write the Sheet and Drive without visitors having a Google account.

**Functions meant to be run by hand** from the Apps Script editor (none is routed): `rebuildStatusSheets_()`, `previewUnusedFiles_()`, `trashUnusedFiles_()`, `diagnoseApplication_()`, `importLegacyData_()` (with its helper `migrateLegacyImage_()`).

**Script Properties:** `SHEET_ID`, `DRIVE_FOLDER_ID`, `ADMIN_PASSWORD`, `OWNER_NOTIFY_EMAIL` are set by you. `ADMIN_TOKEN_SECRET` is generated on first admin login. **`SESSION_LABEL` is set by a session reset, and a session reset also rewrites `DRIVE_FOLDER_ID`** to the new live folder.

**Configuration constants** at the top of `Code.gs`:

| Constant | Default | Meaning |
|---|---|---|
| `TIMEZONE` | `Asia/Kolkata` | Timestamps and date formatting |
| `TOKEN_TTL_MINUTES` | 60 | Admin session lifetime |
| `MAX_LOGIN_ATTEMPTS` / `LOGIN_LOCKOUT_MINUTES` / `LOGIN_BASE_DELAY_MS` | 5 / 15 / 1200 | Admin login throttling |
| `SEARCH_MAX_ATTEMPTS_PER_KEY` / `SEARCH_WINDOW_MINUTES` | 8 / 10 | Public search, edit-lookup and reveal rate limit |
| `REVEAL_TOKEN_TTL_MINUTES` | 3 | Lifetime of a masked-preview → full-record token |
| `EMAIL_NOTIFICATIONS_ENABLED` / `OWNER_NOTIFY_ENABLED` | true / true | Applicant confirmation / owner notification |
| `SMS_ENABLED` | false | SMS path (needs a provider) |
| `STATUS_MAX_TOKENS` / `STATUS_MAX_IDS` / `STATUS_MAX_PEOPLE` | 100000 / 5000 / 20000 | Limits for one status upload / bulk mark |
| `TRASH_FILES_ON_DELETE` / `TRASH_REPLACED_FILES` | true / true | Move files of a deleted record / replaced files to the Drive trash |
| `CLEANUP_MIN_AGE_MINUTES` / `CLEANUP_MAX_RUNTIME_MS` | 10 / 240000 | "Unused files" clean-up: never touch a file younger than this; stop scanning after this long |
| `SESSIONS_SHEET_NAME` / `SESSION_LABEL_PROPERTY` | `sessions` / `SESSION_LABEL` | Session registry tab; property holding the current session name |
| `DELETED_SHEET_NAME` / `REQUIRE_DELETE_BACKUP` / `DELETED_LIST_LIMIT` | `deleted` / true / 200 | Hidden tab with copies of deleted rows; refuse a delete if its copy can't be saved; entries shown in the window |

### 2. Google Sheet — the database

One Spreadsheet (`SHEET_ID`) with up to seven tabs, each created automatically:

| Tab | Created | Purpose |
|---|---|---|
| `data` | first use | One row per application of the **current session**. Columns = `HEADERS` in `Code.gs`. **Source of truth.** |
| `admins` | first login | Optional. `username`, `passwordHash` (SHA-256, base64), `displayName`. |
| `auditLog` | first logged action | Append-only. `timestamp`, `username`, `action`, `detail`. Never cleared by a session reset. |
| `registration` | first admin login after deployment | **Generated, read-only view:** Class IX and XI students, status *Done* / *Not done*. |
| `examForm` | same | **Generated, read-only view:** Class X and XII students, status *Filled* / *Not filled*. |
| `deleted` | first delete | **Hidden.** A full copy of every record deleted in the current session, plus `deletedAt, deletedBy, session, restoredAt, restoredBy`; emptied when a session is closed. |
| `sessions` | first session reset | Registry of archived sessions: `session, archivedAt, archivedBy, records, spreadsheetUrl, filesFolderUrl, newSession`. |

**Schema evolution:** every read/write looks up columns by *header name* (`headers.indexOf(key)`), never by position. `getSheet_()` compares the header row with `HEADERS` and **appends** any missing columns at the end, so adding a field to `HEADERS` and redeploying is always safe on a populated sheet (old rows just have a blank value).

Current `data` columns (`HEADERS`):

```
applicationId, submittedAt, updatedAt, admClass, rollNo, stream,
langGroup, subComp1, subComp2, subElec1, subElec2, subElec3, subAddl,
pen, apaar, aadhar, eshiksha, otr,
studentName, dob, gender, category, religion,
motherName, fatherName, aadharOwner, guardianAadhar, mobile, email,
address, pincode,
distance, cwsn, income, bloodGroup, height, weight,
prevUdise,
bankAccount, ifsc, bankName, accHolder, accRelation,
photoFileId, signatureFileId,
aadharFrontFileId, aadharBackFileId, tcFileId, matricFileId,
regStatus, examFormStatus
```

- The six `*FileId` columns hold private Drive **file IDs**, not URLs. Rows from before private storage may still carry legacy `photoUrl` / `signatureUrl` columns (never removed, just no longer in `HEADERS`); `resolveFileId_()` and `fileIdsOfRow_()` extract a file ID from them.
- `regStatus` / `examFormStatus` hold `Done` or are blank. They are written only by staff (see [Admin filters & status tracking](#admin-filters--status-tracking)).
- `rollNo` is a plain optional text field. The six subject columns are plain text as far as the backend is concerned — all stream/subject/code logic lives in `index.html`.
- `deviceInfo`, `geoLocationName`, `geoLocationLink` were removed by request. Rows that already have data under those columns keep it; nothing new is written.
- Application IDs look like `UHSK` + `yyMMdd` + 4 random digits (`genAppId_()`). The serial number in emails is the row count of `data`, so it restarts at 1 after a session reset.

### 3. Google Drive — file storage (private)

The **live folder** (`DRIVE_FOLDER_ID`) receives every uploaded file, named `<applicationId>_photo`, `_signature`, `_aadharFront`, `_aadharBack`, `_tc`, `_matric` (+ extension). **Files are never publicly shared.** They stay private to the deploying account, so the script can always read them with `DriveApp.getFileById(id).getBlob()` while nobody else can reach them directly.

(A deleted record's files are moved to the Drive trash — see [Deleted records and restore](#deleted-records-and-restore).)

Other Drive objects the system creates: a `backups` sub-folder inside the live folder (snapshot Sheets), and — at a session reset — the live folder is renamed `<name> — archive <session>` (holding that session's files and its archive Sheet) and a new empty folder with the original name becomes the live folder.

### 4. `MailApp` — email

Apps Script's built-in mail service; see [Email notifications](#email-notifications). No SMTP credentials or third-party service.

### 5. `index.html` / `admin.html` — the frontends

Plain HTML/CSS/vanilla JS, single files, no build step. Each hard-codes the deployed URL in `CONFIG.WEB_APP_URL`.

### 6. `hash-generator.html` — optional offline utility

Not part of the live flow. Produces `admins`-tab rows (username, SHA-256 hash, display name) with the browser's `crypto.subtle.digest('SHA-256', …)` — the same algorithm as `hashPassword_()` — so a password is never typed into the Apps Script editor.

---

## File storage & access model

Every uploaded file is a **private** Drive file. No URL in this system lets someone view an image by itself. Bytes are handed out in only two ways, both after the requester has proven entitlement:

1. **Embedded inline** as a base64 data URI in a response the server was already sending to someone who just proved entitlement — a successful submission, a matching Aadhaar+mobile edit-lookup, or a confirmed search reveal.
2. **Fetched lazily by an authenticated admin**, one file at a time via `getImage` — only when staff open a record or its edit modal; never bundled into the list or the CSV export.

What each response embeds: `submit` → photo and signature; `loadForEdit` → photo, signature and the four documents (so the form can show them); `searchReveal` → photo and signature only; `getImage` → whichever single file is requested.

```mermaid
sequenceDiagram
    participant U as Applicant's browser
    participant W as Code.gs
    participant D as Drive (private file)

    Note over U,W: Submitting (new upload)
    U->>U: auto crop & straighten, then compress
    U->>W: photo = data:image/jpeg;base64,...
    W->>D: createFile(blob) — NOT publicly shared
    D-->>W: fileId
    W-->>U: {photoFileId, photoDataUri}

    Note over U,W: Editing later (file untouched)
    U->>W: photo = <bare fileId string, not new bytes>
    W->>W: saveImage_() sees an existing fileId — reuse, no re-upload
    W->>D: getBlob() — only to re-encode for display
    W-->>U: {photoFileId, photoDataUri}
```

**Photo and signature** go through `saveImage_()`. **Supporting documents** go through `saveDocImage_()`, which adds one rule: a bare file ID is accepted only if it is the file already stored on *that application's own row*; any other ID is ignored, so an applicant can't point their record at someone else's file.

`index.html` tracks **two values** per image: the one *resubmitted* (fresh base64, or the existing bare fileId if untouched) and the one *displayed* (always a real data URI) — a bare fileId isn't a valid `<img src>`.

**Scope note:** this governs files going forward. Anything uploaded *before* private storage was introduced was shared publicly at creation and isn't re-locked automatically. Old applications keep working through the legacy-URL fallback, and editing one upgrades its row — but the original file stays publicly linkable until re-locked (SETUP_GUIDE.md step 11). `importLegacyData_()` avoids the same gap by saving a **fresh private copy** of each legacy image via `migrateLegacyImage_()` (original left untouched).

---

## File clean-up

Uploaded files are moved to the **Drive trash** — never permanently deleted by the system; Google empties the trash after about 30 days, and until then the Drive owner can restore them — in three situations, plus a one-off sweep for leftovers.

| Trigger | Where | Which files |
|---|---|---|
| A record is deleted in the dashboard | `handleAdminDelete_` | the row's photo, signature and documents (`fileIdsOnlyUsedByRow_` → `trashFiles_`); audit entry `delete_files` |
| An admin replaces a file in the edit modal | `handleAdminUpdate_` | the file(s) the new upload replaced (`trashSupersededFilesSafe_`); audit entry `replaced_files` |
| An applicant replaces a file while editing their own application | `handleSubmit_` (edit path) | the same, for the replaced file(s) |
| Manual / dashboard sweep | `cleanupUnusedFiles_` | upload files nothing points to any more (see below) |

**Safety rules** (all in code, not conventions):

1. A file is trashed only if it sits **directly in the live Drive folder** (`DRIVE_FOLDER_ID`) — never a file elsewhere in Drive (e.g. an old public-link file), never a file in an archived folder or `backups`.
2. A file is **not** trashed if any **other application** still points to it (checked across all rows, including legacy `photoUrl`/`signatureUrl` links) or the edited row itself still uses it.
3. Everything is **best-effort**: each call is wrapped so that a Drive failure is only logged and can never fail the delete, edit or submission it belongs to. The row change is made first; files are trashed afterwards.
4. `TRASH_FILES_ON_DELETE` and `TRASH_REPLACED_FILES` switch the automatic trashing off.

**The one-off sweep** (`cleanupUnusedFiles_(apply)`, used by dashboard section 3 and the editor functions `previewUnusedFiles_()` / `trashUnusedFiles_()`) finds files left over from before this existed, or whose trashing failed:

- looks **only** at files directly inside the live folder whose **name matches** the system's upload names (`<id>_photo.jpg`, `_signature`, `_aadharFront`, `_aadharBack`, `_tc`, `_matric`) — anything else a person put in that folder is ignored;
- skips files **younger than 10 minutes** and takes the **script lock** (a submission creates its files and writes its row inside the same lock, so a file can't look unused mid-submit);
- `apply:false` only counts (and lists up to 15 sample names); `apply:true` trashes them;
- stops after about 4 minutes (Apps Script's limit is 6) and reports `timedOut` — run it again to continue, since trashed files drop out of the listing.

---

## Deleted records and restore

Deleting an application from the dashboard is undoable.

**On delete** (`handleAdminDelete_`, inside the script lock, after the existing stale-row check):

1. `saveDeletedRow_()` appends the **whole row** to the hidden `deleted` tab (created and hidden on first use by `getDeletedSheet_()`). The tab's header is `deletedAt, deletedBy, session, restoredAt, restoredBy` followed by **every column of the data tab, matched by column name** — if the data tab later gains columns, the `deleted` header is extended and old entries simply have blanks there.
2. **If that copy can't be saved the delete is refused** (`REQUIRE_DELETE_BACKUP`): the record stays and its files are untouched. Setting the constant to `false` makes it best-effort instead.
3. Only then is the row deleted, the status tabs rebuilt and the files moved to the Drive trash (see [File clean-up](#file-clean-up)).

**Restore** (`adminDeletedRestore`, any admin account — the same accounts that can delete):

```mermaid
sequenceDiagram
    participant A as Staff (admin.html)
    participant W as Code.gs
    participant S as Google Sheet
    participant D as Drive

    A->>W: adminDeletedList → entries of the current session (newest first)
    A->>W: adminDeletedRestore {applicationId}
    W->>W: script lock; find the latest entry not yet restored
    W->>S: refuse if the same Application ID, or the same Aadhaar, is already in the live data
    W->>S: rebuild the row in the CURRENT data columns (by name) and append it; dob re-saved as text
    W->>D: take each of the row's files out of the trash (already live → left; permanently gone → counted)
    W->>S: mark the entry restoredAt / restoredBy; rebuild registration / examForm tabs; audit "restore_record"
    W-->>A: {success, filesRestored, filesAlreadyLive, filesMissing}
```

- The restored row is identical to the one deleted: same Application ID, timestamps, status columns and file IDs, so photos and documents show again as soon as the files are out of the trash.
- Files are restorable only while they are in the Drive trash (about 30 days); if some are gone, the row still comes back and the response says how many files are missing. A file shared with another application was never trashed and is simply left in place.
- The `deleted` tab holds **the current session only**: a session reset empties it. The archive copy made just before keeps all entries, but restoring from a closed session is a manual copy of the row from the archive Sheet.
- `adminDeletedPurge` (`admin` account only) erases an entry's saved copy for good — for privacy. The files, if still in the Drive trash, stay there until Google empties it.
- The listing never returns Aadhaar, mobile or bank columns — only name, Application ID, class, who/when, and restored status. (The tab itself contains everything, like the `data` tab, so it deserves the same care.)

---

## Auto crop & straighten (client-side)

`index.html` and `admin.html` contain the same self-contained crop module. For every upload it opens a full-screen crop screen *before* compression:

1. The picture is downscaled to ≤ 3000 px and drawn on a canvas.
2. **Auto-detect:** a ≤ 480 px copy is heavily blurred (erasing printed text), thresholded with Otsu's method, and the largest convex four-sided region is taken as the document (bright-on-dark and dark-on-bright are both tried). If nothing plausible is found, the corners start near the edges and the user is asked to drag them.
3. The user can drag any corner (with a magnifier loupe), rotate, reset to the full image, or switch to a straight rectangular crop.
4. **Crop & Straighten** solves a perspective transform and resamples into a flat, upright JPEG (max 2400 px).
5. That blob enters the normal pipeline: fixed-size resize + quality search for photo (50–100 KB) and signature (5–20 KB), or aspect-preserving compression to ~200 KB for documents (max side 1800 px).

If the crop screen fails to open the original file is used; cancelling discards the selection and leaves any existing file unchanged. `AUTO_CROP_FIELDS` (in each file) switches it off per field. `index.html` applies it to photo, signature, Aadhaar front/back, TC and Matric; `admin.html` applies it to the same six slots in the edit modal. The server only ever receives the final compressed image.

---

## Printable application & PDF download (client-side)

"Download application" (after submitting, or after a search reveal) opens a window built by `buildPrintableApplication()`:

- **One A4 page.** `@page { size: A4; margin: 0 }` fixes the paper and suppresses the browser's own date/"about:blank" header and footer. Fields are in a four-column table (two label/value pairs per row); long values (address) take a full row.
- **Shrink-to-fit.** `fitToPage()` measures the content and, if taller than the printable area, applies `transform: scale()` (a transform rather than CSS `zoom`, so the PDF capture renders it identically).
- **Download PDF button.** Loads html2canvas 1.4.1 and jsPDF 2.5.1 from cdnjs on first click, captures the page at 2x and saves one A4 PDF, `Application_<ID>.pdf`. Independent of the print dialog (Android Chrome has no paper-size / pages-per-sheet options). If the libraries can't load, an alert points to **Print**. The PDF is an image of the page.
- **Print button.** Browser print dialog; honours the A4 `@page` rule.

---

## Request flows

### Submitting a new application

```mermaid
sequenceDiagram
    participant U as Applicant (index.html)
    participant W as Code.gs (doPost)
    participant S as Google Sheet
    participant D as Google Drive
    participant M as MailApp

    U->>U: crop + compress uploads, validateForm(), collectFormData()
    U->>W: POST {action:'submit', ...fields, photo, signature, aadharFront, aadharBack, tc?, matric?}
    W->>W: LockService.getScriptLock() (serialize writes)
    W->>S: check for duplicate Aadhaar
    W->>D: saveImage_ / saveDocImage_ — files created PRIVATE in the live folder
    W->>S: appendRow(...) with genAppId_()   (regStatus / examFormStatus never read from the request)
    W->>S: append the student to the registration / examForm tab (best-effort)
    W->>M: sendApplicationEmail_() — only if the applicant gave an email
    W->>M: sendOwnerNotificationEmail_() — always
    W-->>U: {success, applicationId, photoFileId, signatureFileId, photoDataUri, signatureDataUri}
    U->>U: success window + printable download
```

Only the documents that apply to the class are sent (Aadhaar front/back always, optional for Class I; TC for Class IX; Matric for Class XI).

### Editing an application (public)

Same `submit` action with `isEdit: true` and `applicationId`. The applicant first passes **`loadForEdit`** (Aadhaar + mobile match, rate-limited per Aadhaar|mobile pair), whose response embeds data URIs for display and file IDs for resubmission. `handleSubmit_` then updates the row **in place**. For each document, nothing new supplied means the stored value is kept. The staff-only status columns are **carried over unchanged**. Any file the edit replaced is moved to the Drive trash (best-effort, after the row is written). The owner email fires again with `isEdit: true`.

### Public search → masked preview → reveal

```mermaid
sequenceDiagram
    participant U as Applicant (index.html)
    participant W as Code.gs (doGet / doPost)
    participant S as Google Sheet
    participant D as Drive (private file)

    U->>W: GET ?action=search&class&dob&type&value
    W->>W: checkSearchRateLimit_() (per class|type|value)
    W->>S: find a row where class, DOB and AppID/PEN all match (tolerantly)
    W-->>U: {found, preview: maskRecordForPreview_(record), revealToken}
    Note over W: preview has no file IDs at all (photo, signature, 4 documents blanked)
    U->>U: masked confirm screen; applicant types their 12-digit Aadhaar
    U->>W: POST {action:'searchReveal', applicationId, revealToken, aadhar}
    W->>W: verifyRevealToken_() (HMAC + 3-min expiry + appId match)
    W->>W: checkSearchRateLimit_('reveal_'+applicationId)
    W->>W: compare supplied Aadhaar with the record's (digits only)
    alt mismatch
        W-->>U: {success:false, error}
    else match
        W->>D: imageDataUri_() for photo + signature
        W->>S: logAudit_('(public)', 'search_reveal')
        W-->>U: {success, record} — unmasked, photo/signature embedded
        U->>U: buildPrintableApplication()
    end
```

The reveal token is HMAC-signed, scoped to one `applicationId`, and expires after `REVEAL_TOKEN_TTL_MINUTES`. Requiring the applicant's own Aadhaar at reveal time raises the bar above class + DOB + ID/PEN (which a classmate might know); it is rate-limited on its own key so a valid token can't be used to brute-force it.

**Tolerant matching.** The search compares class and date of birth format-insensitively so older or imported rows are still found:

- `normalizeClass_()` treats "Class XI", "XI", "11", "11th", "class-11" as the same class (Class IX still differs from XI).
- `dobCandidates_()` expands a stored DOB into every dd/MM/yyyy string it could mean: text with `/`, `-` or `.`; for a real Sheet date, its day in the script timezone *and* the spreadsheet's timezone; and each of these with day and month swapped when both are ≤ 12 (a US-locale Sheet reads 10/02/2010 as 2 October).

The Application ID / PEN must still match exactly, and the Aadhaar reveal step is unchanged. **`diagnoseApplication_()`** (run by hand) prints how one application is actually stored — class cell, DOB type and value, header positions — and which of class/DOB would fail, or that the ID isn't in the Sheet at all. Only the live (current-session) `data` tab is searched.

### Admin login, session, viewing images

```mermaid
sequenceDiagram
    participant A as Staff (admin.html)
    participant W as Code.gs (doPost)
    participant S as Google Sheet (admins / auditLog)
    participant C as CacheService
    participant D as Drive (private file)

    A->>W: POST {action:'adminLogin', username, password}
    W->>C: isLockedOut_(username)
    W->>S: verifyAdminCredentials_() — admins tab, or legacy ADMIN_PASSWORD
    alt invalid
        W->>C: recordFailedAttempt_() — backoff, maybe lockout
        W->>S: logAudit_('login_failed')
        W-->>A: {success:false, error}
    else valid
        W->>C: clearFailedAttempts_()
        W->>S: logAudit_('login_success')
        W->>S: rebuild registration / examForm tabs (best-effort, under the script lock)
        W-->>A: {success:true, token, username, displayName, expiresAt}
        A->>A: sessionStorage; header shows "Version: ... · Logged in as: ..."
    end

    Note over A,W: Later — staff opens a record
    A->>W: adminList — records carry bare file IDs, no bytes
    A->>W: getImage {token, fileId} (once per image)
    W->>W: requireAdminToken_()
    W->>D: imageDataUri_(fileId)
    W-->>A: {success, dataUri}
```

Every admin action sends the `token` instead of the password; `requireAdminToken_()` verifies its HMAC and expiry first. If the `admins` tab has no rows, the single `ADMIN_PASSWORD` is accepted and the username is informational. The admin-only actions (`adminExport`, the four session/clean-up actions, and file replacement inside `adminUpdate`) additionally require the username to be `admin` (`requireMainAdminToken_()` or an inline check).

### Admin edit (`adminUpdate`)

```mermaid
sequenceDiagram
    participant A as Staff (admin.html)
    participant W as Code.gs
    participant S as Google Sheet
    participant D as Drive

    A->>A: open edit modal; "admin" account also sees 6 upload boxes
    A->>A: choose file → crop & straighten → compress → hold in memory
    A->>W: POST {action:'adminUpdate', token, applicationId, fields, [photo, signature, aadharFront, aadharBack, tc, matric]}
    W->>W: requireAdminToken_(); LockService
    W->>S: find row by applicationId
    W->>W: apply fields (skip blocked columns; normalise dob / aadhar / otr)
    alt username is "admin"
        W->>D: saveImage_() for each fresh data: upload — new private file
        W->>W: write the new *FileId into the row
    else any other account
        W->>W: file inputs silently ignored
    end
    W->>S: setValues(row) + updatedAt
    W->>S: logAudit_('admin_update', applicationId + files replaced)
    W->>S: rebuild registration / examForm tabs (best-effort)
    W->>D: move the replaced files to the Drive trash (best-effort)
    W-->>A: {success, photoFileId, signatureFileId, aadharFrontFileId, aadharBackFileId, tcFileId, matricFileId}
    A->>A: update the in-memory row so the dashboard reflects it immediately
```

- **Plain fields.** One text input per field (the same set as the View modal). Any admin may do this. `handleAdminUpdate_` never writes `applicationId`, `submittedAt`, `updatedAt`, any `*FileId` column, the legacy `photoUrl`/`signatureUrl`, or `regStatus`/`examFormStatus` through `fields`. It normalises `dob` to dd/mm/yyyy and strips non-digits from `aadhar` and `otr`. It does **not** re-run the public form's validation or the duplicate-Aadhaar check.
- **File replacement.** Only the account named `admin`; enforced server-side (the UI also hides the boxes). Only fresh `data:` image URLs are accepted — a bare file ID in these inputs is ignored — and each becomes a brand-new private file via `saveImage_()`. The replaced file is moved to the Drive trash (see [File clean-up](#file-clean-up)).
- **Class-aware slots.** The TC box shows only while the modal's class value is `Class IX`, the Matric box only for `Class XI`; a pending TC/Matric upload is dropped at save time if the class no longer matches.

---

## Admin filters & status tracking

### Extra filters

`adminList` (and `adminExport`) accept optional `gender`, `category`, `stream`, `subject`, `regStatus` and `examStatus` fields alongside `search` and `class`, applied server-side in `getFilteredRecords_()` and combined with AND. `gender` / `category` / `stream` compare case-insensitively (`stream` is the stored `Arts` / `Science` / `Commerce` value); `subject` matches the subject *name* (board code ignored) in any of `subComp1, subComp2, subElec1, subElec2, subElec3, subAddl`; status filters take `done` or `pending`. `admin.html` shows only the filters that apply to the chosen class and sends only those:

| Class | Filters shown |
|---|---|
| IX | gender, caste (category), registration done / not done |
| X | gender, caste (category), exam form filled / not filled |
| XI | gender, caste, stream, registration done / not done, subject |
| XII | gender, caste, stream, exam form filled / not filled, subject |
| any other / all classes | none — the list behaves as before |

Changing the class clears the extra filters. The CSV export button sends the same search text, class and extra filters as the list on screen (`currentExtraFilters()`), so the downloaded file matches what is shown, without pagination. (The Session window's "download all data" deliberately sends **no** filters.)

### Status columns

- `regStatus` — registration, **Class IX and XI only**. `examFormStatus` — exam form, **Class X and XII only**. Each holds `Done` or is blank (= not done).
- **Only staff can write them.** `handleSubmit_` never reads them from a public submission (a forged value is ignored) and carries the stored value over when an applicant edits their own application. `handleAdminUpdate_` lists them as blocked columns.
- `adminSetStatus` changes a row only if its class suits the status type (class compared with `normalizeClass_()`); other rows are counted as `skippedClass` and left alone.

### Ways to mark

1. **Per row** — a button in the row's actions column.
2. **Bulk** — tick rows (a checkbox column appears when Class IX/X/XI/XII is selected) and use "mark selected" / "set selected back to pending".
3. **Upload a CSV or PDF** — below.

All three call `adminSetStatus {kind, applicationIds, value, source}` (`source` = `manual` or `upload`).

### Upload flow

```mermaid
sequenceDiagram
    participant A as Staff (admin.html)
    participant W as Code.gs
    participant S as Google Sheet

    A->>A: choose CSV/PDF (PDF text read in-browser with pdf.js)
    A->>A: extract ID-like tokens; if CSV has Name+DOB+parent columns, also read it as a student list
    A->>W: adminStatusMatch {kind, class, tokens, [people]}
    W->>S: read rows of that class only
    W->>W: match by ID, and/or by name + DOB + father/mother
    W-->>A: matched list (with mark true/false), already-done count, not-found / ambiguous / unmatched (nothing written)
    A->>A: staff reviews the preview
    A->>W: adminSetStatus {applicationIds to mark done, value:true, source:"upload"}
    A->>W: adminSetStatus {applicationIds to set back, value:false, source:"upload"}   (only when the list says NO)
    W->>S: write the status column in one batch; audit log entry; rebuild that tab
```

**Matching by ID.** A student matches if their **Application ID, PEN, Aadhaar or APAAR** equals any value found in the file (upper-cased, spaces and punctuation removed, so `1234 5678 9012` = `123456789012`). Tokens are runs of 8–25 letters/digits containing a digit, plus 4-4-4 Aadhaar groups; only students of the chosen class can match. Guardian Aadhaar and mobile numbers are deliberately not used (siblings share them). IDs are used for e.g. Class IX registration lists, which carry the unique Application ID.

**Matching a list without IDs** (e.g. the Inter registration CSVs). If the CSV has a Name column, a DOB column and a Father and/or Mother column, `admin.html` also reads it as a list of people (`extractPeople()`; the delimiter `, ; tab`, quotes and a BOM are handled) and sends `people: [{name, father, mother, dob, mark}]`. `matchPeopleToRows_()` then matches each file row to a student of the chosen class when **the name is the same, the date of birth is the same, and the father's or the mother's name is the same**:

- Names are compared ignoring case, punctuation, extra spaces and word order; DOB uses `dobCandidates_()` (text, real dates, day/month swaps).
- A row with a name but neither a DOB nor a parent's name is never matched.
- A row matching exactly one student is used; a row matching nobody (the student may not have applied online, or details differ) or several students (never guessed) is reported in the preview and skipped.
- If the file has a YES/NO column (e.g. "Form Downloaded"), the upload window asks how to read it: *YES = done, NO = not done* (students currently Done whose row says NO are set back to pending, and the preview says how many), or *being on the list = done*. Without such a column, being on the list means done.
- If a student is matched both by ID and by the list, "Done" wins.

**File handling is all in the browser.** CSV/text is read directly. PDFs are read with pdf.js 3.11.174 (loaded from cdnjs on first use — needs internet) and only work for PDFs with real text; scanned or photographed PDFs contain none. Name-based matching is CSV only. A CSV in which Excel turned long numbers into `1.11E+11` can't match.

### `registration` and `examForm` tabs

Generated, read-only views of the `data` tab so status can be read, filtered and printed straight from the Sheet:

- `registration` — Class IX and XI, status **Done** / **Not done**; `examForm` — Class X and XII, status **Filled** / **Not filled**.
- Columns: `applicationId, admClass, stream, studentName, fatherName, motherName, dob, gender, category, mobile, pen, status`; sorted by class then name; ID, DOB, mobile and PEN stored as text; a note on cell A1 says edits are overwritten.

| Event | Effect on the tabs |
|---|---|
| Any admin login | both tabs rebuilt (this also creates them; takes the script lock via `tryLock(5000)`, skipped if busy) |
| Status change (`adminSetStatus`, only if something changed) | that kind's tab rebuilt |
| Admin edit (`adminUpdate`) or delete (`adminDelete`) | both tabs rebuilt (a class change moves a student between tabs) |
| New public application | appended to the matching tab as not done (at the bottom until the next rebuild); a public *edit* is picked up at the next rebuild |
| Session reset | rebuilt from the now-empty `data` tab (header only) |

Every call is best-effort (`syncStatusSheetsSafe_`, `appendToStatusSheetsSafe_`, `refreshStatusSheetsAtLogin_`): a failure is only logged and can never fail the login, submission, edit, delete or status change that triggered it. `rebuildStatusSheets_()` rebuilds both by hand.

### Audit and permissions

Every status change is logged to `auditLog` as `status_reg` / `status_exam` with counts and `manual` / `upload`. Marking status is open to **every** admin account (unlike CSV export, file replacement and the Session window). To restrict it, add the `auth.username === 'admin'` check used in `handleAdminExport_` to `handleAdminSetStatus_` and `handleAdminStatusMatch_`.

---

## Sessions: archive and reset

Applications belong to the **current session**. The `admin` account manages sessions from the dashboard's **📅 सत्र / Session** window (every action is enforced again on the server).

### Session name

`currentSessionLabel_()` returns the `SESSION_LABEL` Script Property if set, otherwise the April–March session of today's date in `TIMEZONE` (e.g. `2026-27`). `nextSessionLabel_("2026-27")` is `2027-28` (blank if the name isn't in that form). A reset stores the new name in `SESSION_LABEL`. The public form's header computes its own April–March label from the date and is not affected.

### The four options (`adminSessionInfo`, and the actions below)

1. **Download all data** — the dashboard calls `adminExport` **with no filters** and saves every record, every column, as `uhsk-session-<label>-all-<date>.csv` (UTF-8 with BOM, so Excel shows Hindi correctly).
2. **Backup copy** (`adminSessionSnapshot`) — `makeSpreadsheetCopy_()` copies the whole spreadsheet, deletes the `admins` (password hashes) and `sessions` tabs from the copy, checks that the copy's `data` row count equals the live count, and moves it into a `backups` folder inside the live Drive folder. Nothing live changes.
3. **Clean up unused files** (`adminCleanupFiles`) — see [File clean-up](#file-clean-up).
4. **Start a new session** (`adminSessionArchive`) — below.

### What "start a new session" does

```mermaid
sequenceDiagram
    participant A as Staff (admin.html)
    participant W as Code.gs
    participant S as Google Sheet
    participant D as Google Drive

    A->>A: archive name, new name, "I downloaded the CSV" ticked, type RESET <name>
    A->>W: adminSessionArchive {confirm, archiveLabel, newLabel}
    W->>W: admin only; confirm must equal "RESET " + archive name; script lock (waits up to 30 s)
    W->>S: 1) ss.copy() — archive copy; delete admins + sessions tabs from the copy
    W->>W: row count of the copy's data tab must equal the live count — else discard the copy, STOP
    W->>D: 2) rename live folder "<name> — archive <session>"; create a new folder with the original name
    W->>W: set Script Property DRIVE_FOLDER_ID to the new folder
    W->>D: move the archive copy into the archived folder
    W->>S: 3) clear the live data rows (headers stay); rebuild registration / examForm (now empty)
    W->>S: 4) append a row to the sessions tab; set SESSION_LABEL; audit log "session_reset"
    W-->>A: {success, archiveUrl, archiveFolderUrl, newFolderUrl, records}
```

Design points:

- **The Drive folder is swapped, not copied file by file.** Moving thousands of files one by one would exceed Apps Script's 6-minute limit; renaming one folder and creating another is instant. File IDs don't change, so the archive Sheet's `*FileId` columns still point at the right files, now inside the archived folder.
- **The archive is verified before anything is touched.** If the copy can't be made or its row count doesn't match, the reset stops with nothing changed.
- **What survives:** `admins`, `auditLog` (full history), `sessions`, all code and properties (except the two noted above). **What is cleared:** the applications in `data`, the entries of the hidden `deleted` tab (the archive copy has them), and the generated `registration` / `examForm` content.
- **Live rows are emptied with `clearContent()`** (not row deletion), because Sheets can refuse to delete every non-frozen row of a sheet.
- The archive Sheet is a normal spreadsheet containing `data`, `auditLog`, `registration` and `examForm` as they were at the moment of the reset.

### Failure behaviour

| Where it fails | Result |
|---|---|
| Not the `admin` account, wrong confirmation text, no usable new name | refused; nothing changed |
| The archive copy can't be created, or its row count differs | stopped; unused copy discarded; nothing changed |
| Creating the new Drive folder fails | the folder rename is undone; copy discarded; live data untouched |
| A later step fails **before** the live data was cleared | copy discarded; the error says to check Sheet and Drive (the folder swap may already have happened — rows still in `data`, files in the archived folder — so retry the reset) |
| A step fails **after** the live data was cleared (e.g. writing the `sessions` row) | the archive copy is **kept** and its link is returned — it is now the only copy of the data; set `SESSION_LABEL` and add the `sessions` row by hand |

Every failure is written to the audit log as `session_reset_failed`.

### `sessions` tab and the Session window

The `sessions` tab gets one row per archive: `session, archivedAt, archivedBy, records, spreadsheetUrl, filesFolderUrl, newSession`. `adminSessionInfo` returns the current name, the number of applications (and per class) and the archives newest first; the window lists them with links.

### Consequences to remember

- Public search, "edit my application" and the duplicate-Aadhaar check see only the **current** `data` tab. An applicant from an archived session is not found and may apply again.
- Serial numbers in emails restart at 1 (they are the live row count).
- Restoring an archived application means copying its row from the archive Sheet back into `data`.
- A reset takes the script lock for as long as it runs; submissions arriving meanwhile wait (up to 15 s) and may be asked to retry — run it at a quiet time.

---

## Security model

| Concern | Mechanism |
|---|---|
| Admin password reuse across requests | Signed session token (HMAC-SHA256) replaces the password after login; `TOKEN_TTL_MINUTES` |
| Brute-forcing admin login | Per-username lockout after `MAX_LOGIN_ATTEMPTS` for `LOGIN_LOCKOUT_MINUTES`; growing `Utilities.sleep()` per failure |
| Brute-forcing public search / edit-lookup | `checkSearchRateLimit_()` — sliding-window counter via `CacheService` |
| Someone who knows class + DOB + ID/PEN getting the full record | Reveal also requires the applicant's own 12-digit Aadhaar, checked server-side, rate-limited on its own key |
| Leaking sensitive fields to an unauthenticated searcher | `maskRecordForPreview_()` masks Aadhaar, guardian Aadhaar, mobile, bank account, IFSC and blanks every file-ID column (photo, signature, 4 documents) and the legacy URL columns |
| Forging/replaying a reveal or session token | `base64(payload).hmac(payload)`; secret `ADMIN_TOKEN_SECRET` auto-generated in Script Properties |
| Concurrent writes corrupting data | `LockService.getScriptLock()` around submit, update, delete, status changes, clean-up and session actions |
| Duplicate applications | Aadhaar uniqueness check in `handleSubmit_` (edit offered instead) |
| Deleting the wrong row after data shifted | `handleAdminDelete_` re-checks the row's `applicationId` |
| Applicant pointing their record at someone else's file | `saveDocImage_()` accepts a bare file ID only if it's already on that application's own row. (Photo/signature accept any bare ID, but the file-clean-up rule "not used by any other application" means such a shared file is never trashed.) |
| Applicants tampering with registration / exam-form status | Status columns are never read from a public submission and are carried over on a public edit; `adminUpdate` can't write them |
| Bulk status change hitting the wrong class | `adminSetStatus` skips rows whose class doesn't suit the status type; uploads are previewed first and match only the chosen class |
| Admin edit touching identity/file fields via `fields` | Blocked-column list in `handleAdminUpdate_` |
| File replacement / export / session actions restricted to one account | `auth.username` must be `admin` (case-insensitive), checked server-side; the UI also hides the controls |
| Accidental or malicious file loss | Files are only moved to the Drive trash (30-day recovery), only if they are in the live folder and unused by any other application; sweep ignores non-upload names and files < 10 min old |
| Accidental session reset | `admin` only + exact typed phrase `RESET <session>` (and, in the UI, a tick that the CSV was downloaded) + a verified archive copy before anything is cleared |
| Password hashes leaking into backups | Snapshot and archive copies delete the `admins` tab (and `sessions`) |
| Accidental deletion of an application | A full copy of the row is saved before the delete (refused if that fails); one-click restore of the row and its files; only the `admin` account can erase the saved copy |
| Accountability for admin actions | Append-only `auditLog`: logins, failed logins, exports, deletes, `delete_files`, `restore_record`, `purge_deleted`, `admin_update`, `replaced_files`, `status_reg` / `status_exam`, `session_snapshot`, `session_reset`, `session_reset_failed`, `cleanup_files`, public search reveals |
| Image upload abuse | `saveImage_()` accepts only `image/jpeg`, `image/png`, `image/webp` data URLs |

**What the system deliberately does not do:** identify the visitor's Google account; collect browser-reported device info or geolocation (removed by request); permanently delete Drive files or restore archives automatically.

---

## Email notifications

Two independent paths fire from `handleSubmit_`, each in its own `try/catch`:

1. **Applicant confirmation** (`sendApplicationEmail_`) — only if `body.email` is present and passes a basic regex. Fires on new submissions and edits. Contains serial no., Application ID, student name, class, roll no.
2. **Owner/staff notification** (`sendOwnerNotificationEmail_`) — unconditional, on every submission and edit. Recipient: `OWNER_NOTIFY_EMAIL` if set, otherwise the deploying account. Same contents.

Both use the same `serialNo` (the data row count after the write). **Admin edits made in the dashboard send no email** — they are recorded in `auditLog`. `SMS_ENABLED` gates a third, disabled path (`sendSmsNotification_`) with a commented example for a provider like MSG91.

---

## Class XI/XII subject dropdowns

`index.html` builds six dependent `<select>`s from a hard-coded `SUBJECT_DATA` table (`Arts`, `Science`, `Commerce`) transcribed from BSEB's "Subject details with their numerical codes" sheets; each entry is `[subjectName, code]`, grouped `comp1`, `comp2`, `elective`, `additional`.

**Codes differ between groups** (Science: Urdu is `107` in Compulsory Group-2 but `126` in Additional), so every "already picked" check compares by **subject name only** (`subjectNameOf()` strips the trailing ` (code)`).

**Rules enforced automatically:** Compulsory Group-2 excludes Group-1's choice; the three Electives exclude each other; Additional excludes all five. `refreshSubjectDropdowns()` rebuilds all six on any change, and `rebuildSubjectSelect()` keeps a selection only if still valid. The stored value is `"SubjectName (Code)"`, e.g. `"Hindi (306)"` — plain text to the backend (and to the dashboard's subject filter, which matches the name part).

**Caveat:** applications from before this redesign hold free-text subjects that match no option, so those six fields come up blank when loaded for public editing and must be re-selected. The old values stay visible in the dashboard and CSV, and the admin edit modal uses plain text inputs for subjects, so staff can correct them directly.

---

## Extending the schema

To add a form field:
1. Add its key to `HEADERS` in `Code.gs` (existing sheets get the column appended automatically).
2. Add the input to `index.html` and its key to `fieldLabels` there.
3. Add the key to `fieldLabels` in `admin.html` so staff can see and edit it.
4. No change needed in `handleSubmit_`'s row building — it falls through to `body[key]` for any unspecialised header. (A *staff-only* column, like the status columns, must instead be special-cased there so it is never read from the request.)

To add a **document upload**: add an entry to `DOC_FIELDS` and the `*FileId` header to `HEADERS`, **and add the header to `FILE_ID_HEADERS`** (so file clean-up and the sweep know the column); add the field block, `DOCS` entry and `neededDocs()` rule in `index.html`; add its slot to the `slots` list in `admin.html`'s edit modal and to `fileSpecs` in `handleAdminUpdate_`; add the key to the document row in `openViewModal`.

To add a **status type**: add an entry to `STATUS_KINDS` (header, classes, tab name, labels) and its column to `HEADERS`, add its class mapping and texts to `STATUS_CLASS_KIND` / `STATUS_FIELD` / `STATUS_TEXT` in `admin.html`, and handle its filter key in `extraFiltersFromBody_()` and `getFilteredRecords_()`.
