# UMV Chochahi Chhapra — Online Admission System

A self-contained online admission system for **UMV Chochahi Chhapra, Paroo, Muzaffarpur** (UDISE: 10140301702), built entirely on free Google infrastructure — Google Sheets as the database, Google Drive for file storage, and Google Apps Script as the backend. No paid hosting, no external database, no API keys required for the core system.

> This documentation matches `Code.gs` as shipped in this folder and **`admin.html` version `v11-2026-12-27`** (shown in the dashboard header).

| File | Role |
|---|---|
| `Code.gs` | Backend — Google Apps Script Web App (API, data storage, auth, email, status tabs, file clean-up, sessions) |
| `index.html` | Public admission form — apply, edit, download / print an application |
| `admin.html` | Staff dashboard — search, filter, view, edit, delete, export; registration / exam-form tracking; session management; replace photo/signature/documents (`admin` account only) |
| `hash-generator.html` | Optional offline utility — creates password-hash rows for per-user staff logins |

Deployment: **[SETUP_GUIDE.md](./SETUP_GUIDE.md)** · Design and internals: **[ARCHITECTURE.md](./ARCHITECTURE.md)**

---

## Features

### For applicants (`index.html`)

- **Apply** — class, roll no. (optional), stream/language group/subjects, identity numbers (PEN, APAAR, Aadhaar, e-Shiksha, OTR), personal and family details, address, health details, previous school, bank details (for scholarship transfer), and uploads.
- **Class-dependent rules**
  - **Class I:** PEN, APAAR, Aadhaar, previous-school UDISE and the Aadhaar-card uploads are optional.
  - **Class IX / X:** a language-group selector appears.
  - **Class XI / XII:** stream and subject selection appears.
  - **Class IX:** a Transfer Certificate (TC) upload is required for a new application. **Class XI:** a Matric certificate upload is required.
- **Class XI/XII subject selection matches the official BSEB code sheet** — picking a stream (Arts / Science / Commerce) fills dropdowns for Compulsory Group-1, Compulsory Group-2, three Electives and an optional Additional subject, each showing the board's numerical code (e.g. "Hindi — 306"). Group-2 can't repeat Group-1, Electives can't repeat each other, and Additional can't repeat anything chosen, so an invalid combination can't be submitted.
- **Uploads with auto crop & straighten** — student photo, signature, Aadhaar card front and back, TC (Class IX), Matric certificate (Class XI). Each can be picked from the device or taken with the camera. A crop screen first **auto-detects the document's four corners and flattens the perspective**; the applicant can drag corners, rotate, use a plain rectangular crop, or use the full image. Photo (50–100 KB) and signature (5–20 KB) are then resized to fixed targets; documents keep their aspect ratio and are compressed to about 200 KB.
- **Preview before submitting** — a modal shows exactly what will be sent.
- **Edit a submitted application** — re-verify with Aadhaar + mobile number, then load and update the original record (the row is updated in place; no duplicate). Existing files are reused unless replaced; a file the applicant replaces is moved to the Drive trash.
- **Download / print an application** — opens a window built to fit **one A4 page**:
  - **Download PDF** builds the A4 PDF directly (works on Android, where the print dialog has no paper-size or pages-per-sheet options). It loads two small libraries from cdnjs, so it needs internet; the PDF is an image of the page, so its text can't be selected.
  - **Print** uses the browser's print dialog; the page is fixed to A4 with no browser header/footer.
  - Content that would still be too tall is scaled down automatically.
- **Self-lookup with masked preview** — search by class + DOB + (Application ID or PEN) without logging in. The result is a **masked preview** (most digits of Aadhaar/mobile/bank details hidden, no images) that the applicant must confirm by typing their own 12-digit Aadhaar before the **full** record and printable copy are released. Class and DOB are compared format-insensitively, so older records stored as "XI" / "11" or with a differently formatted date are still found. Only the **current session's** applications can be looked up (see [Sessions](#sessions-academic-years)).
- **One application per Aadhaar** (within the current session) — a duplicate is rejected and editing is offered instead.
- **Arithmetic CAPTCHA** on the edit-lookup and search actions, on top of server-side rate limiting.
- **Confirmation email** — sent only if the applicant filled in the optional email field: serial number, Application ID, student name, class, roll no.

### For staff (`admin.html`)

