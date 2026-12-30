/**
 * UHS Chochahi Chhapra — Online Admission Backend
 * Secured Configuration, Brute-Force Delay & Enhanced Logic
 */

// ====================== CONFIGURATION ======================
var SHEET_NAME = 'data';
var ADMINS_SHEET_NAME = 'admins';       // optional: username / passwordHash / displayName
var AUDIT_SHEET_NAME = 'auditLog';      // append-only admin action log

var ADMIN_PASSWORD_PROPERTY = 'ADMIN_PASSWORD';     // legacy single-password fallback
var SHEET_ID_PROPERTY = 'SHEET_ID';
var DRIVE_FOLDER_ID_PROPERTY = 'DRIVE_FOLDER_ID';
var TOKEN_SECRET_PROPERTY = 'ADMIN_TOKEN_SECRET';   // auto-generated on first use
var TIMEZONE = 'Asia/Kolkata';

// ---- Admin session / brute-force protection ----
var TOKEN_TTL_MINUTES = 60;         // how long an admin login session stays valid
var MAX_LOGIN_ATTEMPTS = 5;         // failed attempts allowed before lockout
var LOGIN_LOCKOUT_MINUTES = 15;     // lockout duration after MAX_LOGIN_ATTEMPTS is hit
var LOGIN_BASE_DELAY_MS = 1200;     // grows with each failed attempt (throttling)

// ---- Public search endpoint protection ----
var SEARCH_MAX_ATTEMPTS_PER_KEY = 8;   // attempts against one specific record
var SEARCH_WINDOW_MINUTES = 10;
var REVEAL_TOKEN_TTL_MINUTES = 3;      // how long a "masked preview -> full record" token lasts

// ---- Notifications (native Apps Script mail; no external service needed) ----
var EMAIL_NOTIFICATIONS_ENABLED = true;

// ---- Owner/staff notification on every submission ----
// Sent to whoever owns this deployment (the account used in "Execute as: Me"),
// or to a specific address if you set OWNER_NOTIFY_EMAIL as a Script Property.
var OWNER_NOTIFY_ENABLED = true;
var OWNER_NOTIFY_EMAIL_PROPERTY = 'OWNER_NOTIFY_EMAIL'; // optional override

// ---- Optional SMS notifications ----
// Disabled by default: sending SMS requires a paid third-party gateway account
// (e.g. MSG91, Fast2SMS, Twilio) that this project does not include credentials for.
// To enable: set SMS_ENABLED = true and fill in sendSmsNotification_() with your
// provider's UrlFetchApp call (see setup_guide.md).
var SMS_ENABLED = false;

var HEADERS = [
  'applicationId', 'submittedAt', 'updatedAt', 'admClass', 'rollNo', 'stream',
  'langGroup', 'subComp1', 'subComp2', 'subElec1', 'subElec2', 'subElec3', 'subAddl',
  'pen', 'apaar', 'aadhar', 'eshiksha', 'otr',
  'studentName', 'dob', 'gender', 'category', 'religion',
  'motherName', 'fatherName', 'aadharOwner', 'guardianAadhar', 'mobile', 'email',
  'address', 'pincode',
  'distance', 'cwsn', 'income', 'bloodGroup', 'height', 'weight',
  'prevUdise',
  'bankAccount', 'ifsc', 'bankName', 'accHolder', 'accRelation',
  'photoFileId', 'signatureFileId',  // Drive file IDs — files are private; bytes are only ever
    // returned embedded in an authorized response (submit/edit/reveal) or via the admin
    // getImage action, never as a standalone public URL. See ARCHITECTURE.md.
  'aadharFrontFileId', 'aadharBackFileId', 'tcFileId', 'matricFileId',  // supporting documents (private Drive files, same model as the photo/signature)
  'regStatus', 'examFormStatus'  // staff-maintained: "Done" or blank. regStatus = Class IX/XI registration; examFormStatus = Class X/XII exam form. Never taken from a public submission.
  // deviceInfo / geoLocationName / geoLocationLink (browser-reported device info and
  // consent-based location logging) have been removed by request. Existing rows that
  // already have data under those old column headers are untouched — getSheet_() only
  // ever appends missing columns, never deletes existing ones — this just stops writing
  // anything new into them going forward. See ARCHITECTURE.md.
];
// =============================================================

function getSheetId_() {
  var id = PropertiesService.getScriptProperties().getProperty(SHEET_ID_PROPERTY);
  if (!id) {
    throw new Error('Server Configuration Error: SHEET_ID is not set in Script Properties.');
  }
  return id;
}

function getDriveFolderId_() {
  var id = PropertiesService.getScriptProperties().getProperty(DRIVE_FOLDER_ID_PROPERTY);
  if (!id) {
    throw new Error('Server Configuration Error: DRIVE_FOLDER_ID is not set in Script Properties.');
  }
  return id;
}

function formatDateDMY_(value) {
  if (value === '' || value === null || value === undefined) return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Utilities.formatDate(value, TIMEZONE, 'dd/MM/yyyy');
  }
  var str = String(value).trim();
  var iso = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[3] + '/' + iso[2] + '/' + iso[1];
  var dmy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) {
    var dd = ('0' + dmy[1]).slice(-2);
    var mm = ('0' + dmy[2]).slice(-2);
    return dd + '/' + mm + '/' + dmy[3];
  }
  return str;
}

function getSheet_() {
  var ss = SpreadsheetApp.openById(getSheetId_());
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
  } else {
    // IMPORTANT: never overwrite the whole header row in place when new
    // fields are added to HEADERS — the rest of the codebase always looks
    // up columns by name (headers.indexOf(key)), never by fixed position,
    // so any column missing from an existing sheet can simply be APPENDED
    // at the end without disturbing already-stored data in other columns.
    var lastCol = sheet.getLastColumn();
    var currentHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    var missing = HEADERS.filter(function (h) { return currentHeaders.indexOf(h) === -1; });
    if (missing.length > 0) {
      sheet.getRange(1, lastCol + 1, 1, missing.length).setValues([missing]);
    }
  }
  return sheet;
}

function getFolder_() {
  return DriveApp.getFolderById(getDriveFolderId_());
}

function genAppId_() {
  var stamp = Utilities.formatDate(new Date(), TIMEZONE, 'yyMMdd');
  var rand = Math.floor(1000 + Math.random() * 9000);
  return 'UHSK' + stamp + rand;
}

/**
 * Saves an image data URL to Drive as a PRIVATE file (no public sharing).
 * Returns { fileId: string, error: string|null }. On an unsupported/invalid
 * image, fileId is '' and error explains why, instead of silently discarding it.
 *
 * `input` may also already be a bare Drive file ID (not a data: URI) — this
 * happens on the edit path when the applicant didn't touch the photo/signature
 * input, so the previously-saved file is simply reused rather than re-uploaded.
 */
function saveImage_(input, filenamePrefix) {
  if (!input) return { fileId: '', error: null }; // nothing supplied — caller decides if that's required
  var str = String(input);

  // Already a Drive file ID from a previous save (unchanged on edit) — reuse, no re-upload.
  if (str.indexOf('data:') !== 0 && /^[a-zA-Z0-9_-]{10,80}$/.test(str)) {
    return { fileId: str, error: null };
  }

  var match = str.match(/^data:(image\/([a-zA-Z0-9.+-]+));base64,(.+)$/i);
  if (!match) {
    return { fileId: '', error: 'चित्र फाइल पढ़ी नहीं जा सकी। कृपया JPEG, PNG या WebP फोटो अपलोड करें।' };
  }

  var mime = match[1].toLowerCase();
  var allowed = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  if (!allowed.hasOwnProperty(mime)) {
    return { fileId: '', error: 'असमर्थित चित्र प्रारूप (' + mime + ')। केवल JPEG, PNG या WebP स्वीकार्य है।' };
  }
  var ext = allowed[mime];
  var base64 = match[3];

  var bytes;
  try {
    bytes = Utilities.base64Decode(base64);
  } catch (err) {
    return { fileId: '', error: 'चित्र फाइल दूषित है। कृपया दोबारा अपलोड करें।' };
  }

  var blob = Utilities.newBlob(bytes, mime, filenamePrefix + '.' + ext);
  var file = getFolder_().createFile(blob);
  // Deliberately NOT shared publicly (no setSharing call). The file stays
  // private to the owning account; its bytes are only ever handed out
  // embedded as a base64 data URI in a response the caller already earned
  // the right to (submit/edit/reveal), or via the admin getImage action for
  // staff viewing a record on demand. See ARCHITECTURE.md for the rationale.
  return { fileId: file.getId(), error: null };
}

/**
 * Reads a private Drive file and returns it as a base64 data URI, ready to
 * drop straight into an <img src="..."> — the only way this project ever
 * exposes an image's bytes now that files are no longer publicly shared.
 * Returns '' (rather than throwing) if fileId is blank or the file can't be
 * read, so callers can treat a missing photo/signature as "just not shown."
 */
function imageDataUri_(fileId) {
  if (!fileId) return '';
  try {
    var blob = DriveApp.getFileById(fileId).getBlob();
    return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
  } catch (err) {
    return '';
  }
}

/**
 * Returns a usable Drive file ID for an image field, preferring the new
 * `newKey` (photoFileId/signatureFileId) but falling back to extracting the
 * file ID out of an old public thumbnail URL stored under `legacyKey`
 * (photoUrl/signatureUrl) for applications submitted before private storage
 * was introduced. This lets old applications keep working (viewable by
 * staff, editable by the applicant) without any manual migration step —
 * and if an old application IS edited, saveImage_'s reuse check means it
 * gets a proper photoFileId/signatureFileId written back automatically.
 */
function resolveFileId_(record, newKey, legacyKey) {
  if (record[newKey]) return String(record[newKey]);
  var legacyUrl = record[legacyKey];
  if (legacyUrl) {
    var m = String(legacyUrl).match(/[?&]id=([a-zA-Z0-9_-]+)/);
    if (m) return m[1];
  }
  return '';
}

/**
 * Supporting documents uploaded with an application. `key` is the field name
 * the form sends, `header` the sheet column that holds the private Drive file
 * ID, `suffix` is added to the Drive file name.
 */
var DOC_FIELDS = [
  { key: 'aadharFront', header: 'aadharFrontFileId', suffix: '_aadharFront' },
  { key: 'aadharBack',  header: 'aadharBackFileId',  suffix: '_aadharBack' },
  { key: 'tc',          header: 'tcFileId',          suffix: '_tc' },
  { key: 'matric',      header: 'matricFileId',      suffix: '_matric' }
];

/**
 * Like saveImage_, but a bare Drive file ID is only accepted when it is the
 * very file already stored on this application's own row (the "edit without
 * touching this document" case). Any other bare ID is ignored, so an
 * applicant can't point their record at somebody else's file.
 */
function saveDocImage_(input, filenamePrefix, existingId) {
  var str = String(input || '');
  if (str && str.indexOf('data:') !== 0) {
    return { fileId: (existingId && str === String(existingId)) ? str : '', error: null };
  }
  return saveImage_(input, filenamePrefix);
}

// =================================================================
//                    ADMIN AUTH / SESSIONS / AUDIT
// =================================================================

/**
 * Returns (creating if necessary) the HMAC secret used to sign admin session
 * tokens. Auto-generated on first use and stored in Script Properties, so
 * nobody has to invent or paste in a secret manually.
 */
function getTokenSecret_() {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty(TOKEN_SECRET_PROPERTY);
  if (!secret) {
    secret = Utilities.getUuid() + '-' + Utilities.getUuid();
    props.setProperty(TOKEN_SECRET_PROPERTY, secret);
  }
  return secret;
}

function hmac_(text) {
  var raw = Utilities.computeHmacSha256Signature(text, getTokenSecret_());
  return Utilities.base64EncodeWebSafe(raw);
}

function hashPassword_(password) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(password || ''));
  return Utilities.base64Encode(raw);
}

/** Signs `username|expiryEpochMs` into a token the client stores and resends. */
function issueToken_(username) {
  var expiry = Date.now() + TOKEN_TTL_MINUTES * 60 * 1000;
  var payload = username + '|' + expiry;
  var sig = hmac_(payload);
  return Utilities.base64EncodeWebSafe(Utilities.newBlob(payload).getBytes()) + '.' + sig;
}

/** Verifies a token's signature and expiry. Returns {valid, username, error}. */
function verifyToken_(token) {
  if (!token || typeof token !== 'string' || token.indexOf('.') === -1) {
    return { valid: false, error: 'Missing or malformed session token.' };
  }
  var parts = token.split('.');
  var payload;
  try {
    payload = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString();
  } catch (e) {
    return { valid: false, error: 'Malformed session token.' };
  }
  var expectedSig = hmac_(payload);
  if (expectedSig !== parts[1]) {
    return { valid: false, error: 'Invalid session token.' };
  }
  var segs = payload.split('|');
  var username = segs[0];
  var expiry = Number(segs[1]);
  if (!expiry || Date.now() > expiry) {
    return { valid: false, error: 'Session expired, please log in again.' };
  }
  return { valid: true, username: username };
}

/** Ensures the `admins` tab exists (username / passwordHash / displayName). Does not seed any rows. */
function getAdminsSheet_() {
  var ss = SpreadsheetApp.openById(getSheetId_());
  var sheet = ss.getSheetByName(ADMINS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(ADMINS_SHEET_NAME);
    sheet.appendRow(['username', 'passwordHash', 'displayName']);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function findAdminByUsername_(username) {
  var data = getAdminsSheet_().getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim().toLowerCase() === String(username).trim().toLowerCase()) {
      return { row: i + 1, username: data[i][0], passwordHash: data[i][1], displayName: data[i][2] || data[i][0] };
    }
  }
  return null;
}

/**
 * Checks CacheService-backed failed-attempt counters for a lockout key
 * (e.g. a username, or "global" for endpoints with no identity concept).
 * Returns { blocked: boolean, waitSeconds: number }.
 */
function isLockedOut_(key) {
  var cache = CacheService.getScriptCache();
  var raw = cache.get('lockout_' + key);
  if (!raw) return { blocked: false, waitSeconds: 0 };
  var info = JSON.parse(raw);
  var remainingMs = info.until - Date.now();
  if (remainingMs > 0) {
    return { blocked: true, waitSeconds: Math.ceil(remainingMs / 1000) };
  }
  return { blocked: false, waitSeconds: 0 };
}

function recordFailedAttempt_(key) {
  var cache = CacheService.getScriptCache();
  var countKey = 'fails_' + key;
  var raw = cache.get(countKey);
  var count = (raw ? parseInt(raw, 10) : 0) + 1;
  cache.put(countKey, String(count), LOGIN_LOCKOUT_MINUTES * 60);

  // Throttle every attempt a little more the more it fails (basic exponential backoff).
  var delay = Math.min(LOGIN_BASE_DELAY_MS * count, 8000);
  Utilities.sleep(delay);

  if (count >= MAX_LOGIN_ATTEMPTS) {
    var until = Date.now() + LOGIN_LOCKOUT_MINUTES * 60 * 1000;
    cache.put('lockout_' + key, JSON.stringify({ until: until }), LOGIN_LOCKOUT_MINUTES * 60);
  }
  return count;
}

