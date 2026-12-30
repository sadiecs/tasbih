# Setup Guide

This guide takes you from a blank Google account to a fully working, deployed admission system — and then covers the yearly routine (new session, file clean-up). It assumes no prior Apps Script experience.

> Matches `Code.gs` as shipped in this folder and `admin.html` version `v11-2026-12-27`.

**Contents:** [0 Needs](#0-what-youll-need) · [1 Sheet](#1-create-the-google-sheet) · [2 Drive folder](#2-create-the-google-drive-folder) · [3 Apps Script](#3-create-the-apps-script-project) · [4 Properties](#4-set-script-properties) · [5 Deploy](#5-deploy-as-a-web-app) · [6 Point the HTML](#6-point-the-frontend-files-at-your-deployment) · [7 Host](#7-host-or-open-the-frontend-files) · [8 Test](#8-test-end-to-end) · [9 Staff accounts](#9-optional-set-up-per-user-admin-accounts) · [10 SMS](#10-optional-enable-sms-notifications) · [11 Re-lock old files](#11-optional-re-lock-files-from-before-private-storage) · [Registration tracking](#using-registration--exam-form-tracking) · [File clean-up](#file-clean-up) · [**Restoring a deleted application**](#restoring-a-deleted-application) · [**Managing sessions**](#managing-sessions-new-academic-year) · [Updating](#updating-the-backend-later) · [Finding an application](#finding-an-application-that-search-cant-find) · [Migrating](#migrating-data-from-an-older-spreadsheet-based-version) · [Troubleshooting](#troubleshooting)

---

## 0. What you'll need

- A Google account (the "owner" account — it receives submission notifications by default, and its quota and limits apply to Sheets, Drive and email sending).
- About 20–30 minutes for the first-time setup.

---

## 1. Create the Google Sheet

1. Go to [sheets.google.com](https://sheets.google.com) and create a new blank spreadsheet.
2. Name it something recognisable, e.g. `UMV Chochahi Chhapra — Admissions`. (Archive and backup copies are named after it.)
3. **Leave it empty.** `Code.gs` creates the tabs itself:
   - `data` — the first time it runs (one row per application of the current session);
   - `admins`, `auditLog` — the first time they are needed;
   - `registration` and `examForm` — read-only status views, created the first time an admin logs in to the dashboard (see [ARCHITECTURE.md](./ARCHITECTURE.md#registration-and-examform-tabs));
   - `deleted` — a **hidden** tab that keeps a copy of every deleted application (created at the first delete; see [Restoring a deleted application](#restoring-a-deleted-application));
   - `sessions` — the list of archived sessions, created the first time you start a new session.
4. Copy the **Sheet ID** from the URL:
   ```
   https://docs.google.com/spreadsheets/d/  1AbCdEfGhIjKlMnOpQrStUvWxYz...  /edit
                                             └──────────── this part ────────────┘
   ```

---

## 2. Create the Google Drive folder

1. Go to [drive.google.com](https://drive.google.com) and create a folder, e.g. `UMV Admission Files`.
2. Open it and copy its **Folder ID** from the URL:
   ```
   https://drive.google.com/drive/folders/  1XyZ...
                                             └── this part ──┘
   ```
3. This folder holds every applicant's photo, signature and supporting documents (Aadhaar front/back, TC, Matric certificate) **of the current session**. **The files stay private** — the script never sets public sharing, and you don't need to touch sharing settings. Access is only brokered through the deployed script (see [ARCHITECTURE.md](./ARCHITECTURE.md#file-storage--access-model)).
4. Keep this folder where you can find it. When you start a new session the system renames it to `<name> — archive <session>` and creates a fresh folder with the original name next to it (in the same parent folder).

---

## 3. Create the Apps Script project

1. From inside the Sheet, go to **Extensions → Apps Script**.
2. Delete any placeholder code.
3. Paste the entire contents of `Code.gs` into the editor.
4. Save (`Ctrl/Cmd + S`).
5. Rename the project, e.g. `UMV Admissions Backend`.

---

## 4. Set Script Properties

1. In the Apps Script editor open **Project Settings** (gear icon).
2. Under **Script Properties** → **Add script property**, add:

| Property | Value | Required? |
|---|---|---|
| `SHEET_ID` | Sheet ID from step 1 | **Yes** |
| `DRIVE_FOLDER_ID` | Folder ID from step 2 | **Yes** |
| `ADMIN_PASSWORD` | A password of your choice, e.g. `ChangeMe123!` | Yes, unless you set up the `admins` tab ([step 9](#9-optional-set-up-per-user-admin-accounts)) |
| `OWNER_NOTIFY_EMAIL` | Address for owner notifications | No — defaults to the deploying Google account |
| `SESSION_LABEL` | Current session name, e.g. `2026-27` | No — defaults to the April–March session of today's date |

> `ADMIN_TOKEN_SECRET` is **not** something you set — the script generates it the first time an admin logs in.
>
> **Two properties are changed by the system itself when you start a new session:** `DRIVE_FOLDER_ID` is switched to the new, empty folder, and `SESSION_LABEL` is set to the new session's name. Don't be surprised to see different values later.

3. Save.

---

## 5. Deploy as a Web App

1. Click **Deploy → New deployment**.
2. Click the gear icon next to "Select type" → **Web app**.
3. Fill in:
   - **Description:** anything, e.g. `v1`
   - **Execute as:** **Me** — lets the script read/write the Sheet and Drive without visitors needing a Google account.
   - **Who has access:** **Anyone** — the public form and dashboard must reach it without a Google login.
4. Click **Deploy**.
5. On first deploy Google asks you to **authorise** the app: click through, choose your account, "Advanced" → "Go to [project name] (unsafe)" if warned (expected for a private, unverified script you wrote yourself), and **Allow** (Sheets, Drive, Gmail).
6. Copy the **Web app URL**:
   ```
   https://script.google.com/macros/s/AKfycb.../exec
   ```

> ⚠️ **The live URL serves a pinned version.** After editing `Code.gs` you must publish a new version — see [Updating the backend later](#updating-the-backend-later).

---

## 6. Point the frontend files at your deployment

1. In `index.html`, find `CONFIG.WEB_APP_URL` and replace it with the URL from step 5.
2. Do the same in `admin.html` (it has its own `CONFIG.WEB_APP_URL`).
3. Save both.

---

## 7. Host (or open) the frontend files

- **Just testing:** double-click `index.html` / `admin.html`; `fetch` calls to the Apps Script URL work without a local server.
- **Real deployment:** upload them to any static host — GitHub Pages, Netlify, Google Sites, or your school's hosting.
- **Keep the dashboard low-profile:** `admin.html` has its own login; hosting it at a less obvious path adds a thin extra layer, but the login is what protects it — don't rely on obscurity.

The crop screen runs entirely in the browser with no setup. These features load a small library from a CDN the first time they're used, so they need internet access: **Download PDF** on the application window (html2canvas, jsPDF) and reading a **PDF in the status upload** (pdf.js). Google Fonts are also loaded from a CDN.

---

## 8. Test end-to-end

1. **Submit an application.** In `index.html`, fill the form for **Class XI** and choose a stream. Confirm the six subject dropdowns fill with board codes (e.g. "Hindi — 306"), Group-2 won't repeat Group-1, and Electives won't repeat each other. Leave Roll No blank once to confirm that's allowed.
2. **Try the uploads.** For photo, signature, Aadhaar front, Aadhaar back and the Matric certificate (shown for Class XI; the TC appears for Class IX), choose a file or use the camera. The crop screen should open and auto-detect the document edges; drag a corner, then press **Crop & Straighten**. Check the preview and the size shown under each box. Enter your own email address so you can check step 4.
3. **Check the Sheet.** A new row should appear in `data` with the six `*FileId` columns filled and the subject columns holding `"SubjectName (Code)"` values.
4. **Check email.** The owner notification (to `OWNER_NOTIFY_EMAIL` or your account) and the applicant confirmation should both show serial number, Application ID, name, class and roll no.
5. **Dashboard login.** Open `admin.html` and log in as `admin` with the `ADMIN_PASSWORD` from step 4. The header should read "Version: v11-2026-12-27 · Logged in as: admin" and show a **📅 सत्र / Session** button. Click **"देखें" (View)** and confirm the photo, signature and documents load (they're fetched on demand). Click a document to open it full size.
6. **Status tabs.** Open the Sheet: two new tabs, `registration` and `examForm`, should now exist (created at your login). `registration` should list the Class XI application you just made as **Not done**.
7. **Admin edit — plain fields.** Click **"संपादित करें" (Edit)**, change a field such as the mobile number, and save. The dashboard should update immediately.
8. **Admin edit — files (`admin` account only).** In the same modal you should see upload boxes for photo, signature, Aadhaar front and back, and the TC or Matric box matching the record's class. Pick a new file for one of them: the crop screen opens, then the preview updates. Save and re-open **View** to confirm. Change the class field to `Class IX` and confirm the TC box appears and the Matric box disappears. **Then open the Drive folder's Trash:** the photo you just replaced should be there.
9. **Non-`admin` check.** If you created a second account ([step 9](#9-optional-set-up-per-user-admin-accounts)), log in as it: the Edit modal should show only text fields, and the Export button and the Session button should be absent. Filters, status marking and delete still work.
10. **Filters and status.** In the dashboard pick **Class XI**: gender, caste, stream (Arts / Science / Commerce), registration and subject filters appear (Class IX: gender, caste, registration; Class X: gender, caste, exam form; Class XII: gender, caste, stream, exam form, subject). Choose a stream and click **CSV एक्सपोर्ट** as `admin`: the downloaded file should contain exactly the students shown. Click a row's **✔ पंजीकरण पूर्ण करें** button — the badge changes, and the `registration` tab and the `regStatus` column in `data` follow.
11. **Status upload.** With a class selected, click **📤 CSV / PDF अपलोड कर स्वतः चिह्नित करें** and upload either a file containing Application IDs / PENs / Aadhaar numbers, or a student list CSV (Student Name, Father Name, Mother Name, DOB, Form Downloaded). Press **जाँचें**, read the counts (found / not found / unclear, and how a YES/NO column is read), then confirm. Check the Sheet.
12. **Delete a test record — and bring it back.** Delete the test application: the row disappears, and its photo, signature and documents move to the Drive Trash (the `auditLog` tab shows `delete` and `delete_files` entries; a hidden `deleted` tab now exists). Then click **🗑 हटाए गए / Deleted** in the header, find the application and press **↩ वापस लाएँ**: it returns to the list exactly as it was, and its files leave the Drive Trash.
13. **Session window (safe parts only).** Click **📅 सत्र / Session**. Check the session name and the application count. Press **⬇ पूरा डेटा डाउनलोड करें** (a CSV with every application) and **💾 बैकअप कॉपी बनाएँ** (a link to a backup Sheet appears; it is stored in a `backups` folder inside your Drive folder and contains no `admins` tab). **Don't press "नया सत्र" yet** — see [Managing sessions](#managing-sessions-new-academic-year).
14. **Download PDF.** From the success window or the download tab, open the application window and click **⬇ Download PDF** (needs internet). Confirm you get a single-page A4 PDF with every field visible. Try it once on a phone. Then try **Print** on a desktop: the preview should say 1 sheet of paper with no "about:blank" header.
15. **Public download flow.** In `index.html`, use "आवेदन डाउनलोड करें" with the class, DOB and Application ID/PEN. Confirm the masked preview shows **no** images, that it asks for the 12-digit Aadhaar (and rejects a wrong one), and that the correct Aadhaar produces a printable copy **with** photo and signature.
16. **Public edit flow.** Use "आवेदन संशोधित करें" **without** touching any upload, and save. Confirm it updates the existing row (no new row), the stream and subjects reappear in the dropdowns, all images still display, and any registration status staff had set is still there. Then edit again **with a new photo**: the old photo should appear in the Drive Trash.

---

## 9. (Optional) Set up per-user admin accounts

By default all staff share one password (`ADMIN_PASSWORD`). To give each person their own login:

1. Open the Sheet's `admins` tab (created automatically on first login, or add it with headers `username`, `passwordHash`, `displayName`).
2. Each password must be stored as a **SHA-256 hash, base64-encoded**, matching `hashPassword_()` in `Code.gs`. Easiest: open **`hash-generator.html`** (it runs fully offline), enter username, password and display name, click **Generate Hash**, then **Copy Row** — a tab-separated row ready to paste.

   *Alternative:* temporarily add and run this in the Apps Script editor, copy the logged value, then delete the function:
   ```js
   function generateHash() {
     Logger.log(hashPassword_('the-password-you-want'));
   }
   ```
3. Paste the row into `admins`: `username` (e.g. `principal`), `passwordHash` (never the plain password), `displayName` (e.g. `Principal Sir`).
4. Repeat for each staff member.
5. **Once `admins` has any rows, the legacy `ADMIN_PASSWORD` stops working** — every login needs a matching row.
6. **Permissions.** Every account can search, filter, view, edit text fields, delete, and mark registration / exam-form status. Only the account whose `username` is literally **`admin`** (case-insensitive) can **export CSV**, **replace photo, signature, Aadhaar front/back, TC or Matric certificate**, and use the **Session window** (download all data, backup, clean up unused files, start a new session). Other accounts never see those controls and are refused server-side if they try. To give someone those abilities, give their row the username `admin`; `displayName` has no effect.

---

## 10. (Optional) Enable SMS notifications

SMS is disabled (`SMS_ENABLED = false`) because it needs a paid third-party gateway.

1. Sign up with an SMS provider (MSG91, Fast2SMS, Twilio, …).
2. In `Code.gs`, fill in the commented `UrlFetchApp.fetch()` call in `sendSmsNotification_()`.
3. Store the API key as a Script Property (e.g. `SMS_API_KEY`), not in the code.
4. Set `SMS_ENABLED = true`.
5. Redeploy (see below).

---

## 11. (Optional) Re-lock files from before private storage

Skip this for a fresh setup.

If an existing deployment used to share photos/signatures publicly, only **new** uploads are private; files already in the folder keep their public sharing. To lock them, run once from the Apps Script editor:

1. Add a temporary function:
   ```js
   function relockExistingImages_() {
     var folder = getFolder_();
     var files = folder.getFiles();
     var relocked = 0, alreadyPrivate = 0;
     while (files.hasNext()) {
       var file = files.next();
       try {
         file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
         relocked++;
       } catch (err) {
         alreadyPrivate++;
       }
     }
     Logger.log('Re-locked: ' + relocked + ', already private/skipped: ' + alreadyPrivate);
   }
   ```
2. Select it in the function dropdown and click **Run**.
3. Check **Executions** for the counts.
4. Every file in the folder is now private. Older applications still work, because `resolveFileId_()` extracts the file ID from the old link column; only the raw Drive link stops working in a browser.
5. Delete the temporary function afterwards (optional).

---

## Using registration / exam-form tracking

1. **Pick a class** in the dashboard (IX, X, XI or XII). The filter row and status tools appear.
2. **Mark students:**
   - one at a time with the row's button;
   - in bulk: tick rows and use "mark selected" / "set selected back to pending";
   - from a file (below).
3. **Uploading a file.** Click **📤 CSV / PDF अपलोड कर स्वतः चिह्नित करें**, choose the file, press **जाँचें / Check matches**, review the preview, and confirm. The preview shows how many students were found, how many are already done, how many would be set back to pending, and which file rows matched nobody.
   - **Files with ID numbers** (CSV, or a PDF with real text): students match by **Application ID, PEN, Aadhaar or APAAR**. This is how Class IX registration lists (which carry the unique Application ID) are handled.
   - **Student lists without IDs** (CSV only): columns *Student Name*, *Father Name* and/or *Mother Name*, *DOB* (and optionally a YES/NO column such as *Form Downloaded*). Students match by name + date of birth + a parent's name. If there is a YES/NO column, choose whether **YES = done and NO = not done**, or **being on the list = done**.
4. **Read it in the Sheet:** the `registration` tab (Class IX/XI: Done / Not done) and `examForm` tab (Class X/XII: Filled / Not filled) list every student of those classes with name, parents, DOB, gender, category, mobile, PEN and status, sorted by class. They are generated — don't type in them.

**What updates the tabs:** every admin login (full rebuild), every status change, admin edit and delete, and each new public application (appended at the bottom until the next rebuild). To rebuild right now, run `rebuildStatusSheets_()` from the Apps Script editor.

---

## File clean-up

Uploaded photos, signatures and documents are cleaned up **automatically**, so the Drive folder doesn't fill with files nobody needs:

| What happens | What the system does with the files |
|---|---|
| You delete a record in the dashboard | its files are moved to the Drive **Trash** |
| You (as `admin`) replace a photo/signature/document in the edit modal | the replaced file goes to the Trash |
| An applicant edits their application and uploads a new photo/signature/document | the replaced file goes to the Trash |

- **Nothing is permanently deleted.** Open **Drive → Trash**, right-click the file, **Restore**. Google empties the trash after about 30 days.
- A file is only touched if it is in the **live** Drive folder and **no other application uses it**. Files elsewhere in Drive, in archived folders and in `backups` are never trashed.
- It is **best-effort**: if Drive refuses a call, the delete or edit still succeeds and the file simply stays (the sweep below finds it later).
- To switch it off, set `TRASH_FILES_ON_DELETE` and/or `TRASH_REPLACED_FILES` to `false` at the top of `Code.gs` and redeploy.

### Clearing up older leftovers (one-off)

Files that piled up **before** this existed (deleted records, replaced photos), or whose trashing failed, are not referenced by any application any more. To find and clear them:

**In the dashboard (admin account):** **📅 सत्र / Session** → section **3. अनुपयोगी फाइलें साफ़ करें** → **🔍 जाँचें**. It shows how many files were scanned, how many are in use, and how many are unused (with the total size and some sample names). Nothing is changed yet. If the numbers look right, press **🗑 … फाइलें Trash में भेजें** and confirm.

**Or from the Apps Script editor:** run `previewUnusedFiles_()` (read the result under **Executions**), then `trashUnusedFiles_()`.

What the sweep will and won't touch: only files directly inside the live folder whose names look like the system's uploads (`<id>_photo.jpg`, `_signature`, `_aadharFront`, `_aadharBack`, `_tc`, `_matric`); never files younger than 10 minutes; nothing in sub-folders; nothing you stored there under another name. If it reports "समय सीमा" (time limit), just run it again.

---

## Restoring a deleted application

Every deleted application is kept, as a full copy, in a **hidden `deleted` tab** of the Sheet, so a mistaken delete can be undone — by any admin account.

**To bring one back**
1. Click **🗑 हटाए गए / Deleted** in the dashboard header. The window lists the current session's deleted applications (newest first) with who deleted them and when.
2. Press **↩ वापस लाएँ** next to the application and confirm.
3. The application is back in the list with the same Application ID, status and details, and its photo, signature and documents are taken out of the Drive Trash. The window shows ✔ with who restored it and when.

**What can stop a restore (the window says why)**
| Message | Meaning | What to do |
|---|---|---|
| "इसी आधार से आवेदन पहले से मौजूद है (Application ID: …)" | The applicant applied again with the same Aadhaar | Decide which to keep; delete the new one (or leave it) and restore the old one only if you need both |
| "यह Application ID अभी सूची में मौजूद है" | It is already back (or was re-added by hand) | Nothing to do |
| "… फाइल(ें) Trash से भी हट चुकी हैं" (warning after a successful restore) | The row is back, but some photos/documents were deleted for good (Drive empties the trash after ~30 days) | Ask the applicant to upload them again (or edit the record and replace them) |

**Good to know**
- Restoring works for the **current session**. When you start a new session the `deleted` list is emptied; the archive Sheet keeps those entries (copy a row back by hand if ever needed).
- The `admin` account also sees **🗑 हमेशा के लिए हटाएँ** on each entry: it erases the saved copy for good (use it when a person's data must be removed completely; also empty the Drive Trash for their files). After that the application can no longer be restored.
- If a delete ever says *"हटाने से पहले सुरक्षित प्रति नहीं बन सकी, इसलिए आवेदन नहीं हटाया गया"*, the restore copy couldn't be saved, so **nothing was deleted** — check the Sheet isn't full/locked and try again.
- To look at the hidden tab itself: in Google Sheets open the **All sheets** menu (☰ at the bottom left) and choose `deleted`, then right-click its tab → **Show sheet**. It holds personal data — don't edit it.
- **Without the window** (e.g. an entry older than the current session): copy the row from the `deleted` tab, or from an archive Sheet, and paste it as values into the first empty row of the live `data` tab; restore the files from **Drive → Trash** by searching the Application ID.

---

## Managing sessions (new academic year)

The live Sheet and Drive folder hold **one session at a time**. When the year's admissions are finished, close the session from **📅 सत्र / Session** (visible only to the `admin` account).

### What it keeps and what it clears

| | |
|---|---|
| **Kept** | the `admins` tab (staff logins), the whole `auditLog`, the `sessions` list, all code and settings |
| **Archived** (kept, but moved aside) | a full copy of the Sheet (`data`, `auditLog`, `registration`, `examForm` as they were — **without** the `admins` and `sessions` tabs) and the Drive folder with every applicant's files |
| **Cleared** | the applications in the live `data` tab, the entries of the hidden `deleted` tab (the archive copy has them), and the `registration` / `examForm` tabs (rebuilt empty) |

### Before you start (checklist)

1. **Pick a quiet moment** — no applicants submitting. The operation locks the system while it works (usually a few seconds to about a minute).
2. **Download everything:** Session window → **1. ⬇ पूरा डेटा डाउनलोड करें**. Save the CSV somewhere safe (it has every column; photos and documents are not inside it, they stay in Drive).
3. *(Optional but sensible the first time)* **Make a backup copy:** **2. 💾 बैकअप कॉपी बनाएँ** — open the link and check that the backup Sheet has your applications.
4. *(Optional)* **Clean up unused files:** section 3, so the archive holds only files that belong to applications.
5. Make sure nobody else is in the middle of an edit in the dashboard.

### Starting the new session

1. In **4. नया सत्र शुरू करें**, check the two names — **Archive किए जाने वाले सत्र का नाम** (default: the current session, e.g. `2026-27`) and **नए सत्र का नाम** (default: the next one, e.g. `2027-28`). Edit them if your school names sessions differently.
2. Tick *"मैंने … CSV में डाउनलोड कर लिया है"*.
3. Type the sentence shown, exactly, e.g. `RESET 2026-27` (capital letters; it follows the archive name you entered). The red button stays disabled until the tick and the exact sentence are there.
4. Press **⚠ Archive करें और नया सत्र शुरू करें** and wait — don't close the page.
5. On success you see links to the **Archive Sheet** and the **archived files folder**, the dashboard list becomes empty, and the new session name is shown.

### After the reset

- **Check:** open the Archive Sheet (the `data` tab should have all of last session's applications); open the archived folder (it is named `<your folder name> — archive 2026-27` and contains the files and the archive Sheet); confirm the live Sheet's `data` tab holds only the header row.
- **Script Properties changed by the system:** `DRIVE_FOLDER_ID` now points to the new empty folder and `SESSION_LABEL` to the new session. This is expected.
- **Applicants:** the public form works as usual for the new session. Last year's applicants are no longer found by "download / edit my application" (those look only at the live data) and could apply again.
- **Looking up an old student:** open the archive Sheet from the Session window's list (**पिछले सत्र**), or from the `sessions` tab. Their files are in the archived folder; the file IDs in the archive Sheet still match.
- **The public form's header** shows the April–March session of today's date (`index.html` computes it by itself); it isn't changed by a reset.

### Restoring an old application into the live Sheet

There is no automatic restore. Copy the student's row from the archive Sheet's `data` tab into the live `data` tab (same columns). Their photo/signature/documents are still in the archived Drive folder and the file IDs in the row keep working. If you later delete that restored record, its files are *not* moved to the Trash (they are not in the live folder), so nothing from the archive is lost by accident.

### If something goes wrong

The Session window shows the error. Typical cases:

| Message / situation | What it means | What to do |
|---|---|---|
| "पुष्टि वाक्य गलत है" | The typed sentence doesn't match | Type exactly `RESET <archive name>` |
| "आर्काइव कॉपी मेल नहीं खाई — कुछ नहीं बदला" | The copy of the Sheet didn't match the live data | Nothing was changed; try again, or make a backup first |
| Other error shown | A Drive/Sheets step failed | Check the Sheet and the Drive folder before retrying. If the live `data` tab still has your applications, nothing was lost; retry. If the error message includes a link to an archive Sheet and the live `data` tab is empty, **that link holds your data** — keep it, set `SESSION_LABEL` by hand and add a row to `sessions` |
| Archive made, but the dashboard still shows old data | The page wasn't refreshed | Press 🔄 रिफ्रेश |

Every reset (successful or not) is in the `auditLog` tab (`session_reset`, `session_reset_failed`).

> **First time:** the Drive and Sheet operations behind a reset are standard, but the first run is the real thing. Do steps 2 and 3 of the checklist first, and keep the downloaded CSV, so that you hold your data in three places before you press the red button.

---

## Updating the backend later

Whenever you edit `Code.gs` after the first deployment:

1. Save your changes.
2. **Deploy → Manage deployments**.
3. Click the pencil/edit icon on your active Web app deployment.
4. Under **Version**, choose **New version**.
5. Click **Deploy**.

The `/exec` URL stays the same, so you don't need to touch `CONFIG.WEB_APP_URL`. Creating a brand-new deployment instead would give a different URL — avoid that unless you want two versions side by side.

**Upgrading from an older version:** replace `Code.gs`, publish a **New version**, then replace the hosted `index.html` and `admin.html`, and hard-refresh (Ctrl+Shift+R). **Deploy the backend before the new `admin.html`**, otherwise the new buttons (save in the edit modal, status buttons, the Session window) fail with "Unknown action". On an existing Sheet the new columns (`aadharFrontFileId`, `aadharBackFileId`, `tcFileId`, `matricFileId`, `regStatus`, `examFormStatus`) are appended automatically on the next read/write; older rows simply have them blank, so existing students show as "not done" until marked. Log in to the dashboard once so the `registration` and `examForm` tabs are created. The new file clean-up and session features use the same Google services as before; if Google asks you to authorise the script again, allow it.

If you only changed `admin.html`, no Apps Script step is needed — just replace the hosted file. Bump `ADMIN_UI_VERSION` near the top of its script each time; the header displays it next to the username, which tells you whether a browser runs the latest copy or a cached one.

---

## Finding an application that search can't find

The public search matches class, date of birth and Application ID / PEN **in the current session**. It already tolerates "XI" vs "Class XI" and differently formatted dates. If an application still isn't found:

1. (If a new session was started since) check the archive Sheet — the application may belong to an earlier session.
2. In the Apps Script editor open `diagnoseApplication_()` and set the three values at its top: `APP_ID`, `SEARCH_CLASS` (as picked in the form) and `SEARCH_DOB` (`dd/MM/yyyy`).
3. Select it in the function dropdown and **Run**.
4. Read the log under **Executions**: it shows how the record is actually stored (class cell, DOB type and value, header positions) and whether class and DOB would match — or that the ID isn't anywhere in the `data` tab (wrong Sheet/tab, deleted, or in an archive).

It prints only how the class, DOB and ID are stored; nothing is sent anywhere.

---

## Migrating data from an older spreadsheet-based version

If you have applications in an older, differently-structured spreadsheet:

1. In `Code.gs`, find `importLegacyData_()` near the bottom.
2. Fill in `LEGACY_SHEET_ID` and `LEGACY_SHEET_NAME`.
3. Fill in `COLUMN_MAP`, mapping each new field name (from `HEADERS`) to your old sheet's exact column header. Omit fields your old sheet lacked; they import blank.
4. **If the old sheet stored photo/signature as Drive links or file IDs**, map them under the special `photoUrl` / `signatureUrl` keys — not `photoFileId` / `signatureFileId`. Each triggers `migrateLegacyImage_()`, which makes a **fresh private copy** in this deployment's folder; the original is untouched (if it was public, it stays public). Supporting documents (Aadhaar, TC, Matric) and the status columns are not migrated by this tool.
5. Select `importLegacyData_` in the function dropdown and **Run**.
6. Check **Executions** for the summary: rows imported, skipped as duplicates, skipped for no Application ID, and any image copies that failed (that row still imports with the field blank).
7. Check the `data` tab, and if you migrated images, open a record in the dashboard and confirm they show via "View".
8. The function isn't wired to `doGet`/`doPost`, so it can't be triggered remotely. Re-running is safe: rows whose `applicationId` already exists are skipped.
9. Afterwards you can delete `importLegacyData_` and `migrateLegacyImage_` (optional).

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `"Server Configuration Error: SHEET_ID is not set"` | Script Property missing | Add `SHEET_ID` in Project Settings → Script Properties |
| `"Unknown action"` on login / submit / **saving an edit** / **status buttons** / **Session window** | Live deployment runs older code than the editor | Deploy → Manage deployments → edit → **New version** → Deploy |
| Login always fails with the right password | `ADMIN_PASSWORD` not set, or the `admins` tab has rows but none match | Check Script Properties or the `admins` entries |
| Login works but every action says "Unauthorized" / "session expired" | Token expired (`TOKEN_TTL_MINUTES`, default 60) | Log in again |
| "बहुत अधिक प्रयास" (too many attempts) | Rate limiter / lockout tripped from repeated testing | Wait out `LOGIN_LOCKOUT_MINUTES` / `SEARCH_WINDOW_MINUTES` (counters are keyed by username / search value, not by browser) |
| Upload rejected | Unsupported format | Only JPEG, PNG and WebP are accepted |
| Crop screen doesn't open on upload | Format not allowed (rejected first), or the crop module failed | The original file is used if the module fails; check the browser console |
| Auto-detect can't find the document edges | Low contrast, busy background, or the document fills the frame | Drag the four corners, or use "Full image" / "Standard crop" |
| Document upload looks blurry | A large document was reduced to fit ~200 KB | Re-shoot closer and flatter, cropped tightly |
| Photo/signature/document shows "चित्र लोड नहीं हो सका" in the dashboard | `getImage` failed — session expired, or the Drive file was deleted/trashed/moved out of the live folder | Log in again; then check the file in Drive (restore it from the Trash if it was trashed by mistake) |
| A student's photo is missing after I deleted or edited another record | Should not happen: files used by another application are never trashed | Check the Drive Trash for the file and restore it; tell me the case |
| I deleted a record by mistake | It is saved in the hidden `deleted` tab; its files are in the Drive Trash for ~30 days | Click **🗑 हटाए गए / Deleted** → **↩ वापस लाएँ** (see [Restoring a deleted application](#restoring-a-deleted-application)) |
| Delete says "हटाने से पहले सुरक्षित प्रति नहीं बन सकी" | The restore copy couldn't be saved, so the delete was refused (nothing was removed) | Try again; if it keeps failing check the Sheet and the Apps Script **Executions** log |
| Restore says the same Aadhaar already exists | The applicant applied again | See the table in [Restoring a deleted application](#restoring-a-deleted-application) |
| The `deleted` tab isn't visible | It is hidden on purpose | Sheets ☰ **All sheets** → `deleted` → right-click the tab → **Show sheet** |
| Editing an application re-uploads files as new copies every time | The client didn't keep proper file IDs from the edit-load response — usually a stale deployment | Redeploy a new version, then retest |
| Pasting an old Drive link in a browser shows "You need access" | Expected once files are private (or re-locked in step 11) | View through the dashboard's "View" button or the applicant's own edit/download flow |
| No owner notification email | `OWNER_NOTIFY_ENABLED` off, wrong `OWNER_NOTIFY_EMAIL`, or the Gmail daily quota is used up | Check the Script Property, the **Executions** log and the owner's Gmail quota |
| Applicant never gets a confirmation email | They left the optional email blank | By design; the owner email always fires |
| No email after an *admin* edit | Admin edits send no email | Check the `auditLog` tab for the `admin_update` entry |
| CSV export button or Session button missing | Logged in as an account other than `admin` | Log in as `admin` |
| Export says there is nothing to export | No record matches the current search, class and filters | Loosen the filters (the export follows exactly what the list shows) |
| Edit modal has no upload boxes | Only `admin` can replace files | Log in as `admin` |
| TC or Matric box missing in the edit modal | Shown only when the class field is exactly `Class IX` (TC) / `Class XI` (Matric) | Check the class value in the modal |
| Filters or status buttons missing in the dashboard | Old `admin.html` cached, or a class other than IX/X/XI/XII selected | Hard-refresh; check the header version is `v11-2026-12-27` or later |
| No `registration` / `examForm` tab in the Sheet | New `Code.gs` not deployed yet, or nobody has logged in to the dashboard since | Deploy a **New version**, then log in once; or run `rebuildStatusSheets_()` |
| `registration` / `examForm` tab shows an old name or misses a recent applicant | The tabs are generated; a public edit or brand-new application shows fully at the next rebuild | Log in again, or run `rebuildStatusSheets_()`. Don't type into these tabs — it's overwritten |
| Status upload says 0 students matched (file with IDs) | The file has a different identifier, Excel mangled long numbers (`1.11E+11`), or the students are in another class | Matching uses Application ID, PEN, Aadhaar or APAAR; open the CSV as text, re-export those columns as text, or mark by hand. Check the right class is selected |
| A student list (name / father / mother / DOB) matches few students | The student isn't in the system for that class, the name or date of birth differs, or neither parent's name agrees; a student who exists twice with identical details is reported as unclear and skipped | The preview lists up to 30 not-found and some unclear rows — fix those students' details or mark them by hand |
| "फाइल में कोई ID/संख्या नहीं मिली" for a PDF | A scanned / photographed PDF has no text | Use a PDF with selectable text, or a CSV |
| PDF upload says it could not be read | pdf.js couldn't load from cdnjs (offline / blocked) | Check the internet connection, or use a CSV |
| Download PDF button shows an error / does nothing | html2canvas / jsPDF couldn't load from cdnjs, or the pop-up was blocked | Check the connection, allow pop-ups for the site, or use **Print** |
| Print preview shows two pages or an "about:blank" header | The window was built by an older `index.html` | Replace the hosted `index.html`, hard-refresh, and download the application again |
| "कोई आवेदन नहीं मिला" for an older application | Stored class/DOB formatted unusually, the record isn't in this Sheet, or it belongs to an archived session | Deploy the latest `Code.gs`; check the archive Sheets; run `diagnoseApplication_()` ([above](#finding-an-application-that-search-cant-find)) |
| "Clean up unused files" finds nothing, but Drive looks full | Clean-up only counts upload files in the live folder; archived folders, `backups`, and files elsewhere are not touched | Review those folders by hand in Drive |
| Clean-up shows "समय सीमा" (time limit) | A very large folder; the scan stops after ~4 minutes | Run it again until it reports nothing left |
| Session window: reset button stays grey | The tick or the exact sentence is missing | Tick the box and type exactly `RESET <archive name>` (the sentence changes when you edit the name field) |
| After a reset the Drive folder setting looks different | Expected: `DRIVE_FOLDER_ID` now points to the new, empty folder | Nothing to do; old files are in the archived folder |
| Applicants briefly get an error while a reset runs | The reset holds the lock | Ask them to retry in a minute; run resets at quiet times |
| `"Row changed, please refresh and try again"` on delete | The Sheet changed between page load and the click | Click 🔄 Refresh, retry |
| Save in the edit modal says "आवेदन नहीं मिला" | The record was deleted or its Application ID changed in the Sheet | Refresh the list |