- **Login** with username + password. A signed, expiring session token replaces the password after login and lives in `sessionStorage` (cleared when the tab closes).
- **Search** by name, Application ID, PEN, mobile or Aadhaar, and filter by class; results are paginated server-side (100 per page, "Load more").
- **Filters by class** — extra filters appear when one of these classes is selected, combine with each other, and are cleared when the class changes:

  | Class | Filters shown |
  |---|---|
  | IX | gender, caste (category), registration done / not done |
  | X | gender, caste (category), exam form filled / not filled |
  | XI | gender, caste, **stream**, registration done / not done, **subject** |
  | XII | gender, caste, **stream**, exam form filled / not filled, **subject** |
  | any other class, or all classes | none |

  The **stream** filter (Arts / Science / Commerce) applies to Class XI and XII. The subject filter matches the subject name (not its board code) in any of the student's six subject choices, including the Additional one. The **CSV export** follows the same filters.
- **Registration (Class IX, XI) and exam-form (Class X, XII) status** — a "स्थिति" column shows ✔/✘ badges. Status can be set three ways:
  1. a button on each row;
  2. ticking rows and using the bulk buttons ("mark selected" / "set selected back to pending");
  3. **uploading a CSV or PDF** (see below).
- **Status upload (CSV / PDF)** — choose the class first, then **📤 CSV / PDF अपलोड कर स्वतः चिह्नित करें**. A **preview** shows who matched, who was already done, who would be set back to pending, and what matched nobody; nothing changes until you confirm. Two kinds of file are understood:
  - **Files with ID numbers** (CSV or text-based PDF): students are matched by **Application ID, PEN, Aadhaar or APAAR** — e.g. Class IX registration lists that carry the unique Application ID. Aadhaar may be written `1234 5678 9012`.
  - **Student lists without IDs** (CSV only, with columns such as *Student Name, Father Name, Mother Name, DOB, Form Downloaded*): students of the chosen class are matched by **name + date of birth + father's or mother's name** (case, punctuation, extra spaces and word order are ignored). If the file has a YES/NO column you choose how to read it: *YES = done, NO = not done*, or *being on the list = done*. File rows that match nobody, or more than one student, are reported and skipped — never guessed.