function clearFailedAttempts_(key) {
  var cache = CacheService.getScriptCache();
  cache.remove('fails_' + key);
  cache.remove('lockout_' + key);
}

/** Ensures the append-only audit log tab exists. */
function getAuditSheet_() {
  var ss = SpreadsheetApp.openById(getSheetId_());
  var sheet = ss.getSheetByName(AUDIT_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(AUDIT_SHEET_NAME);
    sheet.appendRow(['timestamp', 'username', 'action', 'detail']);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function logAudit_(username, action, detail) {
  try {
    var ts = Utilities.formatDate(new Date(), TIMEZONE, 'dd-MM-yyyy HH:mm:ss');
    getAuditSheet_().appendRow([ts, username || '(unknown)', action, detail || '']);
  } catch (e) {
    Logger.log('Audit log failed: ' + e.message);
  }
}

/**
 * Validates admin credentials against the `admins` sheet tab first; if that
 * tab has no rows at all, falls back to the legacy single ADMIN_PASSWORD
 * script property (username defaults to "admin") so existing deployments
 * keep working without any migration step.
 * Returns { ok: boolean, displayName: string|null }.
 */
function verifyAdminCredentials_(username, password) {
  var admins = getAdminsSheet_().getDataRange().getValues();
  var hasAccounts = admins.length > 1;

  if (hasAccounts) {
    var admin = findAdminByUsername_(username);
    if (!admin) return { ok: false };
    var ok = admin.passwordHash === hashPassword_(password);
    return { ok: ok, displayName: admin.displayName };
  }

  // Legacy fallback: single shared password, username is informational only.
  var real = PropertiesService.getScriptProperties().getProperty(ADMIN_PASSWORD_PROPERTY);
  if (!real) return { ok: false };
  var isValid = String(password || '') === real;
  return { ok: isValid, displayName: username || 'admin' };
}

/**
 * POST { action: "adminLogin", username, password } -> { success, token, displayName, expiresAt }
 * Replaces sending the raw password on every subsequent admin call.
 */
function handleAdminLogin_(body) {
  var username = String(body.username || 'admin').trim();
  var lockKey = username.toLowerCase();

  var lock = isLockedOut_(lockKey);
  if (lock.blocked) {
    return jsonOut_({
      success: false,
      error: 'बहुत अधिक गलत प्रयासों के कारण अस्थायी रूप से लॉक। कृपया ' + Math.ceil(lock.waitSeconds / 60) + ' मिनट बाद पुनः प्रयास करें।'
    });
  }

  var result = verifyAdminCredentials_(username, body.password);
  if (!result.ok) {
    recordFailedAttempt_(lockKey);
    logAudit_(username, 'login_failed', '');
    return jsonOut_({ success: false, error: 'उपयोगकर्ता नाम या पासवर्ड गलत है / Incorrect username or password.' });
  }

  clearFailedAttempts_(lockKey);
  var token = issueToken_(username);
  logAudit_(username, 'login_success', '');
  try { refreshStatusSheetsAtLogin_(); } catch (statusTabErr) { Logger.log('Status sheet setup failed: ' + statusTabErr.message); }

  return jsonOut_({
    success: true,
    token: token,
    username: username,
    displayName: result.displayName || username,
    expiresAt: Date.now() + TOKEN_TTL_MINUTES * 60 * 1000
  });
}

/** Verifies a session token for any admin-only action; returns username or throws via caller check. */
function requireAdminToken_(body) {
  return verifyToken_(body.token);
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------------------- POST: router ----------------------
function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);

    if (body.action === 'submit') return handleSubmit_(body);
    if (body.action === 'loadForEdit') return handleLoadForEdit_(body);
    if (body.action === 'adminLogin') return handleAdminLogin_(body);
    if (body.action === 'adminList') return handleAdminList_(body);
    if (body.action === 'adminExport') return handleAdminExport_(body);
    if (body.action === 'adminDelete') return handleAdminDelete_(body);
    if (body.action === 'adminStatusMatch') return handleAdminStatusMatch_(body);
    if (body.action === 'adminSetStatus') return handleAdminSetStatus_(body);
    if (body.action === 'adminSessionInfo') return handleAdminSessionInfo_(body);
    if (body.action === 'adminSessionSnapshot') return handleAdminSessionSnapshot_(body);
    if (body.action === 'adminSessionArchive') return handleAdminSessionArchive_(body);
    if (body.action === 'adminCleanupFiles') return handleAdminCleanupFiles_(body);
    if (body.action === 'adminDeletedList') return handleAdminDeletedList_(body);
    if (body.action === 'adminDeletedRestore') return handleAdminDeletedRestore_(body);
    if (body.action === 'adminDeletedPurge') return handleAdminDeletedPurge_(body);
    if (body.action === 'adminUpdate') return handleAdminUpdate_(body);
    if (body.action === 'getImage') return handleGetImage_(body);
    if (body.action === 'searchReveal') return handleSearchReveal_(body);

    return jsonOut_({ success: false, error: 'Unknown action' });
  } catch (err) {
    return jsonOut_({ success: false, error: err.message });
  }
}

// ---- Handles both new submissions and updates ----
function handleSubmit_(body) {
  var cleanAadhar = String(body.aadhar || '').replace(/\D/g, '');
  var cleanOtr = String(body.otr || '').replace(/\D/g, '');
  if (cleanOtr && cleanOtr.length !== 14) {
    return jsonOut_({ success: false, error: 'OTR संख्या 14 अंकों की होनी चाहिए।', field: 'otr' });
  }
  var isEdit = Boolean(body.isEdit && body.applicationId);
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    var sheet = getSheet_();
    var data = sheet.getDataRange().getValues();
    var headers = data[0];
    var aadharCol = headers.indexOf('aadhar');
    var appIdCol = headers.indexOf('applicationId');
    var existingRowIndex = -1;

    // Verify Unique identity number (where entered)
    if (cleanAadhar) {
      for (var i = 1; i < data.length; i++) {
        var rowAadhar = String(data[i][aadharCol] || '').replace(/\D/g, '');
        if (rowAadhar === cleanAadhar) {
          if (isEdit && String(data[i][appIdCol]) === String(body.applicationId)) {
            existingRowIndex = i + 1;
          } else {
            return jsonOut_({ 
              success: false, 
              error: 'इस पहचान संख्या से पहले ही आवेदन भरा जा चुका है (Application ID: ' + data[i][appIdCol] + ')। यदि आप संशोधन करना चाहते हैं तो "आवेदन संशोधित करें" विकल्प का उपयोग करें।'
            });
          }
        }
      }
    }

    if (isEdit && existingRowIndex === -1) {
      for (var j = 1; j < data.length; j++) {
        if (String(data[j][appIdCol]) === String(body.applicationId)) {
          existingRowIndex = j + 1;
          break;
        }
      }
      if (existingRowIndex === -1) {
        return jsonOut_({ success: false, error: 'संशोधन के लिए मूल आवेदन नहीं मिला।' });
      }
    }

    var appId = isEdit ? body.applicationId : genAppId_();

    var photoResult = saveImage_(body.photo, appId + '_photo');
    if (photoResult.error) {
      return jsonOut_({ success: false, error: photoResult.error, field: 'photo' });
    }
    if (!isEdit && !photoResult.fileId) {
      return jsonOut_({ success: false, error: 'छात्र का फोटो अपलोड करें।', field: 'photo' });
    }

    var sigResult = saveImage_(body.signature, appId + '_signature');
    if (sigResult.error) {
      return jsonOut_({ success: false, error: sigResult.error, field: 'signature' });
    }
    if (!isEdit && !sigResult.fileId) {
      return jsonOut_({ success: false, error: 'छात्र का हस्ताक्षर अपलोड करें।', field: 'signature' });
    }

    var photoFileId = photoResult.fileId;
    var signatureFileId = sigResult.fileId;

    // Supporting documents (Aadhaar front/back, TC, Matric certificate)
    var docIds = {};
    for (var d = 0; d < DOC_FIELDS.length; d++) {
      var df = DOC_FIELDS[d];
      var existingDocId = (isEdit && existingRowIndex > 0 && headers.indexOf(df.header) !== -1)
        ? data[existingRowIndex - 1][headers.indexOf(df.header)] : '';
      var docResult = saveDocImage_(body[df.key], appId + df.suffix, existingDocId);
      if (docResult.error) {
        return jsonOut_({ success: false, error: docResult.error, field: df.key });
      }
      // nothing (new) supplied on an edit -> keep what is already stored
      docIds[df.header] = docResult.fileId || (isEdit ? String(existingDocId || '') : '');
    }
    var dobFormatted = formatDateDMY_(body.dob);
    var nowTimestamp = Utilities.formatDate(new Date(), TIMEZONE, 'dd-MM-yyyy HH:mm');

    var rowValues = headers.map(function(key) {
      if (key === 'applicationId') return appId;
      if (key === 'submittedAt') return isEdit ? data[existingRowIndex - 1][headers.indexOf('submittedAt')] : nowTimestamp;
      if (key === 'updatedAt') return isEdit ? nowTimestamp : '';
      if (key === 'dob') return dobFormatted;
      if (key === 'aadhar') return cleanAadhar;
      if (key === 'otr') return cleanOtr;
      if (key === 'photoFileId') return photoFileId;
      if (key === 'signatureFileId') return signatureFileId;
      if (docIds.hasOwnProperty(key)) return docIds[key];
      // Staff-only status columns: an applicant can neither set them (never read from body)
      // nor wipe them by editing their own application (existing value is carried over).
      if (key === 'regStatus' || key === 'examFormStatus') return isEdit ? String(data[existingRowIndex - 1][headers.indexOf(key)] || '') : '';
      return body[key] !== undefined ? String(body[key]).trim() : '';
    });

    if (isEdit) {
      sheet.getRange(existingRowIndex, 1, 1, headers.length).setValues([rowValues]);
      var dobIdx = headers.indexOf('dob') + 1;
      sheet.getRange(existingRowIndex, dobIdx).setNumberFormat('@').setValue(dobFormatted);
    } else {
      sheet.appendRow(rowValues);
      var lastRow = sheet.getLastRow();
      var dobColIdx = headers.indexOf('dob') + 1;
      sheet.getRange(lastRow, dobColIdx).setNumberFormat('@').setValue(dobFormatted);
    }

    // Total application count = number of data rows right now. Since an edit
    // updates a row in place rather than adding one, this number is
    // effectively "this was the Nth application received" for new
    // submissions, and stays meaningful (current total) for edits too.
    // Computed once here so the applicant's own confirmation email (below)
    // and the owner notification both show the identical serial number.
    var serialNo = sheet.getLastRow() - 1;

    if (!isEdit) appendToStatusSheetsSafe_(rowValues, headers);   // best-effort: registration / examForm tab
    if (isEdit) trashSupersededFilesSafe_(data, headers, existingRowIndex - 1, rowValues, '(public)');   // best-effort: files this edit replaced

    // Best-effort notifications — never let a mail/SMS failure fail the submission itself.
    try {
      if (EMAIL_NOTIFICATIONS_ENABLED && body.email) {
        sendApplicationEmail_(String(body.email).trim(), serialNo, appId, body.studentName, body.admClass, body.rollNo, isEdit);
      }
    } catch (mailErr) {
      Logger.log('Email notification failed: ' + mailErr.message);
    }
    try {
      if (SMS_ENABLED && body.mobile) {
        sendSmsNotification_(cleanMobile_(body.mobile), appId, isEdit);
      }
    } catch (smsErr) {
      Logger.log('SMS notification failed: ' + smsErr.message);
    }
    try {
      if (OWNER_NOTIFY_ENABLED) {
        sendOwnerNotificationEmail_(serialNo, appId, body.studentName, body.admClass, body.rollNo, isEdit);
      }
    } catch (ownerMailErr) {
      Logger.log('Owner notification failed: ' + ownerMailErr.message);
    }

    // Echo back something the browser can display immediately. If the
    // applicant just uploaded a fresh file, `body.photo`/`body.signature`
    // IS already a base64 data URI — reuse it directly rather than paying
    // for an extra Drive read. Only the "unchanged on edit" case (where
    // body.photo is a bare fileId, not new bytes) needs to actually read
    // the file back from Drive.
    var photoDataUri = (String(body.photo || '').indexOf('data:') === 0) ? body.photo : imageDataUri_(photoFileId);
    var signatureDataUri = (String(body.signature || '').indexOf('data:') === 0) ? body.signature : imageDataUri_(signatureFileId);

    return jsonOut_({
      success: true,
      isEdit: isEdit,
      applicationId: appId,
      photoFileId: photoFileId,
      signatureFileId: signatureFileId,
      photoDataUri: photoDataUri,
      signatureDataUri: signatureDataUri
    });

  } finally {
    lock.releaseLock();
  }
}

function cleanMobile_(value) {
  return String(value || '').replace(/\D/g, '');
}

/**
 * Sends a confirmation email to the APPLICANT using Apps Script's built-in
 * MailApp — no external service or API key required. Only fires if the
 * applicant chose to fill in the optional email field; silently does nothing
 * if it's blank or looks invalid. Fires on both a fresh submission and an
 * edit of a previous one (isEdit distinguishes the two).
 *
 * Mirrors the owner notification's content exactly — serial no., Application
 * ID, student name, class, roll no. — rather than a bare Application ID.
 */
function sendApplicationEmail_(toEmail, serialNo, appId, studentName, admClass, rollNo, isEdit) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) return;
  var subject = (isEdit
    ? 'आवेदन संशोधित / Application Updated'
    : 'आवेदन प्राप्त / Application Received') + ' — ' + appId;
  var body =
    (isEdit ? 'आपका आवेदन सफलतापूर्वक संशोधित कर दिया गया है।\nYour application has been updated successfully.\n\n'
            : 'आपका आवेदन सफलतापूर्वक प्राप्त हो गया है।\nYour application has been received successfully.\n\n') +
    'क्रम संख्या / Serial No.: ' + serialNo + '\n' +
    'Application ID: ' + appId + '\n' +
    'विद्यार्थी का नाम / Student Name: ' + (studentName || '—') + '\n' +
    'कक्षा / Class: ' + (admClass || '—') + '\n' +
    'रोल नंबर / Roll No.: ' + (rollNo || '—') + '\n\n' +
    'कृपया इस Application ID को सुरक्षित रखें।\nPlease keep this Application ID safe.';
  MailApp.sendEmail(toEmail, subject, body);
}

/**
 * Returns the email address that should receive owner/staff notifications:
 * an explicit OWNER_NOTIFY_EMAIL Script Property if set, otherwise the
 * Google account that owns this deployment (the "Execute as: Me" account).
 */
function getOwnerEmail_() {
  var override = PropertiesService.getScriptProperties().getProperty(OWNER_NOTIFY_EMAIL_PROPERTY);
  if (override) return override.trim();
  var effective = Session.getEffectiveUser().getEmail();
  return effective || '';
}

/**
 * Notifies the deployment owner (or OWNER_NOTIFY_EMAIL, if set) every time a
 * form is submitted OR edited — regardless of whether the applicant filled
 * in their own optional email field; this owner copy is unconditional.
 * Includes a running serial number (how many applications are on file so
 * far), the Application ID, student name, class, and roll no.
 *
 * Browser-reported device info and consent-based location logging (both
 * previously included here) have been removed by request.
 */
function sendOwnerNotificationEmail_(serialNo, appId, studentName, admClass, rollNo, isEdit) {
  var ownerEmail = getOwnerEmail_();
  if (!ownerEmail) return;

  var subject = (isEdit ? '✏️ आवेदन संशोधित / Application Updated' : '🆕 नया आवेदन / New Application')
    + ' — #' + serialNo + ' — ' + appId;

  var body =
    (isEdit ? 'एक आवेदन संशोधित किया गया है।\nAn application was updated.\n\n'
            : 'एक नया आवेदन प्राप्त हुआ है।\nA new application was received.\n\n') +
    'क्रम संख्या / Serial No.: ' + serialNo + '\n' +
    'Application ID: ' + appId + '\n' +
    'विद्यार्थी का नाम / Student Name: ' + (studentName || '—') + '\n' +
    'कक्षा / Class: ' + (admClass || '—') + '\n' +
    'रोल नंबर / Roll No.: ' + (rollNo || '—') + '\n\n' +
    'पूर्ण विवरण एडमिन डैशबोर्ड में उपलब्ध है।\nFull details are available in the admin dashboard.';

  MailApp.sendEmail(ownerEmail, subject, body);
}

/**
 * Placeholder for SMS notifications. Disabled by default (SMS_ENABLED = false)
 * because it requires a third-party gateway account this project does not
 * include. To enable, sign up with an SMS API provider and fill in the
 * UrlFetchApp call below, then set SMS_ENABLED = true at the top of this file.
 */
function sendSmsNotification_(mobile10Digit, appId, isEdit) {
  if (!mobile10Digit || mobile10Digit.length !== 10) return;
  // Example (MSG91-style) — replace with your provider's real endpoint & auth:
  //
  // var apiKey = PropertiesService.getScriptProperties().getProperty('SMS_API_KEY');
  // var message = (isEdit ? 'Application updated. ' : 'Application received. ') +
  //               'ID: ' + appId + ' - UMV Chochahi Chhapra';
  // UrlFetchApp.fetch('https://api.yourprovider.com/send', {
  //   method: 'post',
  //   payload: { authkey: apiKey, mobiles: '91' + mobile10Digit, message: message, sender: 'UMVCHP' }
  // });
  Logger.log('SMS_ENABLED is true but sendSmsNotification_ has no provider configured yet.');
}

// ---- Validates Identity Number + Mobile to load data for Editing ----
function handleLoadForEdit_(body) {
  var cleanAadhar = String(body.aadhar || '').replace(/\D/g, '');
  var cleanMobile = String(body.mobile || '').replace(/\D/g, '');

  if (!cleanAadhar || cleanAadhar.length !== 12 || !cleanMobile || cleanMobile.length !== 10) {
    return jsonOut_({ success: false, error: 'कृपया मान्य 12 अंकों की पहचान संख्या एवं 10 अंकों का मोबाइल नंबर दर्ज करें।' });
  }

  // Same sliding-window protection as the public search endpoint — this is
  // an unauthenticated identity check (Aadhar + mobile), so it deserves the
  // same brute-force friction.
  var rateKey = 'editlookup_' + cleanAadhar + '|' + cleanMobile;
  if (!checkSearchRateLimit_(rateKey)) {
    return jsonOut_({ success: false, error: 'बहुत अधिक प्रयास। कृपया ' + SEARCH_WINDOW_MINUTES + ' मिनट बाद पुनः प्रयास करें।' });
  }

  var data = getSheet_().getDataRange().getValues();
  var headers = data[0];
  var aadharIdx = headers.indexOf('aadhar');
  var mobileIdx = headers.indexOf('mobile');

  for (var i = data.length - 1; i >= 1; i--) {
    var row = data[i];
    var rowAadhar = String(row[aadharIdx] || '').replace(/\D/g, '');
    var rowMobile = String(row[mobileIdx] || '').replace(/\D/g, '');

    if (rowAadhar === cleanAadhar && rowMobile === cleanMobile) {
      var record = {};
      headers.forEach(function(h, idx) {
        record[h] = (h === 'dob') ? formatDateDMY_(row[idx]) : row[idx];
      });
      // Normalize to a real fileId (falling back to extracting one out of an
      // old public thumbnail URL for pre-private-storage applications), then
      // embed the actual bytes as a data URI for display — this is the one
      // read the applicant's browser needs since it doesn't already hold
      // these bytes in memory the way it does right after submitting.
      record.photoFileId = resolveFileId_(record, 'photoFileId', 'photoUrl');
      record.signatureFileId = resolveFileId_(record, 'signatureFileId', 'signatureUrl');
      record.photoDataUri = imageDataUri_(record.photoFileId);
      record.signatureDataUri = imageDataUri_(record.signatureFileId);
      DOC_FIELDS.forEach(function (df) {
        record[df.key + 'DataUri'] = imageDataUri_(record[df.header]);
      });
      return jsonOut_({ success: true, record: record });
    }
  }

  return jsonOut_({ success: false, error: 'दिए गए विवरण से कोई रिकॉर्ड नहीं मिला।' });
}

/** Builds the full record list, optionally filtered by class + free-text search, newest first. */
function getFilteredRecords_(search, cls, extra) {
  var data = getSheet_().getDataRange().getValues();
  var headers = data[0];
  var q = String(search || '').trim().toLowerCase();
  var classFilter = String(cls || '').trim();
  var searchCols = ['applicationId', 'studentName', 'pen', 'mobile', 'aadhar'];

  var records = [];
  for (var i = 1; i < data.length; i++) {
    var record = {};
    headers.forEach(function (h, idx) {
      record[h] = (h === 'dob') ? formatDateDMY_(data[i][idx]) : data[i][idx];
    });
    record._row = i + 1;
    // Normalize legacy rows (public-URL era) to a real fileId too, so
    // admin.html's "View" button always has a consistent field to pass to
    // the getImage action, regardless of when the application was submitted.
    record.photoFileId = resolveFileId_(record, 'photoFileId', 'photoUrl');
    record.signatureFileId = resolveFileId_(record, 'signatureFileId', 'signatureUrl');

    if (classFilter && record.admClass !== classFilter) continue;
    if (extra) {
      if (extra.gender && String(record.gender || '').trim().toLowerCase() !== extra.gender) continue;
      if (extra.category && String(record.category || '').trim().toLowerCase() !== extra.category) continue;
      if (extra.stream && String(record.stream || '').trim().toLowerCase() !== extra.stream) continue;
      if (extra.regStatus) {
        var regDone = isDoneValue_(record.regStatus);
        if ((extra.regStatus === 'done') !== regDone) continue;
      }
      if (extra.examStatus) {
        var examDone = isDoneValue_(record.examFormStatus);
        if ((extra.examStatus === 'done') !== examDone) continue;
      }
      if (extra.subject) {
        var hasSubject = SUBJECT_COLUMNS.some(function (k) { return subjectNameOnly_(record[k]) === extra.subject; });
        if (!hasSubject) continue;
      }
    }
    if (q) {
      var matches = searchCols.some(function (k) {
        return String(record[k] || '').toLowerCase().indexOf(q) !== -1;
      });
      if (!matches) continue;
    }
    records.push(record);
  }
  records.reverse(); // newest first
  return records;
}

// =================================================================
//     ADMIN: EXTRA FILTERS + REGISTRATION / EXAM-FORM STATUS TRACKING
// =================================================================
// regStatus      — registration done?   Applies to Class IX and Class XI only.
// examFormStatus — exam form filled?    Applies to Class X and Class XII only.
// Each cell holds "Done" or is blank (= not done). Any logged-in admin account may
// change them, manually (adminSetStatus) or from an uploaded CSV/PDF
// (adminStatusMatch to preview, then adminSetStatus to apply).

var STATUS_KINDS = {
  reg:  { header: 'regStatus',      classes: ['9', '11'],  label: 'registration', sheet: 'registration', doneLabel: 'Done',   pendingLabel: 'Not done' },
  exam: { header: 'examFormStatus', classes: ['10', '12'], label: 'exam form',    sheet: 'examForm',     doneLabel: 'Filled', pendingLabel: 'Not filled' }
};
var SUBJECT_COLUMNS = ['subComp1', 'subComp2', 'subElec1', 'subElec2', 'subElec3', 'subAddl'];
var STATUS_ID_COLUMNS = ['applicationId', 'pen', 'aadhar', 'apaar'];  // identifiers an uploaded file is matched on
var STATUS_MAX_TOKENS = 100000;
var STATUS_MAX_IDS = 5000;
var STATUS_MAX_PEOPLE = 20000;