- **`registration` and `examForm` tabs in the Google Sheet** — generated, read-only views listing every Class IX/XI student (Done / Not done) and every Class X/XII student (Filled / Not filled) with name, parents, DOB, gender, category, mobile, PEN and status, sorted by class. See [ARCHITECTURE.md](./ARCHITECTURE.md#registration-and-examform-tabs).
- **View a record** — all fields plus photo, signature and uploaded documents, fetched on demand. Click a document to open it full size.
- **Edit** any record's plain data fields (typo in a name, mobile, address, class …) without the applicant's Aadhaar+mobile flow. Every admin account can do this. The Application ID, file IDs and status columns can't be changed this way.
- **Replace photo, signature, Aadhaar front/back, TC (Class IX) or Matric certificate** from the same edit modal — **`admin` account only**, with the same auto crop & straighten screen and size targets as the public form. The TC box shows only while the class field is `Class IX`, the Matric box only for `Class XI`. The replaced file is moved to the Drive trash.
- **Delete** a record (confirmation prompt + stale-row safety check). Before it is removed, the **whole row is saved in a hidden `deleted` tab** (if that copy can't be saved, the delete is refused); its uploaded files are moved to the Drive trash.
- **🗑 हटाए गए / Deleted** (every admin account) — lists deleted applications of the current session (name, class, who deleted it and when). **↩ वापस लाएँ** puts the row back exactly as it was (same Application ID, status, file IDs) and takes its photo/signature/documents out of the Drive trash. It refuses if the same Application ID or the same Aadhaar already exists (it names the existing application), and tells you if any file is already gone for good. The `admin` account can also **🗑 हमेशा के लिए हटाएँ** (erase the saved copy for privacy).
- **CSV export** of every record matching what is on screen — the **search text, the class and the gender / caste / stream / subject / registration or exam-form filters** — not only the loaded page; `admin` account only. If nothing matches, no file is created and a message says so. The export includes the `regStatus` and `examFormStatus` columns.
- **📅 सत्र / Session** (`admin` account only) — one window to manage the academic year: download **all** data of the session, make a **backup copy** in Drive, **clean up unused files**, and **start a new session** (archive everything, then clear the live data). See [Sessions](#sessions-academic-years).
- **Session expiry** — any API call reporting an invalid or expired session returns the dashboard to the sign-in screen.
- **Header** shows the dashboard version and who is logged in (e.g. "Version: v11-2026-12-27 · Logged in as: admin").

### Backend (`Code.gs`)

- **Google Sheet as database** — a `data` tab holds every application of the current session; columns are always looked up by header name, so new fields can be appended to `HEADERS` and old sheets migrate automatically.
- **Google Drive for files, kept private** — images are validated (JPEG/PNG/WebP only) and stored as separate private files. Bytes are only handed out embedded in an API response at the moment the requester has earned the right to see them — never as a standalone URL.
- **Restorable deletes** — a hidden `deleted` tab keeps a full copy of every deleted row; the dashboard restores it in one click (row + files).
- **Automatic file clean-up** — files of a deleted record, and files replaced by an edit (by staff or by the applicant), are moved to the **Drive trash** (recoverable for 30 days). Only files in the live Drive folder that no other application uses are ever touched. A one-off tool finds older leftovers.
- **Sessions** — archive a finished session (full copy of the Sheet + the Drive files kept in an archive folder) and start the next with a clean live Sheet; a `sessions` tab lists every archive with links.
- **Admin accounts** — an optional `admins` tab (username / SHA-256 password hash / display name), with automatic fallback to one shared password (`ADMIN_PASSWORD`) while that tab is empty.
- **Brute-force protection** — exponential backoff and lockout on admin login; sliding-window rate limits on public search, edit-lookup and reveal.
- **Append-only audit log** — `auditLog` records logins, failed logins, exports, deletions, admin updates (with which files were replaced), file clean-ups, registration / exam-form status changes, session snapshots and resets, and public search reveals.
- **Owner/staff notification email** on every submission and edit, whether or not the applicant gave an email.
- **SMS notifications** — stubbed out and disabled by default.
- **Maintenance functions** run by hand from the Apps Script editor (none is reachable remotely): `rebuildStatusSheets_()`, `previewUnusedFiles_()` / `trashUnusedFiles_()`, `diagnoseApplication_()` (explains why an application can't be found), `importLegacyData_()` / `migrateLegacyImage_()` (migrate from an older spreadsheet).

---

## Sessions (academic years)

The live Sheet (`data` tab) and the live Drive folder hold **one session at a time**. At the end of the year the `admin` account closes the session from the **📅 सत्र / Session** window:

| Option | What it does | Changes anything? |
|---|---|---|
| **1. Download all data (CSV)** | Every application of the session, every column (incl. registration / exam-form status), no filters, as `uhsk-session-<label>-all-<date>.csv` | No |
| **2. Backup copy in Drive** | A full copy of the Sheet (without the `admins` and `sessions` tabs) in a `backups` folder inside the live Drive folder | No |
| **3. Clean up unused files** | Checks, then moves files that no application uses to the Drive trash | Only after you confirm |
| **4. Start a new session** | (a) makes a verified full copy of the Sheet — if it doesn't match, **nothing is changed**; (b) archives the Drive files by renaming the live folder to `<name> — archive <session>` and starting a fresh empty folder; (c) clears the live applications (headers stay), empties the `deleted` tab and rebuilds the status tabs; (d) records the session in the `sessions` tab and audit log | Yes — typed confirmation required |

What a new session **keeps**: the `admins` tab, the `auditLog` (full history), the `sessions` list, all code and settings. What it **clears**: the applications in `data`, the entries in the `deleted` tab and the `registration` / `examForm` tabs (the archive Sheet keeps a copy of all of them). The archived Sheet and the archived Drive folder stay in your Drive, linked from the `sessions` tab and the Session window.

Things to know:
- Start a new session when **no applicants are submitting** — the operation holds the script lock while it works.
- After a reset the public search and "edit my application" only see the **new** session; an applicant from last year would apply afresh (the one-application-per-Aadhaar rule applies within the live data). Old applications are read from the archive Sheet.
- Restoring an archive into the live system is a manual job (copy rows back); the archive is an ordinary spreadsheet.
- The public form's header shows a session label derived from today's date (April–March); the dashboard's session name is `SESSION_LABEL` (default: the same April–March rule) and can be set when you start a new session.

Full details: [ARCHITECTURE.md](./ARCHITECTURE.md#sessions-archive-and-reset) and [SETUP_GUIDE.md](./SETUP_GUIDE.md#managing-sessions-new-academic-year).

---

## Who can do what

| Action | Any admin account | `admin` account only |
|---|---|---|
| Search, view records and images | ✅ | ✅ |
| Filter by gender / caste / stream / subject / status | ✅ | ✅ |
| Edit plain data fields | ✅ | ✅ |
| Mark registration / exam-form status (row button, bulk, CSV/PDF upload) | ✅ | ✅ |
| Delete a record (a restorable copy is saved; its files go to the Drive trash) | ✅ | ✅ |
| Restore a deleted application (row + files) | ✅ | ✅ |
| Erase a deleted record's saved copy for good | ❌ | ✅ |
| Replace photo / signature / Aadhaar front & back / TC / Matric | ❌ | ✅ |
| Export CSV | ❌ | ✅ |
| Session window: download all, backup, clean up unused files, start a new session | ❌ | ✅ |

The restrictions are enforced in `Code.gs`; hiding the buttons in `admin.html` is only a convenience. "`admin` account" means the username is literally `admin` (case-insensitive); `displayName` has no effect.

---

## Tech stack

- **Backend:** Google Apps Script (`doGet` / `doPost` Web App)
- **Database:** Google Sheets · **File storage:** Google Drive · **Email:** Apps Script `MailApp`
- **Frontend:** plain HTML/CSS/vanilla JavaScript — no build step, no frameworks
- **Loaded from CDNs when used:** Google Fonts (Noto Sans Devanagari, Inter); html2canvas 1.4.1 and jsPDF 2.5.1 (Download PDF); pdf.js 3.11.174 (reading text PDFs in the status upload)

---

## Project structure

```
.
├── Code.gs               # Apps Script backend — deploy as a Web App
├── index.html            # Public admission form (apply / edit / download)
├── admin.html            # Staff admin dashboard
├── hash-generator.html   # Optional offline utility — generates admins-tab password hashes
├── README.md
├── ARCHITECTURE.md
└── SETUP_GUIDE.md
```

---

## Quick start

1. Follow **[SETUP_GUIDE.md](./SETUP_GUIDE.md)** end to end: create the Sheet and Drive folder, set Script Properties, deploy the Web App, point both HTML files at the deployed URL.
2. Open `index.html` to test the public form; open `admin.html` and log in to test the dashboard.
3. (Optional) For individual staff logins instead of one shared password, use `hash-generator.html` — see [SETUP_GUIDE.md, step 9](./SETUP_GUIDE.md#9-optional-set-up-per-user-admin-accounts).

---

## Data privacy notes

- Aadhaar, guardian Aadhaar, mobile, bank account and IFSC are **masked** in the unauthenticated search preview. The full record is released only after a second step: a short-lived signed token plus the applicant typing their own 12-digit Aadhaar.
- **All uploaded files on Drive are private.** There is no standalone URL for them; bytes are embedded in a response the requester has already earned, or fetched by an admin on demand through a token-checked call.
- The photo, signature and all four supporting documents are blanked from the masked preview. The public "download application" copy shows photo and signature only; documents are viewable by the applicant in the edit flow and by staff in the dashboard.
- **Older applications** submitted before private storage keep working (the backend extracts the file ID from the old public link and serves it privately), but those *original* files stay publicly linkable until re-locked — see SETUP_GUIDE.md step 11.
- The `data`, `registration` and `examForm` tabs, **the backup/archive Sheets and the archived Drive folders** all contain personal details (names, parents, DOB, Aadhaar, mobile, bank details, uploaded documents). Share the Sheet and Drive folders only with people who should see them. Archive and backup Sheets are created without the `admins` tab, so they never hold password hashes.
- Files moved to the Drive trash are removed by Google after about 30 days; until then the Drive owner can restore them.
- **A deleted application is not erased from the Sheet:** its full row stays in the hidden `deleted` tab (so it can be restored) until you use **हमेशा के लिए हटाएँ** or start a new session. If you must remove someone's data completely, erase that copy too, and empty the Drive trash.

---

## Known limitations

- **Clean-up only covers files in the live Drive folder.** Files referenced by old public links that live elsewhere in Drive, files in archived folders, and the `backups` / archive Sheets are never touched automatically. Trashing is best-effort: if Drive refuses a call, the file stays and is picked up by the next "clean up unused files" check.
- **Restoring a deleted application** works for the current session, and its files only while they are still in the Drive trash (about 30 days; the row itself comes back regardless). Entries of a closed session are in the archive Sheet and are restored by copying the row by hand.
- **Archives are not restored automatically.** To bring an old application back, copy its row from the archive Sheet into `data` (its files are still in the archived Drive folder).
- **A session reset needs a quiet moment** (applicants submitting at the same time may see a brief "try again") and is not reversible from the dashboard, although nothing is lost: the archive keeps everything.
- **Status upload matching** needs an Application ID, PEN, Aadhaar or APAAR, or (CSV lists only) name + DOB + a parent's name. Scanned / photographed PDFs contain no text and can't be read; PDF reading needs internet. A CSV saved by Excel with long numbers converted to `1.1E+11` can't match.
- **`registration` / `examForm` tabs are generated** — typing into them has no effect and is overwritten; a public applicant's *edit* of their own details appears there at the next rebuild (next admin login, status change, admin edit or delete).
- The Download PDF button needs internet (CDN libraries) and produces an image-based PDF.

---

## License

Internal use for UMV Chochahi Chhapra. Adapt freely for your own school's admission process.