function statusKind_(kind) { return STATUS_KINDS.hasOwnProperty(kind) ? STATUS_KINDS[kind] : null; }
function isDoneValue_(v) { return String(v === undefined || v === null ? '' : v).trim().toLowerCase() === 'done'; }
function classAllowedForKind_(cls, kindDef) { return kindDef.classes.indexOf(normalizeClass_(cls)) !== -1; }
function normalizeIdToken_(v) { return String(v === undefined || v === null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
/** "Physics (117)" -> "physics" */
function subjectNameOnly_(v) {
  var s = String(v === undefined || v === null ? '' : v).trim();
  var i = s.lastIndexOf(' (');
  return (i === -1 ? s : s.slice(0, i)).trim().toLowerCase();
}

/** Name comparison that ignores case, punctuation, extra spaces and word order ("SAH VINOD KUMAR" = "Vinod Kumar Sah."). */
function normalizePersonName_(v) {
  var parts = String(v === undefined || v === null ? '' : v).toUpperCase()
    .replace(/[^A-Z0-9\u0900-\u097F]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  parts.sort();
  return parts.join(' ');
}

/**
 * Matches rows of an uploaded student LIST (name / father / mother / date of birth — no ID numbers)
 * to the students of one class. `people` items are { name, father, mother, dob, mark } where `mark`
 * says whether the file wants that student Done (true) or not done (false). A student matches when:
 *   - the name is the same (see normalizePersonName_), AND
 *   - the date of birth is the same (format-insensitive, see dobCandidates_), AND
 *   - the father's OR the mother's name is the same (when the file gives one).
 * A file row that matches exactly one student is used; zero matches and several matches are
 * reported (never guessed). Results are merged into `matched` (a student already matched by ID
 * keeps that entry; if the two disagree, "Done" wins).
 */
function matchPeopleToRows_(people, data, headers, rowIdxs, matched, statusIdx) {
  var nameIdx = headers.indexOf('studentName'), fatherIdx = headers.indexOf('fatherName'),
      motherIdx = headers.indexOf('motherName'), dobIdx = headers.indexOf('dob'),
      appIdIdx = headers.indexOf('applicationId'), clsIdx = headers.indexOf('admClass');
  var sheetTz = SpreadsheetApp.openById(getSheetId_()).getSpreadsheetTimeZone();
  var byName = Object.create(null);
  rowIdxs.forEach(function (i) {
    var k = normalizePersonName_(data[i][nameIdx]);
    if (k) (byName[k] = byName[k] || []).push(i);
  });
  var byApp = Object.create(null);
  matched.forEach(function (m) { byApp[m.applicationId] = m; });

  var info = { peopleCount: 0, listRowsMatched: 0, ambiguousCount: 0, ambiguousSample: [], notFoundCount: 0, notFoundSample: [] };
  function note(list, countKey, p) {
    info[countKey]++;
    if (list.length < 30) list.push({ name: String(p.name || '').trim(), father: String(p.father || '').trim(), dob: String(p.dob || '').trim() });
  }
  people.forEach(function (p) {
    if (!p) return;
    var pn = normalizePersonName_(p.name);
    if (!pn) return;                                   // blank line in the file
    info.peopleCount++;
    var pf = normalizePersonName_(p.father), pm = normalizePersonName_(p.mother);
    var pd = dobCandidates_(String(p.dob || '').trim(), sheetTz)[0] || '';
    if (!pd && !pf && !pm) { note(info.notFoundSample, 'notFoundCount', p); return; }   // name alone is not enough
    var mark = !(p.mark === false || p.mark === 'false');

    var hits = (byName[pn] || []).filter(function (i) {
      var row = data[i];
      if (pd && dobCandidates_(row[dobIdx], sheetTz).indexOf(pd) === -1) return false;
      if (pf || pm) {
        var fOk = pf && normalizePersonName_(row[fatherIdx]) === pf;
        var mOk = pm && normalizePersonName_(row[motherIdx]) === pm;
        if (!(fOk || mOk)) return false;
      }
      return true;
    });
    if (hits.length === 0) { note(info.notFoundSample, 'notFoundCount', p); return; }
    if (hits.length > 1) { note(info.ambiguousSample, 'ambiguousCount', p); return; }

    var i = hits[0], appId = String(data[i][appIdIdx]);
    info.listRowsMatched++;
    var ex = byApp[appId];
    if (ex) { ex.mark = ex.mark || mark; return; }
    var entry = { applicationId: appId, studentName: String(data[i][nameIdx] || ''), admClass: String(data[i][clsIdx] || ''),
                  alreadyDone: isDoneValue_(data[i][statusIdx]), mark: mark, via: 'list' };
    matched.push(entry);
    byApp[appId] = entry;
  });
  return info;
}

/** Reads the optional extra filters from an adminList/adminExport request (all lower-cased; blank = no filter). */
function extraFiltersFromBody_(body) {
  function lc(v) { return String(v === undefined || v === null ? '' : v).trim().toLowerCase(); }
  function st(v) { v = lc(v); return (v === 'done' || v === 'pending') ? v : ''; }
  return {
    gender: lc(body.gender),
    category: lc(body.category),
    stream: lc(body.stream),
    regStatus: st(body.regStatus),
    examStatus: st(body.examStatus),
    subject: lc(body.subject)
  };
}

// -----------------------------------------------------------------
//  READ-ONLY "REGISTRATION" and "EXAMFORM" TABS (generated from the data tab)
// -----------------------------------------------------------------
// Two extra tabs make the status easy to read, filter and print straight from the Sheet:
//   registration — students of Class IX and XI,  status "Done" / "Not done"
//   examForm     — students of Class X and XII,  status "Filled" / "Not filled"
// They are regenerated from the `data` tab (the single source of truth); anything typed
// into them is overwritten. Status is still changed from the admin dashboard.
// Kept up to date: both tabs are (re)built, class-sorted, at every admin login (so they appear as soon
// as an admin logs in after deployment); rebuilt after a status change (that tab), an admin edit and
// an admin delete; a new public application is simply appended (so it shows at the bottom until the
// next rebuild). Every call is best-effort — a failure here is logged and
// never fails the operation that triggered it. Rebuild by hand: run rebuildStatusSheets_().
var STATUS_SHEET_COLUMNS = ['applicationId', 'admClass', 'stream', 'studentName', 'fatherName', 'motherName', 'dob',
                            'gender', 'category', 'mobile', 'pen'];   // + a final "status" column
var STATUS_SHEET_TEXT_COLS = ['applicationId', 'dob', 'mobile', 'pen'];   // kept as text (no 1.0E+10, no lost leading zeros)
var STATUS_SHEET_NOTE = 'Generated automatically from the "data" tab — anything typed here is overwritten. ' +
                        'Change the status from the admin dashboard.';

function statusSheetRow_(data, i, headers, kindDef) {
  var row = STATUS_SHEET_COLUMNS.map(function (h) {
    var idx = headers.indexOf(h);
    var v = idx === -1 ? '' : data[i][idx];
    if (h === 'dob') return formatDateDMY_(v);
    return (v === undefined || v === null) ? '' : String(v);
  });
  var st = headers.indexOf(kindDef.header);
  row.push(isDoneValue_(st === -1 ? '' : data[i][st]) ? kindDef.doneLabel : kindDef.pendingLabel);
  return row;
}

/** Rewrites one status tab completely from the data tab (creating it if needed). */
function syncStatusSheet_(kind, dataOpt) {
  var kindDef = STATUS_KINDS[kind];
  var data = dataOpt || getSheet_().getDataRange().getValues();
  var headers = data[0];
  var clsIdx = headers.indexOf('admClass'), nameIdx = headers.indexOf('studentName');
  var rows = [];
  for (var i = 1; i < data.length; i++) {
    if (!classAllowedForKind_(data[i][clsIdx], kindDef)) continue;
    rows.push({ n: parseInt(normalizeClass_(data[i][clsIdx]), 10) || 0, name: String(data[i][nameIdx] || '').toLowerCase(), r: statusSheetRow_(data, i, headers, kindDef) });
  }
  rows.sort(function (a, b) { return a.n - b.n || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });

  var ss = SpreadsheetApp.openById(getSheetId_());
  var sh = ss.getSheetByName(kindDef.sheet) || ss.insertSheet(kindDef.sheet);
  sh.clear();
  var header = STATUS_SHEET_COLUMNS.concat(['status']);
  if (rows.length) {
    STATUS_SHEET_TEXT_COLS.forEach(function (h) {
      sh.getRange(2, header.indexOf(h) + 1, rows.length, 1).setNumberFormat('@');
    });
  }
  var out = [header].concat(rows.map(function (x) { return x.r; }));
  sh.getRange(1, 1, out.length, header.length).setValues(out);
  sh.setFrozenRows(1);
  try { sh.getRange(1, 1).setNote(STATUS_SHEET_NOTE); } catch (e) { /* notes are cosmetic */ }
}

/**
 * Called at admin login: rebuilds both tabs (this also creates them the first time), so staff start
 * from a complete, class-sorted view even if public applications were appended since. Takes the
 * script lock so it can't interleave with a submission; if the lock is busy it simply skips.
 */
function refreshStatusSheetsAtLogin_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    syncStatusSheetsSafe_();
  } finally {
    lock.releaseLock();
  }
}

/** Best-effort wrapper: rebuild one tab (kind = 'reg' | 'exam') or both (kind omitted). Never throws. */
function syncStatusSheetsSafe_(kind) {
  try {
    var data = getSheet_().getDataRange().getValues();
    Object.keys(STATUS_KINDS).forEach(function (k) {
      if (!kind || kind === k) syncStatusSheet_(k, data);
    });
  } catch (err) {
    Logger.log('Status sheet sync failed: ' + err.message);
  }
}

/** A brand-new public application: append it to the tab(s) its class belongs to (as not done). Never throws. */
function appendToStatusSheetsSafe_(rowValues, headers) {
  try {
    var ss = SpreadsheetApp.openById(getSheetId_());
    var data = [headers, rowValues];
    Object.keys(STATUS_KINDS).forEach(function (k) {
      var kindDef = STATUS_KINDS[k];
      if (!classAllowedForKind_(rowValues[headers.indexOf('admClass')], kindDef)) return;
      var sh = ss.getSheetByName(kindDef.sheet);
      if (!sh) return;                       // created (and filled) at the next admin login instead
      var r = statusSheetRow_(data, 1, headers, kindDef);
      sh.appendRow(r);
      var rowNum = sh.getLastRow();
      STATUS_SHEET_TEXT_COLS.forEach(function (h) {
        var c = STATUS_SHEET_COLUMNS.indexOf(h) + 1;
        sh.getRange(rowNum, c).setNumberFormat('@').setValue(r[c - 1]);
      });
    });
  } catch (err) {
    Logger.log('Status sheet append failed: ' + err.message);
  }
}

/** Run by hand from the Apps Script editor to rebuild both tabs from the data tab. */
function rebuildStatusSheets_() {
  Object.keys(STATUS_KINDS).forEach(function (k) { syncStatusSheet_(k); });
  Logger.log('registration and examForm tabs rebuilt from the data tab.');
}

/**
 * POST { action: "adminStatusMatch", token, kind: "reg"|"exam", class, tokens: [...] }
 * PREVIEW ONLY — writes nothing. `tokens` are the identifier-like values the browser
 * pulled out of an uploaded CSV/PDF. Each student of the given class whose Application ID,
 * PEN, Aadhaar or APAAR equals one of them is reported as a match; apply the result with
 * adminSetStatus.
 */
function handleAdminStatusMatch_(body) {
  var auth = requireAdminToken_(body);
  if (!auth.valid) return jsonOut_({ success: false, error: auth.error || 'Unauthorized' });
  var kindDef = statusKind_(body.kind);
  if (!kindDef) return jsonOut_({ success: false, error: 'Invalid status type.' });
  var cls = String(body.class || '').trim();
  if (!classAllowedForKind_(cls, kindDef)) {
    return jsonOut_({ success: false, error: 'यह सुविधा इस कक्षा के लिए उपलब्ध नहीं है। / Not available for this class.' });
  }
  var tokens = Array.isArray(body.tokens) ? body.tokens : [];
  if (tokens.length > STATUS_MAX_TOKENS) {
    return jsonOut_({ success: false, error: 'फाइल बहुत बड़ी है। / File has too many values.' });
  }

  var people = Array.isArray(body.people) ? body.people : [];   // optional: rows of a name/father/mother/DOB list (no IDs)
  if (people.length > STATUS_MAX_PEOPLE) {
    return jsonOut_({ success: false, error: 'फाइल बहुत बड़ी है। / File has too many rows.' });
  }

  var tokenHit = Object.create(null);   // normalised token -> true once some student matched it
  var tokenCount = 0;
  tokens.forEach(function (t) {
    var n = normalizeIdToken_(t);
    if (n.length >= 6 && !(n in tokenHit)) { tokenHit[n] = false; tokenCount++; }
  });

  var data = getSheet_().getDataRange().getValues();
  var headers = data[0];
  var clsIdx = headers.indexOf('admClass');
  var statusIdx = headers.indexOf(kindDef.header);
  var appIdIdx = headers.indexOf('applicationId');
  var nameIdx = headers.indexOf('studentName');
  var idIdxs = STATUS_ID_COLUMNS.map(function (c) { return headers.indexOf(c); }).filter(function (x) { return x !== -1; });
  var wanted = normalizeClass_(cls);

  var matched = [], alreadyDone = 0, classRows = 0, classRowIdxs = [];
  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    if (normalizeClass_(row[clsIdx]) !== wanted) continue;
    classRows++;
    classRowIdxs.push(i);
    var hit = false;
    idIdxs.forEach(function (ci) {
      var n = normalizeIdToken_(row[ci]);
      if (n && (n in tokenHit)) { tokenHit[n] = true; hit = true; }
    });
    if (!hit) continue;
    var done = isDoneValue_(row[statusIdx]);
    if (done) alreadyDone++;
    matched.push({ applicationId: String(row[appIdIdx]), studentName: String(row[nameIdx] || ''), admClass: String(row[clsIdx] || ''), alreadyDone: done, mark: true, via: 'id' });
  }

  // Optional: students matched from a name / father / mother / DOB list instead of ID numbers.
  var peopleInfo = { peopleCount: 0, listRowsMatched: 0, ambiguousCount: 0, ambiguousSample: [], notFoundCount: 0, notFoundSample: [] };
  if (people.length) {
    peopleInfo = matchPeopleToRows_(people, data, headers, classRowIdxs, matched, statusIdx);
    alreadyDone = matched.filter(function (m) { return m.alreadyDone; }).length;
  }

  // File values that look like an ID but matched nobody in this class (sample only — may include
  // phone numbers, roll numbers etc., which is expected).
  var unmatched = Object.keys(tokenHit).filter(function (t) {
    return !tokenHit[t] && (/^[0-9]{9,20}$/.test(t) || /^UHSK[0-9]{10}$/.test(t));
  });

  return jsonOut_({
    success: true,
    kind: body.kind,
    classRows: classRows,
    tokenCount: tokenCount,
    matchedCount: matched.length,
    alreadyDone: alreadyDone,
    matched: matched.slice(0, STATUS_MAX_IDS),
    unmatchedCount: unmatched.length,
    unmatchedSample: unmatched.slice(0, 20),
    peopleCount: peopleInfo.peopleCount,
    listRowsMatched: peopleInfo.listRowsMatched,
    ambiguousCount: peopleInfo.ambiguousCount,
    ambiguousSample: peopleInfo.ambiguousSample,
    notFoundCount: peopleInfo.notFoundCount,
    notFoundSample: peopleInfo.notFoundSample
  });
}

/**
 * POST { action: "adminSetStatus", token, kind: "reg"|"exam", applicationIds: [...], value: true|false, source: "manual"|"upload" }
 * Marks the given applications Done (value true) or not done (false). Rows whose class
 * doesn't suit `kind` (registration: IX/XI, exam form: X/XII) are skipped, never changed.
 * Returns { success, changed, unchanged, skippedClass, notFound }.
 */
function handleAdminSetStatus_(body) {
  var auth = requireAdminToken_(body);
  if (!auth.valid) return jsonOut_({ success: false, error: auth.error || 'Unauthorized' });
  var kindDef = statusKind_(body.kind);
  if (!kindDef) return jsonOut_({ success: false, error: 'Invalid status type.' });
  var ids = Array.isArray(body.applicationIds) ? body.applicationIds : [];
  if (!ids.length) return jsonOut_({ success: false, error: 'कोई आवेदन चयनित नहीं है। / Nothing selected.' });
  if (ids.length > STATUS_MAX_IDS) return jsonOut_({ success: false, error: 'एक बार में बहुत अधिक आवेदन। / Too many at once.' });
  var makeDone = !(body.value === false || body.value === 'false');
  var source = body.source === 'upload' ? 'upload' : 'manual';

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = getSheet_();
    var data = sheet.getDataRange().getValues();
    var headers = data[0];
    var statusCol = headers.indexOf(kindDef.header);
    var appIdIdx = headers.indexOf('applicationId');
    var clsIdx = headers.indexOf('admClass');
    if (statusCol === -1) return jsonOut_({ success: false, error: 'Status column missing.' });

    var want = Object.create(null);
    ids.forEach(function (id) { want[String(id).trim()] = false; });

    var colValues = [];
    for (var r = 1; r < data.length; r++) colValues.push([data[r][statusCol]]);
    var changed = 0, unchanged = 0, skippedClass = 0, seen = 0;

    for (var i = 1; i < data.length; i++) {
      var appId = String(data[i][appIdIdx]).trim();
      if (!(appId in want) || want[appId]) continue;
      want[appId] = true; seen++;
      if (!classAllowedForKind_(data[i][clsIdx], kindDef)) { skippedClass++; continue; }
      if (isDoneValue_(data[i][statusCol]) === makeDone) { unchanged++; continue; }
      colValues[i - 1][0] = makeDone ? 'Done' : '';
      changed++;
    }
    if (changed > 0) {
      sheet.getRange(2, statusCol + 1, colValues.length, 1).setValues(colValues);
    }
    logAudit_(auth.username, 'status_' + body.kind,
      (makeDone ? 'Done' : 'Not done') + ' — ' + changed + ' changed, ' + unchanged + ' already so, ' + skippedClass +
      ' skipped (wrong class), ' + (Object.keys(want).length - seen) + ' not found (' + source + ')');
    if (changed > 0) syncStatusSheetsSafe_(body.kind);
    return jsonOut_({ success: true, changed: changed, unchanged: unchanged, skippedClass: skippedClass, notFound: Object.keys(want).length - seen });
  } finally {
    lock.releaseLock();
  }
}

/**
 * POST { action: "adminList", token, search, class, offset, limit }
 * Filters and paginates server-side so the whole sheet is never shipped to
 * the browser at once. Returns { success, records, total, offset, limit }.
 */
function handleAdminList_(body) {
  var auth = requireAdminToken_(body);
  if (!auth.valid) {
    return jsonOut_({ success: false, error: auth.error || 'Unauthorized' });
  }

  var all = getFilteredRecords_(body.search, body.class, extraFiltersFromBody_(body));
  var offset = Math.max(0, parseInt(body.offset, 10) || 0);
  var limit = Math.min(500, Math.max(1, parseInt(body.limit, 10) || 100));
  var page = all.slice(offset, offset + limit);

  return jsonOut_({
    success: true,
    records: page,
    total: all.length,
    offset: offset,
    limit: limit
  });
}

/**
 * POST { action: "adminExport", token, search, class }
 * Returns EVERY matching record (unpaginated) so CSV export reflects the
 * full filtered result set, not just whatever page happens to be loaded.
 */
/**
 * Only the account literally named "admin" (case-insensitive) may export
 * data — every other authenticated admin account can search, view, and
 * delete records exactly as before, but is refused here. This is also
 * enforced client-side (the Export button is hidden for anyone else in
 * admin.html), but the real boundary is here, server-side, since a hidden
 * button is just a UI nicety, not a security control.
 */
function handleAdminExport_(body) {
  var auth = requireAdminToken_(body);
  if (!auth.valid) {
    return jsonOut_({ success: false, error: auth.error || 'Unauthorized' });
  }
  if (String(auth.username || '').toLowerCase() !== 'admin') {
    return jsonOut_({ success: false, error: 'केवल "admin" उपयोगकर्ता ही डेटा एक्सपोर्ट कर सकता है। / Only the "admin" account can export data.' });
  }
  var all = getFilteredRecords_(body.search, body.class, extraFiltersFromBody_(body));
  logAudit_(auth.username, 'export', all.length + ' records (search="' + (body.search || '') + '", class="' + (body.class || '') + '")');
  return jsonOut_({ success: true, records: all });
}

/**
 * POST { action: "adminUpdate", token, applicationId, fields, [photo, signature,
 *        aadharFront, aadharBack, tc, matric] }
 *
 * Lets any logged-in admin correct plain data fields of an application.
 * applicationId / submittedAt / updatedAt and every *FileId column can never be
 * written through `fields`.
 *
 * Replacing files — photo, signature, Aadhaar front, Aadhaar back, TC (Class IX)
 * and Matric certificate (Class XI) — is restricted to the account literally
 * named "admin" (case-insensitive), enforced HERE; for anyone else those inputs
 * are silently ignored. Only fresh base64 image data URLs are accepted (a bare
 * file ID is ignored), and each goes through saveImage_() so it is a new PRIVATE
 * Drive file. The previous file is left in Drive, not deleted.
 * Returns { success, photoFileId, signatureFileId, aadharFrontFileId,
 *           aadharBackFileId, tcFileId, matricFileId } (the current IDs).
 */
function handleAdminUpdate_(body) {
  var auth = requireAdminToken_(body);
  if (!auth.valid) {
    return jsonOut_({ success: false, error: auth.error || 'Unauthorized' });
  }
  var isMainAdmin = String(auth.username || '').toLowerCase() === 'admin';
  var appId = String(body.applicationId || '').trim();
  if (!appId) return jsonOut_({ success: false, error: 'Missing applicationId' });

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = getSheet_();
    var data = sheet.getDataRange().getValues();
    var headers = data[0];
    var appIdCol = headers.indexOf('applicationId');

    var rowIndex = -1;
    for (var i = 1; i < data.length; i++) {
      if (String(data[i][appIdCol]).trim() === appId) { rowIndex = i; break; }
    }
    if (rowIndex === -1) return jsonOut_({ success: false, error: 'आवेदन नहीं मिला।' });

    var rowValues = data[rowIndex].slice();
    var fields = body.fields || {};
    var blocked = ['applicationId', 'submittedAt', 'updatedAt', 'photoFileId', 'signatureFileId',
                   'aadharFrontFileId', 'aadharBackFileId', 'tcFileId', 'matricFileId',
                   'photoUrl', 'signatureUrl', 'regStatus', 'examFormStatus'];

    // ---- plain data fields ----
    Object.keys(fields).forEach(function (k) {
      if (blocked.indexOf(k) !== -1) return;
      var idx = headers.indexOf(k);
      if (idx === -1) return;
      var v = fields[k];
      v = (v === undefined || v === null) ? '' : String(v).trim();
      if (k === 'dob') v = formatDateDMY_(v);
      if (k === 'aadhar' || k === 'otr') v = v.replace(/\D/g, '');
      rowValues[idx] = v;
    });

    // ---- files: "admin" account only ----
    var fileSpecs = [
      { input: 'photo',       header: 'photoFileId',       suffix: '_photo' },
      { input: 'signature',   header: 'signatureFileId',   suffix: '_signature' },
      { input: 'aadharFront', header: 'aadharFrontFileId', suffix: '_aadharFront' },
      { input: 'aadharBack',  header: 'aadharBackFileId',  suffix: '_aadharBack' },
      { input: 'tc',          header: 'tcFileId',          suffix: '_tc' },
      { input: 'matric',      header: 'matricFileId',      suffix: '_matric' }
    ];
    var replaced = [];
    if (isMainAdmin) {
      for (var f = 0; f < fileSpecs.length; f++) {
        var spec = fileSpecs[f];
        var raw = body[spec.input];
        if (!raw || String(raw).indexOf('data:') !== 0) continue; // only fresh uploads
        var colIdx = headers.indexOf(spec.header);
        if (colIdx === -1) continue;
        var res = saveImage_(raw, appId + spec.suffix);
        if (res.error) return jsonOut_({ success: false, error: res.error, field: spec.input });
        rowValues[colIdx] = res.fileId;
        replaced.push(spec.input);
      }
    }

    var nowTimestamp = Utilities.formatDate(new Date(), TIMEZONE, 'dd-MM-yyyy HH:mm');
    var updCol = headers.indexOf('updatedAt');
    if (updCol !== -1) rowValues[updCol] = nowTimestamp;

    var sheetRow = rowIndex + 1;
    sheet.getRange(sheetRow, 1, 1, headers.length).setValues([rowValues]);
    var dobCol = headers.indexOf('dob');
    if (dobCol !== -1) {
      sheet.getRange(sheetRow, dobCol + 1).setNumberFormat('@').setValue(rowValues[dobCol]);
    }

    logAudit_(auth.username, 'admin_update',
      'applicationId ' + appId + (replaced.length ? ' (files replaced: ' + replaced.join(', ') + ')' : ''));
    syncStatusSheetsSafe_();   // class / name edits are reflected in the registration / examForm tabs
    trashSupersededFilesSafe_(data, headers, rowIndex, rowValues, auth.username);   // best-effort: files this edit replaced

    var out = { success: true };
    fileSpecs.forEach(function (sp) {
      var ci = headers.indexOf(sp.header);
      out[sp.header] = ci === -1 ? '' : String(rowValues[ci] || '');
    });
    return jsonOut_(out);
  } finally {
    lock.releaseLock();
  }
}

function handleAdminDelete_(body) {
  var auth = requireAdminToken_(body);
  if (!auth.valid) {
    return jsonOut_({ success: false, error: auth.error || 'Unauthorized' });
  }
  var rowNum = parseInt(body.row, 10);
  if (!rowNum || rowNum < 2) {
    return jsonOut_({ success: false, error: 'Invalid row' });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = getSheet_();
    var appIdCol = HEADERS.indexOf('applicationId') + 1;
    var currentAppId = sheet.getRange(rowNum, appIdCol).getValue();
    if (body.applicationId && String(currentAppId) !== String(body.applicationId)) {
      return jsonOut_({ success: false, error: 'Row changed, please refresh and try again.' });
    }
    // Safety copy of the whole row in the hidden `deleted` tab, so the dashboard can restore it.
    try {
      var delHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
      var delRow = sheet.getRange(rowNum, 1, 1, delHeaders.length).getValues()[0];
      saveDeletedRow_(delHeaders, delRow, auth.username);
    } catch (backupErr) {
      Logger.log('Could not save the restore copy of a deleted row: ' + backupErr.message);
      if (REQUIRE_DELETE_BACKUP) {
        return jsonOut_({ success: false, error: 'हटाने से पहले सुरक्षित प्रति नहीं बन सकी, इसलिए आवेदन नहीं हटाया गया। / Could not save a restore copy, so nothing was deleted.' });
      }
    }
    var filesToTrash = [];
    if (TRASH_FILES_ON_DELETE) {
      try { filesToTrash = fileIdsOnlyUsedByRow_(sheet, rowNum); } catch (collectErr) { Logger.log('Could not list files of the deleted row: ' + collectErr.message); }
    }
    sheet.deleteRow(rowNum);
    logAudit_(auth.username, 'delete', 'row ' + rowNum + ', applicationId ' + (body.applicationId || '?'));
    syncStatusSheetsSafe_();
    if (filesToTrash.length) {
      try {
        var trashedCount = trashFiles_(filesToTrash);
        logAudit_(auth.username, 'delete_files', trashedCount + ' of ' + filesToTrash.length + ' file(s) moved to the Drive trash (applicationId ' + (body.applicationId || '?') + ')');
      } catch (trashErr) { Logger.log('Trashing files of a deleted row failed: ' + trashErr.message); }
    }
  } finally {
    lock.releaseLock();
  }

  return jsonOut_({ success: true });
}

// =================================================================
//         PUBLIC SEARCH: RATE LIMITING + MASKED PREVIEW + REVEAL
// =================================================================

/**
 * POST { action: "getImage", token, fileId }
 * Lets an authenticated admin fetch ONE photo/signature's bytes on demand
 * (called when staff click "View" on a specific record) — deliberately not
 * bundled into adminList/adminExport, so a page of the dashboard's table
 * never has to ship every row's images at once.
 */
function handleGetImage_(body) {
  var auth = requireAdminToken_(body);
  if (!auth.valid) {
    return jsonOut_({ success: false, error: auth.error || 'Unauthorized' });
  }
  var fileId = String(body.fileId || '').trim();
  if (!fileId) {
    return jsonOut_({ success: false, error: 'Missing fileId' });
  }
  var dataUri = imageDataUri_(fileId);
  if (!dataUri) {
    return jsonOut_({ success: false, error: 'चित्र लोड नहीं हो सका।' });
  }
  return jsonOut_({ success: true, dataUri: dataUri });
}

/** Masks all but the last `keep` characters of a digit string, e.g. "XXXXXXXX1234". */
function maskDigits_(value, keep) {
  var str = String(value || '');
  if (str.length <= keep) return str.replace(/./g, 'X');
  return str.slice(0, -keep).replace(/./g, 'X') + str.slice(-keep);
}

/** Returns a copy of `record` with sensitive fields masked, for the unauthenticated preview step. */
function maskRecordForPreview_(record) {
  var masked = {};
  Object.keys(record).forEach(function (k) { masked[k] = record[k]; });
  if (masked.aadhar) masked.aadhar = maskDigits_(masked.aadhar, 4);
  if (masked.guardianAadhar) masked.guardianAadhar = maskDigits_(masked.guardianAadhar, 4);
  if (masked.mobile) masked.mobile = maskDigits_(masked.mobile, 4);
  if (masked.bankAccount) masked.bankAccount = maskDigits_(masked.bankAccount, 4);
  if (masked.ifsc) masked.ifsc = maskDigits_(masked.ifsc, 4);
  masked.photoUrl = ''; // legacy field — don't leak the photo/signature link before identity is confirmed
  masked.signatureUrl = '';
  masked.photoFileId = ''; // current field — same reasoning
  masked.signatureFileId = '';
  DOC_FIELDS.forEach(function (df) { masked[df.header] = ''; }); // supporting documents — same reasoning
  return masked;
}

/** Signs a short-lived "yes, show me the full record for this applicationId" token. */
function issueRevealToken_(applicationId) {
  var expiry = Date.now() + REVEAL_TOKEN_TTL_MINUTES * 60 * 1000;
  var payload = 'reveal|' + applicationId + '|' + expiry;
  return Utilities.base64EncodeWebSafe(Utilities.newBlob(payload).getBytes()) + '.' + hmac_(payload);
}

function verifyRevealToken_(token, expectedApplicationId) {
  if (!token || token.indexOf('.') === -1) return { valid: false, error: 'Missing reveal token.' };
  var parts = token.split('.');
  var payload;
  try {
    payload = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString();
  } catch (e) {
    return { valid: false, error: 'Malformed reveal token.' };
  }
  if (hmac_(payload) !== parts[1]) return { valid: false, error: 'Invalid reveal token.' };
  var segs = payload.split('|');
  if (segs[0] !== 'reveal') return { valid: false, error: 'Invalid reveal token.' };
  var applicationId = segs[1];
  var expiry = Number(segs[2]);
  if (!expiry || Date.now() > expiry) return { valid: false, error: 'यह प्रति समय-सीमा समाप्त हो गई। कृपया दोबारा खोजें।' };
  if (String(applicationId) !== String(expectedApplicationId)) return { valid: false, error: 'Token does not match this application.' };
  return { valid: true, applicationId: applicationId };
}

/** Simple sliding-window counter (per search key) using CacheService — no client identity required. */
function checkSearchRateLimit_(key) {
  var cache = CacheService.getScriptCache();
  var countKey = 'searchcount_' + key;
  var raw = cache.get(countKey);
  var count = (raw ? parseInt(raw, 10) : 0) + 1;
  cache.put(countKey, String(count), SEARCH_WINDOW_MINUTES * 60);
  return count <= SEARCH_MAX_ATTEMPTS_PER_KEY;
}

// =================================================================
//         ONE-OFF: IMPORT DATA FROM A PREVIOUS VERSION OF THIS APP
// =================================================================
// Run this ONCE from the Apps Script editor (select importLegacyData_ in the
// function dropdown, click ▶ Run), then delete this block once you've
// confirmed the import looks right in the `data` tab. It is deliberately
// NOT wired into doGet/doPost — nobody can trigger it remotely.
//
// HOW TO USE:
// 1. Fill in LEGACY_SHEET_ID and LEGACY_SHEET_NAME below.
// 2. Fill in COLUMN_MAP: for every column your OLD sheet has, map
//    newHeaderName -> 'Old Sheet's Exact Column Header Text'.
//    Any new field with no old equivalent (e.g. otr, email, rollNo) —
//    just leave it out of the map; it will be imported blank.
// 3. If your old sheet stored photo/signature as Drive links, map those
//    under the special photoUrl / signatureUrl keys (see the COLUMN_MAP
//    example below) — do NOT map them to the current photoFileId /
//    signatureFileId headers directly. Each one gets a freshly-made PRIVATE
//    copy of the file saved into this deployment's own Drive folder (via
//    migrateLegacyImage_ below); the original old file is left exactly as
//    it was (if it was public, it stays public — only the new copy is
//    private), so migrated applications end up genuinely private rather
//    than just carrying over a link to a still-exposed original.
// 4. Run it. Check the Apps Script "Executions" log for a summary
//    (imported / skipped / image-migration-failure counts). Check the
//    `data` tab.
// 5. Re-running is safe: rows whose applicationId already exists in `data`
//    are skipped, so you won't get duplicates if you run it twice. Note
//    that re-running does NOT re-use a photo/signature copy already made on
//    a prior run for the same row, since that row is now skipped entirely
//    as a duplicate before any image handling runs.
function importLegacyData_() {
  var LEGACY_SHEET_ID = 'PUT_YOUR_OLD_SPREADSHEET_ID_HERE';
  var LEGACY_SHEET_NAME = 'Sheet1'; // <-- change to your old tab's name

  // newHeaderName (as used in this app's HEADERS) -> old sheet's column header text.
  // EDIT THIS to match your old sheet exactly (case-sensitive).
  var COLUMN_MAP = {
    applicationId: 'Application ID',
    submittedAt:   'Submitted At',
    admClass:      'Class',
    studentName:   'Student Name',
    dob:           'DOB',
    mobile:        'Mobile',
    aadhar:        'Aadhar',
    pen:           'PEN',
    // Optional — only fill these in if your old sheet stored photo/signature
    // as Drive links or bare file IDs. See the note above: these get copied
    // into fresh PRIVATE files, not pasted in as a (likely still-public) URL.
    photoUrl:      'Photo URL',       // <-- your old sheet's photo link column, if any
    signatureUrl:  'Signature URL'    // <-- your old sheet's signature link column, if any
    // ... add every other column your old sheet has, following this pattern
  };

  var oldSheet = SpreadsheetApp.openById(LEGACY_SHEET_ID).getSheetByName(LEGACY_SHEET_NAME);
  if (!oldSheet) throw new Error('Legacy sheet/tab not found — check LEGACY_SHEET_ID/LEGACY_SHEET_NAME.');

  var oldData = oldSheet.getDataRange().getValues();
  var oldHeaders = oldData[0];

  var newSheet = getSheet_();
  var newHeaders = newSheet.getRange(1, 1, 1, newSheet.getLastColumn()).getValues()[0];
  var appIdCol = newHeaders.indexOf('applicationId');
  var dobCol = newHeaders.indexOf('dob');

  // Build a set of Application IDs already present, so re-running is safe.
  var existing = {};
  var curData = newSheet.getDataRange().getValues();
  for (var r = 1; r < curData.length; r++) {
    existing[String(curData[r][appIdCol])] = true;
  }

  var imported = 0, skippedDupe = 0, skippedNoId = 0, imageMigrateFailures = 0;

  for (var i = 1; i < oldData.length; i++) {
    var oldRowObj = {};
    oldHeaders.forEach(function (h, idx) { oldRowObj[h] = oldData[i][idx]; });

    var appId = COLUMN_MAP.applicationId ? oldRowObj[COLUMN_MAP.applicationId] : '';
    if (!appId) { skippedNoId++; continue; }
    if (existing[String(appId)]) { skippedDupe++; continue; }

    var newRow = newHeaders.map(function (newKey) {
      if (newKey === 'photoFileId' || newKey === 'signatureFileId') {
        var urlMapKey = (newKey === 'photoFileId') ? 'photoUrl' : 'signatureUrl';
        var oldImageVal = COLUMN_MAP[urlMapKey] ? oldRowObj[COLUMN_MAP[urlMapKey]] : '';
        if (!oldImageVal) return '';
        var filenameSuffix = (newKey === 'photoFileId') ? '_photo' : '_signature';
        var newFileId = migrateLegacyImage_(oldImageVal, String(appId) + filenameSuffix);
        if (!newFileId) imageMigrateFailures++;
        return newFileId;
      }
      var oldKey = COLUMN_MAP[newKey];
      if (!oldKey) return ''; // no mapping for this column -> leave blank
      var val = oldRowObj[oldKey];
      if (newKey === 'dob' && val) return formatDateDMY_(val);
      return (val !== undefined && val !== null) ? String(val).trim() : '';
    });

    newSheet.appendRow(newRow);
    if (dobCol !== -1) {
      newSheet.getRange(newSheet.getLastRow(), dobCol + 1).setNumberFormat('@');
    }
    existing[String(appId)] = true;
    imported++;
  }

  Logger.log('Import complete. Imported: ' + imported +
    ', skipped (duplicate applicationId): ' + skippedDupe +
    ', skipped (no applicationId): ' + skippedNoId +
    ', image copies that failed (left blank, logged individually above): ' + imageMigrateFailures);
}

/**
 * Given an old Drive URL or bare file ID (as a legacy, pre-private-storage
 * version of this system would have stored it), makes a fresh PRIVATE copy
 * of that file inside THIS deployment's own DRIVE_FOLDER_ID and returns the
 * new copy's file ID — ready to drop straight into photoFileId/
 * signatureFileId, exactly like a file saveImage_() just created.
 *
 * Deliberately does not touch the original file's sharing at all: if it was
 * public, it stays exactly as public as it always was. Only the new copy
 * made here is private — this is what makes a migrated application's
 * photo/signature genuinely private going forward, rather than just
 * carrying over a link to a still-exposed original elsewhere on Drive.
 *
 * Returns '' (never throws) on any failure — a bad/stale link, a file the
 * deploying account can't read, etc. — so one bad photo link doesn't abort
 * the whole import; the caller counts these as imageMigrateFailures.
 */
function migrateLegacyImage_(oldUrlOrId, filenamePrefix) {
  if (!oldUrlOrId) return '';
  var str = String(oldUrlOrId).trim();
  var oldFileId = str;
  var m = str.match(/[?&]id=([a-zA-Z0-9_-]+)/) || str.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (m) oldFileId = m[1];
  try {
    var oldFile = DriveApp.getFileById(oldFileId);
    var blob = oldFile.getBlob();
    var newFile = getFolder_().createFile(blob);
    var ext = (blob.getContentType() || '').split('/')[1] || 'jpg';
    newFile.setName(filenamePrefix + '.' + ext);
    // No setSharing call — stays private, exactly like saveImage_().
    return newFile.getId();
  } catch (err) {
    Logger.log('migrateLegacyImage_ failed for "' + oldUrlOrId + '": ' + err.message);
    return '';
  }
}

function findRecordByApplicationId_(applicationId) {
  var data = getSheet_().getDataRange().getValues();
  var headers = data[0];
  var appIdIdx = headers.indexOf('applicationId');
  for (var i = data.length - 1; i >= 1; i--) {
    if (String(data[i][appIdIdx]).trim() === String(applicationId).trim()) {
      var record = {};
      headers.forEach(function (h, idx) {
        record[h] = (h === 'dob') ? formatDateDMY_(data[i][idx]) : data[i][idx];
      });
      return record;
    }
  }
  return null;
}

/**
 * POST { action: "searchReveal", applicationId, revealToken, aadhar }
 * Exchanges a short-lived reveal token (issued by doGet?action=search once the
 * class+DOB+ID/PEN combination has already matched) for the full, unmasked
 * record — used right before printing/downloading.
 *
 * Also requires the applicant's own Aadhaar number as a second factor here.
 * class+DOB+Application-ID/PEN (checked earlier, to even reach this screen)
 * is comparatively guessable — a 12-digit Aadhaar is not, so this is a real
 * extra bar before anything unmasked is released, not just a formality.
 */
function handleSearchReveal_(body) {
  var check = verifyRevealToken_(body.revealToken, body.applicationId);
  if (!check.valid) {
    return jsonOut_({ success: false, error: check.error });
  }

  // Rate-limit guesses against this specific application's reveal step,
  // separately from the initial search rate limit — otherwise a valid,
  // unexpired reveal token would let someone brute-force the Aadhaar number
  // with unlimited attempts.
  if (!checkSearchRateLimit_('reveal_' + body.applicationId)) {
    return jsonOut_({ success: false, error: 'बहुत अधिक प्रयास। कृपया ' + SEARCH_WINDOW_MINUTES + ' मिनट बाद पुनः प्रयास करें।' });
  }

  var record = findRecordByApplicationId_(body.applicationId);
  if (!record) {
    return jsonOut_({ success: false, error: 'आवेदन नहीं मिला।' });
  }

  var suppliedAadhar = String(body.aadhar || '').replace(/\D/g, '');
  var recordAadhar = String(record.aadhar || '').replace(/\D/g, '');
  if (!suppliedAadhar || suppliedAadhar.length !== 12 || suppliedAadhar !== recordAadhar) {
    return jsonOut_({ success: false, error: 'आधार संख्या मेल नहीं खाती। कृपया पुनः जाँचें।' });
  }

  record.photoFileId = resolveFileId_(record, 'photoFileId', 'photoUrl');
  record.signatureFileId = resolveFileId_(record, 'signatureFileId', 'signatureUrl');
  record.photoDataUri = imageDataUri_(record.photoFileId);
  record.signatureDataUri = imageDataUri_(record.signatureFileId);
  logAudit_('(public)', 'search_reveal', 'applicationId ' + body.applicationId);
  return jsonOut_({ success: true, record: record });
}

// =================================================================
//     TOLERANT MATCHING FOR THE PUBLIC SEARCH (older / imported rows)
// =================================================================
// Older rows may hold the class as "XI" / "11" / "11th" instead of "Class XI",
// and the date of birth as a real Sheet date (possibly shifted by a timezone, or
// read with day/month swapped by a US-locale sheet) instead of dd/MM/yyyy text.
// Search still requires class + DOB + Application ID/PEN to agree; it just
// compares them in a format-insensitive way. The reveal step (Aadhaar check) is
// unchanged, so this does not loosen what an outsider can actually obtain.

/** "Class XI", "XI", "11", "11th", "class-11" -> "11". Unknown text -> lower-cased letters/digits. */
function normalizeClass_(v) {
  var s = String(v === undefined || v === null ? '' : v).toLowerCase()
    .replace(/class|standard|std|कक्षा/g, '')
    .replace(/(\d)(st|nd|rd|th)\b/g, '$1')
    .replace(/[^a-z0-9]/g, '');
  var roman = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
  if (roman.hasOwnProperty(s)) return String(roman[s]);
  var n = s.match(/^0*(\d{1,2})$/);
  if (n) return String(parseInt(n[1], 10));
  return s;
}

/**
 * Every dd/MM/yyyy string a stored date-of-birth value could reasonably mean:
 * for a real Date, its day as seen in the script timezone AND in the
 * spreadsheet's own timezone; for text, dd/MM/yyyy normalised (accepts - . /
 * separators). Each candidate is also offered with day and month swapped when
 * both are <= 12 (a US-locale sheet reads "10/02/2010" as 2 October).
 */
function dobCandidates_(value, sheetTz) {
  var out = [];
  function add(x) { if (x && out.indexOf(x) === -1) out.push(x); }
  function swapped(x) {
    var m = String(x).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return '';
    if (Number(m[1]) > 12 || Number(m[2]) > 12) return '';
    return m[2] + '/' + m[1] + '/' + m[3];
  }
  if (Object.prototype.toString.call(value) === '[object Date]') {
    if (isNaN(value.getTime())) return out;
    [TIMEZONE, sheetTz].forEach(function (tz) {
      if (!tz) return;
      var f = Utilities.formatDate(value, tz, 'dd/MM/yyyy');
      add(f); add(swapped(f));
    });
    return out;
  }
  var str = String(value === undefined || value === null ? '' : value).trim();
  if (/^\d{1,2}[-.\/]\d{1,2}[-.\/]\d{4}/.test(str)) str = str.replace(/[-.]/g, '/');
  var f2 = formatDateDMY_(str);
  add(f2); add(swapped(f2));
  return out;
}

/**
 * ONE-OFF DIAGNOSTIC — run from the Apps Script editor (select it, click Run,
 * read the output under Executions / View > Logs). Not wired to any endpoint.
 * Set APP_ID below, e.g. 'UHSK2607136862'. It prints how that application is
 * actually stored in the Sheet and why a search for it would or wouldn't match.
 */
function diagnoseApplication_() {
  var APP_ID = 'UHSK2607136862';   // <-- the Application ID that can't be found
  var SEARCH_CLASS = 'Class XI';   // <-- what you pick in the form
  var SEARCH_DOB = '10/02/2010';   // <-- dd/MM/yyyy as you enter it

  var sheet = getSheet_();
  var data = sheet.getDataRange().getValues();
  var headers = data[0];
  var sheetTz = SpreadsheetApp.openById(getSheetId_()).getSpreadsheetTimeZone();
  Logger.log('Rows (excluding header): ' + (data.length - 1) + ' | sheet timezone: ' + sheetTz + ' | script timezone: ' + TIMEZONE);
  var idx = { appId: headers.indexOf('applicationId'), cls: headers.indexOf('admClass'), dob: headers.indexOf('dob'), pen: headers.indexOf('pen') };
  Logger.log('Header positions (-1 = missing!): ' + JSON.stringify(idx));

  var found = 0;
  for (var i = 1; i < data.length; i++) {
    var rowText = data[i].map(function (c) { return String(c); }).join('|').toLowerCase();
    if (rowText.indexOf(String(APP_ID).toLowerCase()) === -1) continue;
    found++;
    var row = data[i];
    var rawDob = idx.dob === -1 ? '(no dob column)' : row[idx.dob];
    var cands = idx.dob === -1 ? [] : dobCandidates_(rawDob, sheetTz);
    Logger.log('Sheet row ' + (i + 1) + ' contains that ID.');
    Logger.log('  applicationId cell: ' + JSON.stringify(idx.appId === -1 ? '(no column)' : row[idx.appId]));
    Logger.log('  admClass cell: ' + JSON.stringify(idx.cls === -1 ? '(no column)' : row[idx.cls]) +
               ' -> normalised "' + normalizeClass_(row[idx.cls]) + '" vs form "' + normalizeClass_(SEARCH_CLASS) + '" => ' +
               (normalizeClass_(row[idx.cls]) === normalizeClass_(SEARCH_CLASS) ? 'MATCH' : 'NO MATCH'));
    Logger.log('  dob cell: type=' + Object.prototype.toString.call(rawDob) + ' value=' + JSON.stringify(rawDob) +
               ' -> candidates ' + JSON.stringify(cands) + ' vs form "' + SEARCH_DOB + '" => ' +
               (cands.indexOf(SEARCH_DOB) !== -1 ? 'MATCH' : 'NO MATCH'));
  }
  if (!found) Logger.log('No row in the "data" tab contains "' + APP_ID + '" in ANY column — it is not in this Sheet/tab (wrong SHEET_ID, different tab, or the row was deleted).');
}

// =================================================================
//     DRIVE FILE CLEANUP  +  SESSION (ARCHIVE / RESET) MANAGEMENT
// =================================================================
// FILE CLEANUP — uploaded files are moved to the Drive TRASH (recoverable for 30 days, never
// permanently deleted here) when
//   * a record is deleted in the dashboard,
//   * an edit (by staff or by the applicant) replaces a photo / signature / document.
// A file is only ever trashed if it sits directly in the live Drive folder (DRIVE_FOLDER_ID)
// and no other application still uses it. Every call is best-effort: a failure is logged and
// never fails the delete / edit / submit it belongs to. Set these to false to switch it off.
var TRASH_FILES_ON_DELETE = true;
var TRASH_REPLACED_FILES = true;
// For files that piled up before this existed, see cleanupUnusedFiles_() below.
var CLEANUP_MIN_AGE_MINUTES = 10;                 // never touch a file younger than this (an upload may be mid-submit)
var CLEANUP_MAX_RUNTIME_MS = 4 * 60 * 1000;       // stop scanning before Apps Script's 6-minute limit; just run again
var UPLOAD_NAME_PATTERN = /^[A-Za-z0-9]+_(photo|signature|aadharFront|aadharBack|tc|matric)\.[A-Za-z0-9]+$/;   // names this system gives uploads

// SESSIONS — see handleAdminSessionArchive_.
var SESSION_LABEL_PROPERTY = 'SESSION_LABEL';     // optional; defaults to the April-to-March session of today's date
var SESSIONS_SHEET_NAME = 'sessions';             // registry of archived sessions
var FILE_ID_HEADERS = ['photoFileId', 'signatureFileId', 'aadharFrontFileId', 'aadharBackFileId', 'tcFileId', 'matricFileId'];

function validDriveId_(v) { return /^[A-Za-z0-9_-]{10,80}$/.test(String(v)); }

/** Every Drive file ID an application row points to (current columns + legacy photoUrl / signatureUrl links). */
function fileIdsOfRow_(row, headers) {
  var out = [];
  function add(v) {
    var s = String(v === undefined || v === null ? '' : v).trim();
    if (validDriveId_(s) && out.indexOf(s) === -1) out.push(s);
  }
  FILE_ID_HEADERS.forEach(function (h) { var i = headers.indexOf(h); if (i !== -1) add(row[i]); });
  ['photoUrl', 'signatureUrl'].forEach(function (h) {
    var i = headers.indexOf(h);
    if (i === -1) return;
    var u = String(row[i] || '');
    var m = u.match(/[?&]id=([a-zA-Z0-9_-]+)/) || u.match(/\/d\/([a-zA-Z0-9_-]+)/);
    if (m) add(m[1]);
  });
  return out;
}

/** Set of file IDs used by every row except `skipRowIdx` (index into `data`). */
function referencedFileIds_(data, headers, skipRowIdx) {
  var set = Object.create(null);
  for (var i = 1; i < data.length; i++) {
    if (i === skipRowIdx) continue;
    fileIdsOfRow_(data[i], headers).forEach(function (id) { set[id] = true; });
  }
  return set;
}

/** File IDs of one row that no other row uses (what is safe to trash when that row is deleted). */
function fileIdsOnlyUsedByRow_(sheet, rowNum) {
  var data = sheet.getDataRange().getValues();
  var headers = data[0];
  var idx = rowNum - 1;
  if (idx < 1 || idx >= data.length) return [];
  var keep = referencedFileIds_(data, headers, idx);
  return fileIdsOfRow_(data[idx], headers).filter(function (id) { return !keep[id]; });
}

/** Trashes one file — only if it sits directly in the live Drive folder. Returns true if it did. Never throws. */
function trashIfInLiveFolder_(fileId) {
  try {
    var file = DriveApp.getFileById(fileId);
    var liveId = getDriveFolderId_();
    var parents = file.getParents(), inLive = false;
    while (parents.hasNext()) { if (parents.next().getId() === liveId) { inLive = true; break; } }
    if (!inLive) return false;
    file.setTrashed(true);
    return true;
  } catch (err) {
    Logger.log('Could not trash file ' + fileId + ': ' + err.message);
    return false;
  }
}
function trashFiles_(ids) {
  var n = 0;
  ids.forEach(function (id) { if (trashIfInLiveFolder_(id)) n++; });
  return n;
}

/**
 * After a row was rewritten by an edit: trash the files the OLD row used that the NEW row no longer
 * uses and no other application uses. Never throws.
 */
function trashSupersededFilesSafe_(data, headers, oldRowIdx, newRowValues, who) {
  if (!TRASH_REPLACED_FILES) return;
  try {
    var keep = referencedFileIds_(data, headers, oldRowIdx);
    fileIdsOfRow_(newRowValues, headers).forEach(function (id) { keep[id] = true; });
    var drop = fileIdsOfRow_(data[oldRowIdx], headers).filter(function (id) { return !keep[id]; });
    if (!drop.length) return;
    var n = trashFiles_(drop);
    logAudit_(who || '(system)', 'replaced_files', n + ' of ' + drop.length + ' replaced file(s) moved to the Drive trash');
  } catch (err) {
    Logger.log('Trashing replaced files failed: ' + err.message);
  }
}

/**
 * One-off clean-up of files nothing points to any more (e.g. left over from before the automatic
 * clean-up existed). Looks ONLY at files directly inside the live Drive folder whose names look like
 * this system's uploads (<applicationId>_photo.jpg, ..._signature, ..._aadharFront, ...), skips any file
 * younger than CLEANUP_MIN_AGE_MINUTES, and takes the script lock so it can't race a submission.
 * apply=false only counts; apply=true moves them to the Drive trash. Returns a summary.
 */
function cleanupUnusedFiles_(apply) {
  var started = Date.now();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var data = getSheet_().getDataRange().getValues();
    var headers = data[0];
    var referenced = referencedFileIds_(data, headers, -1);
    var it = getFolder_().getFiles();
    var cutoff = Date.now() - CLEANUP_MIN_AGE_MINUTES * 60 * 1000;
    var scanned = 0, inUse = 0, tooNew = 0, otherFiles = 0, timedOut = false, bytes = 0;
    var unused = [], sampleNames = [];
    while (it.hasNext()) {
      if (Date.now() - started > CLEANUP_MAX_RUNTIME_MS) { timedOut = true; break; }
      var f = it.next();
      scanned++;
      if (!UPLOAD_NAME_PATTERN.test(f.getName())) { otherFiles++; continue; }
      if (referenced[f.getId()]) { inUse++; continue; }
      if (f.getDateCreated().getTime() > cutoff) { tooNew++; continue; }
      unused.push(f);
      bytes += f.getSize();
      if (sampleNames.length < 15) sampleNames.push(f.getName());
    }
    var trashed = 0;
    if (apply) {
      unused.forEach(function (f) {
        try { f.setTrashed(true); trashed++; } catch (err) { Logger.log('Could not trash ' + f.getName() + ': ' + err.message); }
      });
    }
    return { scanned: scanned, inUse: inUse, unused: unused.length, unusedBytes: bytes, trashed: trashed, tooNew: tooNew,
             otherFiles: otherFiles, timedOut: timedOut, sampleNames: sampleNames, applied: !!apply };
  } finally {
    lock.releaseLock();
  }
}
/** Run by hand: list what cleanupUnusedFiles_ WOULD trash (nothing is changed). See the log under Executions. */
function previewUnusedFiles_() { Logger.log(JSON.stringify(cleanupUnusedFiles_(false))); }
/** Run by hand: move the unused upload files to the Drive trash (recoverable for 30 days). */
function trashUnusedFiles_() {
  var r = cleanupUnusedFiles_(true);
  logAudit_('(editor)', 'cleanup_files', r.trashed + ' unused file(s) moved to the Drive trash');
  Logger.log(JSON.stringify(r));
}

// ---- helpers shared by the admin-only actions below
function requireMainAdminToken_(body) {
  var auth = requireAdminToken_(body);
  if (!auth.valid) return { error: jsonOut_({ success: false, error: auth.error || 'Unauthorized' }) };
  if (String(auth.username || '').toLowerCase() !== 'admin') {
    return { error: jsonOut_({ success: false, error: 'केवल "admin" उपयोगकर्ता यह कर सकता है। / Only the "admin" account can do this.' }) };
  }
  return { auth: auth };
}

/**
 * POST { action: "adminCleanupFiles", token, apply: true|false }   ("admin" account only)
 * apply=false: only reports how many unused upload files there are; apply=true: trashes them.
 */
function handleAdminCleanupFiles_(body) {
  var chk = requireMainAdminToken_(body);
  if (chk.error) return chk.error;
  var apply = body.apply === true || body.apply === 'true';
  var r = cleanupUnusedFiles_(apply);
  if (apply) logAudit_(chk.auth.username, 'cleanup_files', r.trashed + ' unused file(s) moved to the Drive trash');
  r.success = true;
  return jsonOut_(r);
}

// ---------------------------- sessions ----------------------------
/** The current session's label: the SESSION_LABEL property, else the April-March session of today's date (e.g. "2026-27"). */
function currentSessionLabel_() {
  var p = PropertiesService.getScriptProperties().getProperty(SESSION_LABEL_PROPERTY);
  if (p) return p;
  var now = new Date();
  var y = Number(Utilities.formatDate(now, TIMEZONE, 'yyyy'));
  var m = Number(Utilities.formatDate(now, TIMEZONE, 'MM'));
  var start = m >= 4 ? y : y - 1;
  return start + '-' + String(start + 1).slice(-2);
}
/** "2026-27" -> "2027-28" ('' if the label isn't in that form). */
function nextSessionLabel_(label) {
  var m = String(label || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return '';
  var start = Number(m[1]) + 1;
  return start + '-' + String(start + 1).slice(-2);
}
function cleanSessionLabel_(v) { return String(v === undefined || v === null ? '' : v).replace(/[^A-Za-z0-9 _\-]/g, '').trim().slice(0, 30); }

function getSessionsSheet_() {
  var ss = SpreadsheetApp.openById(getSheetId_());
  var sheet = ss.getSheetByName(SESSIONS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SESSIONS_SHEET_NAME);
    sheet.appendRow(['session', 'archivedAt', 'archivedBy', 'records', 'spreadsheetUrl', 'filesFolderUrl', 'newSession']);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/** A full copy of this spreadsheet, without the `admins` (password hashes) and `sessions` tabs. */
function makeSpreadsheetCopy_(nameSuffix) {
  var ss = SpreadsheetApp.openById(getSheetId_());
  var copy = ss.copy(ss.getName() + ' — ' + nameSuffix);
  [ADMINS_SHEET_NAME, SESSIONS_SHEET_NAME].forEach(function (n) {
    var sh = copy.getSheetByName(n);
    if (sh) copy.deleteSheet(sh);
  });
  return copy;
}
function copyDataRows_(copy) {
  var sh = copy.getSheetByName(SHEET_NAME);
  return sh ? Math.max(0, sh.getLastRow() - 1) : -1;
}

/** POST { action: "adminSessionInfo", token }   ("admin" account only) */
function handleAdminSessionInfo_(body) {
  var chk = requireMainAdminToken_(body);
  if (chk.error) return chk.error;
  var data = getSheet_().getDataRange().getValues();
  var headers = data[0], clsIdx = headers.indexOf('admClass');
  var byClass = {};
  for (var i = 1; i < data.length; i++) {
    var c = String(data[i][clsIdx] || '').trim() || '(none)';
    byClass[c] = (byClass[c] || 0) + 1;
  }
  var archives = [];
  var sh = SpreadsheetApp.openById(getSheetId_()).getSheetByName(SESSIONS_SHEET_NAME);
  if (sh) {
    var rows = sh.getDataRange().getValues();
    for (var r = rows.length - 1; r >= 1; r--) {
      archives.push({ session: String(rows[r][0]), archivedAt: String(rows[r][1]), archivedBy: String(rows[r][2]), records: rows[r][3],
                      spreadsheetUrl: String(rows[r][4]), filesFolderUrl: String(rows[r][5]), newSession: String(rows[r][6]) });
    }
  }
  var label = currentSessionLabel_();
  return jsonOut_({ success: true, session: label, nextSession: nextSessionLabel_(label), records: data.length - 1, byClass: byClass, archives: archives });
}

/**
 * POST { action: "adminSessionSnapshot", token }   ("admin" account only)
 * Makes a backup copy of the whole spreadsheet in a `backups` folder inside the live Drive folder.
 * Nothing is changed or removed.
 */
function handleAdminSessionSnapshot_(body) {
  var chk = requireMainAdminToken_(body);
  if (chk.error) return chk.error;
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var liveRows = Math.max(0, getSheet_().getLastRow() - 1);
    var label = currentSessionLabel_();
    var stamp = Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd HHmm');
    var copy = makeSpreadsheetCopy_('backup ' + label + ' ' + stamp);
    if (copyDataRows_(copy) !== liveRows) {
      try { DriveApp.getFileById(copy.getId()).setTrashed(true); } catch (e) { /* ignore */ }
      return jsonOut_({ success: false, error: 'बैकअप कॉपी मेल नहीं खाई — कुछ नहीं बदला। / The backup copy did not match; nothing was changed.' });
    }
    var liveFolder = getFolder_();
    var backups = liveFolder.getFoldersByName('backups');
    var folder = backups.hasNext() ? backups.next() : liveFolder.createFolder('backups');
    DriveApp.getFileById(copy.getId()).moveTo(folder);
    logAudit_(chk.auth.username, 'session_snapshot', 'session ' + label + ', ' + liveRows + ' records');
    return jsonOut_({ success: true, session: label, records: liveRows, name: copy.getName(), url: copy.getUrl() });
  } finally {
    lock.releaseLock();
  }
}

/**
 * POST { action: "adminSessionArchive", token, confirm: "RESET <archiveLabel>", archiveLabel, newLabel }
 * ("admin" account only) Closes the current session and starts a new one:
 *   1. makes a full copy of the spreadsheet (without admins / sessions tabs) and checks its row count
 *      against the live data tab — if that doesn't match, NOTHING is changed;
 *   2. archives the Drive files by renaming the live folder "<name> — archive <label>" (the copy goes
 *      inside it) and creating a fresh empty folder with the original name; DRIVE_FOLDER_ID is switched
 *      to the new folder. File IDs don't change, so the archive copy still points at its files;
 *   3. clears the live data rows (headers kept) and rebuilds the registration / examForm tabs;
 *   4. records the session in the `sessions` tab and the audit log, and sets SESSION_LABEL.
 * The admins tab, auditLog and sessions tab are kept. Take no submissions while this runs (it holds the lock).
 */
function handleAdminSessionArchive_(body) {
  var chk = requireMainAdminToken_(body);
  if (chk.error) return chk.error;
  var archiveLabel = cleanSessionLabel_(body.archiveLabel) || currentSessionLabel_();
  var newLabel = cleanSessionLabel_(body.newLabel) || nextSessionLabel_(archiveLabel);
  if (!newLabel) return jsonOut_({ success: false, error: 'नए सत्र का नाम दें। / Enter a name for the new session.' });
  if (String(body.confirm || '').trim() !== 'RESET ' + archiveLabel) {
    return jsonOut_({ success: false, error: 'पुष्टि वाक्य गलत है। / Confirmation text is wrong — nothing was changed.' });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var copy = null, dataCleared = false;
  try {
    var sheet = getSheet_();
    var liveRows = Math.max(0, sheet.getLastRow() - 1);

    // 1) full copy, verified before anything is touched
    copy = makeSpreadsheetCopy_('archive ' + archiveLabel);
    if (copyDataRows_(copy) !== liveRows) {
      try { DriveApp.getFileById(copy.getId()).setTrashed(true); } catch (e) { /* ignore */ }
      return jsonOut_({ success: false, error: 'आर्काइव कॉपी मेल नहीं खाई — कुछ नहीं बदला। / The archive copy did not match; nothing was changed.' });
    }

    // 2) archive the Drive files by swapping the folder
    var oldFolder = getFolder_();
    var parents = oldFolder.getParents();
    var parent = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
    var baseName = oldFolder.getName();
    oldFolder.setName(baseName + ' — archive ' + archiveLabel);
    var newFolder;
    try {
      newFolder = parent.createFolder(baseName);
    } catch (folderErr) {
      oldFolder.setName(baseName);
      throw folderErr;
    }
    PropertiesService.getScriptProperties().setProperty(DRIVE_FOLDER_ID_PROPERTY, newFolder.getId());
    DriveApp.getFileById(copy.getId()).moveTo(oldFolder);

    // 3) clear the live data (headers stay) and rebuild the status tabs
    if (liveRows > 0) sheet.getRange(2, 1, liveRows, sheet.getLastColumn()).clearContent();
    dataCleared = true;
    clearDeletedSheetSafe_();   // restore copies belong to the closed session (they stay in the archive copy)
    syncStatusSheetsSafe_();

    // 4) registry, label, audit
    var stamp = Utilities.formatDate(new Date(), TIMEZONE, 'dd-MM-yyyy HH:mm');
    getSessionsSheet_().appendRow([archiveLabel, stamp, chk.auth.username, liveRows, copy.getUrl(), oldFolder.getUrl(), newLabel]);
    PropertiesService.getScriptProperties().setProperty(SESSION_LABEL_PROPERTY, newLabel);
    logAudit_(chk.auth.username, 'session_reset', 'archived ' + archiveLabel + ' (' + liveRows + ' records); new session ' + newLabel);

    return jsonOut_({ success: true, archivedSession: archiveLabel, newSession: newLabel, records: liveRows,
                      archiveUrl: copy.getUrl(), archiveFolderUrl: oldFolder.getUrl(), newFolderUrl: newFolder.getUrl() });
  } catch (err) {
    logAudit_(chk.auth.username, 'session_reset_failed', String(err.message));
    var keptUrl = '';
    if (copy) {
      if (dataCleared) {
        keptUrl = copy.getUrl();   // the live rows are already cleared, so this copy is now the only record — keep it
      } else {
        try { DriveApp.getFileById(copy.getId()).setTrashed(true); } catch (e) { /* ignore */ }   // nothing was cleared: drop the unused copy
      }
    }
    return jsonOut_({ success: false, error: 'त्रुटि: ' + err.message + ' — please check the Sheet and Drive before retrying.',
                      archiveUrl: keptUrl });
  } finally {
    lock.releaseLock();
  }
}

// =================================================================
//        DELETED RECORDS: SAFETY COPY + ONE-CLICK RESTORE
// =================================================================
// Every record deleted from the dashboard is first copied, in full, into a hidden `deleted` tab
// (who/when/session + every column of the row). The dashboard's "हटाए गए" window lists them and can
// restore one: the row goes back into `data` and its files are taken out of the Drive trash.
// Restoring only works for the current session (the tab is cleared when a session is closed — the
// archive copy keeps its entries), and for the files only while they are still in the Drive trash (~30 days).
// If the safety copy can't be saved the delete is refused (REQUIRE_DELETE_BACKUP) so nothing is lost.
var DELETED_SHEET_NAME = 'deleted';
var REQUIRE_DELETE_BACKUP = true;
var DELETED_META_COLUMNS = ['deletedAt', 'deletedBy', 'session', 'restoredAt', 'restoredBy'];
var DELETED_LIST_LIMIT = 200;

/** The hidden `deleted` tab, created if needed; its header = meta columns + the data tab's columns (extended if the data tab gained columns). */
function getDeletedSheet_(dataHeaders) {
  var ss = SpreadsheetApp.openById(getSheetId_());
  var sheet = ss.getSheetByName(DELETED_SHEET_NAME);
  var wanted = DELETED_META_COLUMNS.concat(dataHeaders);
  if (!sheet) {
    sheet = ss.insertSheet(DELETED_SHEET_NAME);
    sheet.appendRow(wanted);
    sheet.setFrozenRows(1);
    try { sheet.hideSheet(); } catch (e) { /* hiding is cosmetic */ }
  } else {
    var lastCol = sheet.getLastColumn();
    var current = lastCol ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
    var missing = wanted.filter(function (h) { return current.indexOf(h) === -1; });
    if (missing.length) sheet.getRange(1, lastCol + 1, 1, missing.length).setValues([missing]);
  }
  return sheet;
}

/** Appends one deleted row (aligned to the deleted tab's header by column NAME). Throws on failure. */
function saveDeletedRow_(headers, rowValues, who) {
  var sh = getDeletedSheet_(headers);
  var cur = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var out = cur.map(function (h) {
    if (h === 'deletedAt') return Utilities.formatDate(new Date(), TIMEZONE, 'dd-MM-yyyy HH:mm:ss');
    if (h === 'deletedBy') return who || '';
    if (h === 'session') return currentSessionLabel_();
    if (h === 'restoredAt' || h === 'restoredBy') return '';
    var i = headers.indexOf(h);
    return i === -1 ? '' : rowValues[i];
  });
  sh.appendRow(out);
}

/** Empties the `deleted` tab's entries (header stays). Best-effort; used when a session is closed. */
function clearDeletedSheetSafe_() {
  try {
    var sh = SpreadsheetApp.openById(getSheetId_()).getSheetByName(DELETED_SHEET_NAME);
    var last = sh ? sh.getLastRow() : 0;
    if (sh && last > 1) sh.getRange(2, 1, last - 1, sh.getLastColumn()).clearContent();
  } catch (err) {
    Logger.log('Could not clear the deleted tab: ' + err.message);
  }
}

/** Takes the given files out of the Drive trash. Returns { restored, alreadyLive, missing }. Never throws. */
function untrashFiles_(ids) {
  var res = { restored: 0, alreadyLive: 0, missing: 0 };
  ids.forEach(function (id) {
    try {
      var f = DriveApp.getFileById(id);
      if (f.isTrashed()) { f.setTrashed(false); res.restored++; } else { res.alreadyLive++; }
    } catch (err) {
      res.missing++;
    }
  });
  return res;
}

/** POST { action: "adminDeletedList", token } — any admin account. Newest first, without sensitive columns. */
function handleAdminDeletedList_(body) {
  var auth = requireAdminToken_(body);
  if (!auth.valid) return jsonOut_({ success: false, error: auth.error || 'Unauthorized' });
  var sh = SpreadsheetApp.openById(getSheetId_()).getSheetByName(DELETED_SHEET_NAME);
  var entries = [], total = 0;
  if (sh && sh.getLastRow() > 1) {
    var v = sh.getDataRange().getValues(), h = v[0];
    function c(n) { return h.indexOf(n); }
    total = v.length - 1;
    for (var i = v.length - 1; i >= 1 && entries.length < DELETED_LIST_LIMIT; i--) {
      entries.push({
        applicationId: String(v[i][c('applicationId')]), studentName: String(v[i][c('studentName')] || ''), admClass: String(v[i][c('admClass')] || ''),
        deletedAt: String(v[i][c('deletedAt')] || ''), deletedBy: String(v[i][c('deletedBy')] || ''), session: String(v[i][c('session')] || ''),
        restoredAt: String(v[i][c('restoredAt')] || ''), restoredBy: String(v[i][c('restoredBy')] || '')
      });
    }
  }
  return jsonOut_({ success: true, entries: entries, total: total, canPurge: String(auth.username || '').toLowerCase() === 'admin' });
}

/**
 * POST { action: "adminDeletedRestore", token, applicationId } — any admin account (the same accounts that can delete).
 * Puts the deleted row back into `data` (same Application ID, every column as it was) and takes its files out of the
 * Drive trash. Refused if that Application ID, or the same Aadhaar, already exists in the live data.
 */
function handleAdminDeletedRestore_(body) {
  var auth = requireAdminToken_(body);
  if (!auth.valid) return jsonOut_({ success: false, error: auth.error || 'Unauthorized' });
  var appId = String(body.applicationId || '').trim();
  if (!appId) return jsonOut_({ success: false, error: 'Missing applicationId' });

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var dsheet = SpreadsheetApp.openById(getSheetId_()).getSheetByName(DELETED_SHEET_NAME);
    if (!dsheet || dsheet.getLastRow() < 2) return jsonOut_({ success: false, error: 'हटाए गए रिकॉर्ड की सूची खाली है। / Nothing to restore.' });
    var dv = dsheet.getDataRange().getValues(), dh = dv[0];
    var idCol = dh.indexOf('applicationId'), restoredAtCol = dh.indexOf('restoredAt'), restoredByCol = dh.indexOf('restoredBy');
    var entry = -1;
    for (var i = dv.length - 1; i >= 1; i--) {
      if (String(dv[i][idCol]).trim() === appId && !String(dv[i][restoredAtCol] || '').trim()) { entry = i; break; }
    }
    if (entry === -1) return jsonOut_({ success: false, error: 'यह रिकॉर्ड नहीं मिला या पहले ही वापस लाया जा चुका है। / Not found, or already restored.' });

    var sheet = getSheet_();
    var data = sheet.getDataRange().getValues(), headers = data[0];
    var appIdIdx = headers.indexOf('applicationId'), aadharIdx = headers.indexOf('aadhar');
    var wantAadhar = String(dv[entry][dh.indexOf('aadhar')] || '').replace(/\D/g, '');
    for (var r = 1; r < data.length; r++) {
      if (String(data[r][appIdIdx]).trim() === appId) {
        return jsonOut_({ success: false, error: 'यह Application ID अभी सूची में मौजूद है। / This Application ID already exists.' });
      }
      if (wantAadhar && aadharIdx !== -1 && String(data[r][aadharIdx] || '').replace(/\D/g, '') === wantAadhar) {
        return jsonOut_({ success: false, error: 'इसी आधार से आवेदन पहले से मौजूद है (Application ID: ' + data[r][appIdIdx] + ')। पहले उसे हटाएँ या वही रखें। / An application with the same Aadhaar already exists (' + data[r][appIdIdx] + ').' });
      }
    }

    // rebuild the row in the CURRENT data columns, matched by column name
    var rowValues = headers.map(function (h) {
      var j = dh.indexOf(h);
      var v = j === -1 ? '' : dv[entry][j];
      return (v === undefined || v === null) ? '' : v;
    });
    sheet.appendRow(rowValues);
    var dobIdx = headers.indexOf('dob');
    if (dobIdx !== -1) sheet.getRange(sheet.getLastRow(), dobIdx + 1).setNumberFormat('@').setValue(formatDateDMY_(rowValues[dobIdx]));

    var fileRes = untrashFiles_(fileIdsOfRow_(rowValues, headers));
    var stamp = Utilities.formatDate(new Date(), TIMEZONE, 'dd-MM-yyyy HH:mm:ss');
    dsheet.getRange(entry + 1, restoredAtCol + 1).setValue(stamp);
    dsheet.getRange(entry + 1, restoredByCol + 1).setValue(auth.username);
    syncStatusSheetsSafe_();
    logAudit_(auth.username, 'restore_record', 'applicationId ' + appId + ' (files: ' + fileRes.restored + ' taken out of the trash, ' + fileRes.alreadyLive + ' already in place, ' + fileRes.missing + ' gone)');
    return jsonOut_({ success: true, applicationId: appId, studentName: String(rowValues[headers.indexOf('studentName')] || ''),
                      filesRestored: fileRes.restored, filesAlreadyLive: fileRes.alreadyLive, filesMissing: fileRes.missing });
  } finally {
    lock.releaseLock();
  }
}

/**
 * POST { action: "adminDeletedPurge", token, applicationId } — "admin" account only.
 * Removes that record's copy from the `deleted` tab for good (privacy). The files, if still in the Drive
 * trash, stay there until Google empties it. After this the record can no longer be restored from the dashboard.
 */
function handleAdminDeletedPurge_(body) {
  var chk = requireMainAdminToken_(body);
  if (chk.error) return chk.error;
  var appId = String(body.applicationId || '').trim();
  if (!appId) return jsonOut_({ success: false, error: 'Missing applicationId' });
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var dsheet = SpreadsheetApp.openById(getSheetId_()).getSheetByName(DELETED_SHEET_NAME);
    if (!dsheet || dsheet.getLastRow() < 2) return jsonOut_({ success: false, error: 'Nothing to remove.' });
    var dv = dsheet.getDataRange().getValues(), idCol = dv[0].indexOf('applicationId');
    var removed = 0;
    for (var i = dv.length - 1; i >= 1; i--) {
      if (String(dv[i][idCol]).trim() === appId) { dsheet.deleteRow(i + 1); removed++; }
    }
    if (!removed) return jsonOut_({ success: false, error: 'Not found.' });
    logAudit_(chk.auth.username, 'purge_deleted', 'applicationId ' + appId + ' (' + removed + ' copy/copies removed)');
    return jsonOut_({ success: true, removed: removed });
  } finally {
    lock.releaseLock();
  }
}

// ---------------------- GET: search lookup ----------------------
function doGet(e) {
  try {
    var action = e.parameter.action;

    if (action === 'search') {
      var cls = String(e.parameter.class || '').trim();
      var type = String(e.parameter.type || 'appId').trim();
      var value = String(e.parameter.value || '').trim().toLowerCase();
      var dobQuery = formatDateDMY_(e.parameter.dob || '');

      if (!value) return jsonOut_({ found: false, error: 'Missing search value' });
      if (!dobQuery) return jsonOut_({ found: false, error: 'जन्म तिथि (DOB) आवश्यक है' });

      var rateKey = (cls + '|' + type + '|' + value).toLowerCase();
      if (!checkSearchRateLimit_(rateKey)) {
        return jsonOut_({ found: false, error: 'बहुत अधिक प्रयास। कृपया ' + SEARCH_WINDOW_MINUTES + ' मिनट बाद पुनः प्रयास करें।' });
      }

      var data = getSheet_().getDataRange().getValues();
      var headers = data[0];
      var classIdx = headers.indexOf('admClass');
      var appIdIdx = headers.indexOf('applicationId');
      var penIdx = headers.indexOf('pen');
      var dobIdx = headers.indexOf('dob');
      var sheetTz = SpreadsheetApp.openById(getSheetId_()).getSpreadsheetTimeZone();
      var clsNorm = normalizeClass_(cls);

      for (var i = data.length - 1; i >= 1; i--) {
        var row = data[i];
        // Format-insensitive class / DOB comparison (see normalizeClass_ / dobCandidates_)
        var classMatch = normalizeClass_(row[classIdx]) === clsNorm;
        var keyMatch = type === 'appId'
          ? String(row[appIdIdx]).trim().toLowerCase() === value
          : String(row[penIdx]).trim().toLowerCase() === value;
        var dobMatch = dobCandidates_(row[dobIdx], sheetTz).indexOf(dobQuery) !== -1;

        if (classMatch && keyMatch && dobMatch) {
          var record = {};
          headers.forEach(function (h, idx) {
            record[h] = (h === 'dob') ? formatDateDMY_(row[idx]) : row[idx];
          });
          // Unauthenticated callers only ever get a masked preview + a
          // short-lived token to fetch the full record via searchReveal.
          return jsonOut_({
            found: true,
            preview: maskRecordForPreview_(record),
            revealToken: issueRevealToken_(record.applicationId)
          });
        }
      }
      return jsonOut_({ found: false });
    }

    return jsonOut_({ ok: true, message: 'Admission API running.' });
  } catch (err) {
    return jsonOut_({ error: err.message });
  }
}
