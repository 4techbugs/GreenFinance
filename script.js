// Green Finance data keys
const K = {
  p: "la_prefix",
  e: "la_exec",
  c: "la_customers",
  a: "la_apps",
  r: "la_reject",
  m: "la_merged",
  w: "la_wallet",
  h: "la_history",
  profiles: "gf_profiles",
  loans: "la_add_loans",
  transactions: "la_transactions"
};

const $ = s => document.querySelector(s);
const all = s => [...document.querySelectorAll(s)];

// The app keeps its data in browser memory so it works without any database backend.
const APP_DATA = Object.create(null);
const DB_KEYS = [
  "la_prefix","la_exec","la_customers","la_apps","la_reject",
  "la_merged","la_wallet","la_history","gf_profiles","la_add_loans"
];
let DB_ONLINE = false;
let profilesLoadedFromServer = false;
const SYNC_QUEUE = Object.create(null);

const hasData = k => Object.prototype.hasOwnProperty.call(APP_DATA, k);
const get = k => hasData(k) ? APP_DATA[k] : [];

function normalizeExecutiveRow(row = {}) {
  const id = row.id ?? row.executive_code ?? row.executive_id ?? row.code ?? "";
  const joining = row.joining ?? row.joining_date;
  const status = row.status === "Acitve" ? "Active" : (row.status || "Active");

  return {
    id: String(id ?? ""),
    executive_id: row.executive_id ?? null,
    executive_code: String(row.executive_code ?? id ?? ""),
    name: row.name ?? row.full_name ?? "",
    phone: row.phone ?? row.phone_number ?? "",
    email: row.email ?? row.email_address ?? "",
    username: row.username ?? "",
    password: row.password ?? row.password_value ?? "",
    joining: joining ? new Date(joining).toISOString().slice(0, 10) : "",
    status,
    role: String(row.role ?? row.Role ?? "Executive").trim() || "Executive",
    last_login_time: row.last_login_time ?? null,
    last_login_device: row.last_login_device ?? null,
    last_login_ip: row.last_login_ip ?? null,
    photo: row.photo ?? row.self_image ?? row.photo_data ?? null
  };
}

function normalizeExecutiveList(list = []) {
  return Array.isArray(list) ? list.map(normalizeExecutiveRow) : [];
}

function parseProfileValue(value) {
  let parsed = value;
  for (let i = 0; i < 2 && typeof parsed === "string"; i += 1) {
    try {
      parsed = JSON.parse(parsed);
    } catch (error) {
      break;
    }
  }
  return parsed;
}

function normalizeProfileContacts(value) {
  const parsed = parseProfileValue(value);
  const contacts = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.contacts) ? parsed.contacts : []);
  return contacts.filter(contact => contact && typeof contact === "object").map(contact => ({
    ...contact,
    name: contact.name ?? contact.contact_name ?? contact.full_name ?? "",
    relation: contact.relation ?? contact.relationship ?? "",
    phone: contact.phone ?? contact.phone_number ?? contact.contact_number ?? ""
  }));
}

function normalizeProfileList(list = []) {
  if (!Array.isArray(list)) return [];
  return list.map(item => ({
    ...item,
    id: String(item.id ?? item.profile_id ?? ""),
dateOfBirth: item.dateOfBirth ?? item.date_of_birth ?? item.dob ?? "",
    routeName: item.routeName ?? item.route_name ?? "",
    workPlace: item.workPlace ?? item.work_place ?? "",
    officePhone: item.officePhone ?? item.office_phone ?? "",
    aadhaarProof: parseProfileValue(item.aadhaarProof ?? item.aadhaar_proof ?? null),
    panProof: parseProfileValue(item.panProof ?? item.pan_proof ?? null),
    selfImage: parseProfileValue(item.selfImage ?? item.self_image ?? null),
    otherDocument: parseProfileValue(item.otherDocument ?? item.other_document ?? null),
    otherContacts: normalizeProfileContacts(item.otherContacts ?? item.other_contacts ?? [])
  }));
}

function calculateAge(dateOfBirth) {
  if (!dateOfBirth) return "";
  const [year, month, day] = String(dateOfBirth).slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return "";
  const today = new Date();
  let age = today.getFullYear() - year;
  if (today.getMonth() + 1 < month || (today.getMonth() + 1 === month && today.getDate() < day)) age -= 1;
  return age >= 0 ? age : "";
}

function normalizeProfileId(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const match = raw.match(/(\d+)$/);
  return match ? match[1] : raw;
}

function findProfileById(id) {
  const target = normalizeProfileId(id);
  return (get(K.profiles) || []).find(profile => normalizeProfileId(profile?.id) === target);
}

function resolveProfileObject(value) {
  if (!value) return null;
  if (typeof value === "object") {
    if (value.id || value.profile_id || value.profileId || value.name) {
      return { ...value, id: String(value.id ?? value.profile_id ?? value.profileId ?? ""), name: value.name || "" };
    }
    return null;
  }

  const raw = String(value).trim();
  if (!raw) return null;
  const profile = findProfileById(raw);
  return profile ? profileSummary(profile) : { id: raw, name: raw };
}

function hydrateLoanApplicantNames() {
  const loans = get(K.loans) || [];
  if (!Array.isArray(loans)) return;
  const hydrated = loans.map(loan => ({
    ...loan,
    applicant: resolveProfileObject(loan.applicant),
    guarantor1: resolveProfileObject(loan.guarantor1),
    guarantor2: resolveProfileObject(loan.guarantor2)
  }));
  put(K.loans, hydrated);
}

function replaceProfileById(id, profile) {
  const target = normalizeProfileId(id);
  return (get(K.profiles) || []).map(item => normalizeProfileId(item?.id) === target ? profile : item);
}

function normalizeLoanList(list = []) {
  if (!Array.isArray(list)) return [];
  return list.map(item => ({
    ...item,
    id: item.id ?? item.loan_id ?? "",
    applicant: resolveProfileObject(item.applicant ?? item.applicant_id ?? item.profile_id ?? item.profileId ?? null),
    guarantor1: resolveProfileObject(item.guarantor1 ?? item.guarantor_1 ?? null),
    guarantor2: resolveProfileObject(item.guarantor2 ?? item.guarantor_2 ?? null),
    prefixLoanId: item.prefixLoanId ?? item.prefix_loan_id ?? "",
    loanType: item.loanType ?? item.loan_type ?? "",
    loanAmount: Number(item.loanAmount ?? item.loan_amount ?? 0),
    fileCharge: Number(item.fileCharge ?? item.file_charge ?? 0),
    disbursementMode: item.disbursementMode ?? item.disbursement_mode ?? "",
    disbursementAccountId: item.disbursementAccountId ?? item.disbursement_account_id ?? "",
    repayAmount: Number(item.repayAmount ?? item.repay_amount ?? 0),
    tenure: Number(item.tenure ?? 0),
    emi: Number(item.emi ?? 0),
    startDate: item.startDate ?? item.start_date ?? "",
    endDate: item.endDate ?? item.end_date ?? "",
    executive: item.executive ?? "",
    assignedExecutiveId: item.assignedExecutiveId ?? item.assigned_executive_id ?? null,
    executive2Id: item.executive2Id ?? item.executive_2_id ?? null,
    executive3Id: item.executive3Id ?? item.executive_3_id ?? null,
    status: item.status ?? item.loan_status ?? "Active",
    savedAt: item.savedAt ?? item.saved_at ?? null
  }));
}

function normalizePrefixList(list = []) {
  if (!Array.isArray(list)) return [];
  return list.map(item => ({
    id: Number(item.id ?? 0),
    planName: item.planName ?? item.plan_name ?? item.name ?? item.type ?? item.loan_type ?? "",
    frequency: String(item.frequency ?? "daily").toLowerCase(),
    customDays: Number(item.customDays ?? item.custom_days ?? 0) || null,
    type: item.type ?? item.loan_type ?? "",
    amount: Number(item.amount ?? item.loan_amount ?? 0),
    repay: Number(item.repay ?? item.repay_amount ?? 0),
    emi: Number(item.emi ?? 0),
    tenure: Number(item.tenure ?? 0)
  })).filter(x => x.id > 0);
}

async function refreshPrefixLoansFromServer() {
  const response = await apiFetch('/api/prefix-loans');
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Loan Plan fetch failed');
  const payload = await response.json();
  const rows = normalizePrefixList(payload.data || []);
  APP_DATA[K.p] = rows;
  return rows;
}

async function savePrefixLoanToServer(loan, id = '') {
  const response = await apiFetch(id ? `/api/prefix-loans/${encodeURIComponent(id)}` : '/api/prefix-loans', {
    method: id ? 'PUT' : 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({...loan, legacyId: id || loan.legacyId || ''})
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Unable to save Loan Plan');
  return normalizePrefixList([payload.prefixLoan])[0];
}

async function deletePrefixLoan(id) {
  if (!confirm('Delete this Loan Plan?')) return;
  try {
    if (DB_ONLINE) {
      const response = await apiFetch(`/api/prefix-loans/${encodeURIComponent(id)}`, {method:'DELETE'});
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Unable to delete Loan Plan');
    }
    put(K.p, get(K.p).filter(x => String(x.id) !== String(id)));
    render('prefix');
    toast('Loan Plan deleted');
  } catch (error) {
    console.error(error);
    toast(error.message || 'Unable to delete Loan Plan');
  }
}

function put(k, v) {
  APP_DATA[k] = v;
}

function syncDataSet() {
  return Promise.resolve();
}

async function syncProfileFiles() {
  return;
}

async function refreshProfilesFromServer() {
  try {
    const response = await apiFetch("/api/profiles");
    if (!response.ok) {
      throw new Error("Profile fetch failed");
    }

    const payload = await response.json().catch(() => ({}));
    const source = Array.isArray(payload) ? payload : (Array.isArray(payload.data) ? payload.data : (Array.isArray(payload.rows) ? payload.rows : []));
    const rows = normalizeProfileList(source);
    APP_DATA[K.profiles] = rows;
    profilesLoadedFromServer = true;
    hydrateLoanApplicantNames();
    return rows;
  } catch (error) {
    console.warn("Unable to refresh profiles from SQL Server", error);
    return get(K.profiles) || [];
  }
}

async function bootstrapDatabase() {
  try {
    const response = await apiFetch("/api/bootstrap");
    if (!response.ok) {
      throw new Error("Database bootstrap failed");
    }

    const data = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("The database returned an invalid finance data response.");
    }
    window.__walletBalancesAvailable = Object.prototype.hasOwnProperty.call(data, K.w) && data[K.w] !== null && typeof data[K.w] === "object";
    window.__loanDataAvailable = Array.isArray(data[K.loans]);
    DB_ONLINE = true;

    for (const key of DB_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(data, key)) continue;

      if (key === "la_exec") {
        APP_DATA[key] = normalizeExecutiveList(data[key]);
      } else if (key === "gf_profiles") {
        APP_DATA[key] = normalizeProfileList(data[key]);
      } else if (key === "la_add_loans") {
        APP_DATA[key] = normalizeLoanList(data[key]);
      } else {
        APP_DATA[key] = data[key];
      }
    }
    if (!window.__loanDataAvailable) put(K.loans, []);
    else if (!Array.isArray(APP_DATA[K.loans])) APP_DATA[K.loans] = [];
    profilesLoadedFromServer = Object.prototype.hasOwnProperty.call(data, "gf_profiles");
    if (profilesLoadedFromServer) hydrateLoanApplicantNames();

    if (!hasData(K.p)) {
      APP_DATA[K.p] = [];
      const legacyPrefixes = [["PL001", "Personal Loan", 2000, 2500, 250, 100], ["PL002", "Home Loan", 50000, 60000, 3000, 120], ["PL003", "Car Loan", 50000, 60000, 3000, 120]];
      if (DB_ONLINE) {
        try {
          for (const x of legacyPrefixes) {
            const saved = await savePrefixLoanToServer({planName:x[1],type:x[1], amount:x[2], repay:x[3], emi:x[4], tenure:x[5], legacyId:x[0]}, '');
            if (saved) APP_DATA[K.p].push(saved);
          }
        } catch (e) {
          console.warn('Loan Plan SQL seed skipped:', e.message);
        }
      }
    } else if (DB_ONLINE) {
      APP_DATA[K.p] = normalizePrefixList(APP_DATA[K.p]);
    }
    // Never inject demo executives when SQL is online. Existing dbo.executives is authoritative.
    // A blank list is valid if the existing table currently has no rows.
    if (!hasData(K.e)) put(K.e, DB_ONLINE ? [] : []);
    if (!hasData(K.c)) put(K.c, []);
    if (!hasData(K.a)) put(K.a, []);
    if (!hasData(K.r)) put(K.r, []);
    if (!hasData(K.m)) put(K.m, []);
    if (!hasData(K.loans)) put(K.loans, []);
    if (!hasData(K.profiles) || !Array.isArray(get(K.profiles))) put(K.profiles, []);
    if (!hasData(K.w)) put(K.w, {});
    if (!hasData(K.h)) put(K.h, []);
    if (!hasData(K.transactions)) put(K.transactions, []);

    console.log("Green Finance connected to SQL Server");
    return true;
  } catch (error) {
    DB_ONLINE = false;
    console.error("Database load failed", error);
    toast("Database connection failed. Check SQL Server.");
    return false;
  }
}

async function refreshWalletBalances() {
  try {
    const response = await apiFetch("/api/bootstrap");
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data || typeof data.la_wallet !== "object" || Array.isArray(data.la_wallet)) {
      throw new Error(data.error || "Wallet refresh failed.");
    }
    APP_DATA[K.w] = data.la_wallet;
    window.__walletBalancesAvailable = true;
    return true;
  } catch (error) {
    console.warn("Unable to refresh wallet balances", error);
    return false;
  }
}

function showDatabaseLoadingState() {
  const appRoot = document.getElementById("app");
  if (!appRoot) return;
  appRoot.innerHTML = `<section class="database-load-state" role="status" aria-live="polite"><span class="database-spinner" aria-hidden="true"></span><div><b>Loading finance data</b><small>Connecting to the database and checking balances...</small></div></section>`;
}

function showDatabaseUnavailableState() {
  const appRoot = document.getElementById("app");
  if (!appRoot) return;
  appRoot.innerHTML = `<section class="database-load-state database-load-error" role="alert"><div class="database-load-icon">!</div><div><b>Finance data could not be loaded</b><small>Totals are hidden until the database responds, so outdated amounts are not shown.</small><button type="button" class="btn primary" onclick="retryDatabaseLoad()">Retry connection</button></div></section>`;
}

async function retryDatabaseLoad() {
  showDatabaseLoadingState();
  const loaded = await bootstrapDatabase();
  if (!loaded) return showDatabaseUnavailableState();
  applyRolePermissions();
  render(history.state?.loanPortalPage || "dashboard", true);
}
// Legacy IndexedDB helpers are retained only for backward compatibility.
// New uploads are stored in dbo.profiles document columns through /api/profiles.
const PROFILE_DB = "green_finance_profile_files";
const PROFILE_STORE = "files";
function openProfileDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PROFILE_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(PROFILE_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function saveProfileFile(key, file) {
  if (!hasSelectedFile(file)) return null;
  const db = await openProfileDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PROFILE_STORE, "readwrite");
    tx.objectStore(PROFILE_STORE).put(file, key);
    tx.oncomplete = () => { db.close(); resolve(key); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
// Remove legacy byte arrays from old profile metadata, if present.
(function cleanupLegacyProfileBytes(){
  try {
    const arr = get(K.profiles);
    if (!Array.isArray(arr)) return;
    let changed = false;
    const cleaned = arr.map(p => {
      const q = {...p};
      ["aadhaarProof","panProof","selfImage"].forEach(k => {
        if (q[k] && Array.isArray(q[k].bytes)) {
          const {bytes, ...meta} = q[k];
          q[k] = meta;
          changed = true;
        }
      });
      return q;
    });
    if (changed) put(K.profiles, cleaned);
  } catch(e) { console.warn("Profile storage cleanup skipped", e); }
})();
const money = n => "₹" + (+n || 0).toLocaleString("en-IN");
function formatDateDMY(value) {
  if (!value) return "";
  const raw = String(value).trim();
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" });
}

const esc = s => String(s ?? "").replace(/[&<>"']/g, x => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[x]));
const badge = s => `<span class="badge ${s === "Active" || s === "Approved" ? "active" : s === "Merged" ? "merged" : s === "Rejected" ? "rejected" : s === "Pending" ? "pending" : "inactive"}">${s}</span>`;
const toast = s => { $("#toast").textContent = s; $("#toast").classList.add("show"); setTimeout(() => $("#toast").classList.remove("show"), 1800); };

const AUTH_KEY = "green_finance_exec_session";

function getSession() {
  try {
    const value = localStorage.getItem(AUTH_KEY);
    return value ? JSON.parse(value) : null;
  } catch (e) {
    return null;
  }
}

function setSession(user) {
  localStorage.setItem(AUTH_KEY, JSON.stringify(user));
}
function apiFetch(input, init = {}) {
  const session = getSession();
  const headers = new Headers(init.headers || {});
  if (session?.id) headers.set("x-executive-id", String(session.id));
  if (session?.username) headers.set("x-executive-username", String(session.username));
  return fetch(input, { ...init, headers });
}

function isAdminUser() {
  return ["admin", "superadmin"].includes(String(getSession()?.role || "").trim().toLowerCase());
}
function isSuperAdminUser() { return String(getSession()?.role || "").trim().toLowerCase() === "superadmin"; }
function isExecutiveUser() { return !isAdminUser() && !!getSession(); }
function applyRolePermissions() {
  const admin = isAdminUser();
  all('nav a').forEach(a => {
    const page = a.dataset.p;
    const hide = !admin && ['executives','prefix','closeinactive','pendingloans'].includes(page);
    a.style.display = hide ? 'none' : '';
  });
  const badgeEl = document.querySelector('header .admin');
  if (badgeEl) { const s=getSession(); badgeEl.innerHTML = `${admin ? (isSuperAdminUser() ? 'SA' : 'AD') : 'EX'} <b>${esc(s?.name || (isSuperAdminUser() ? 'Super Admin' : admin ? 'Admin' : 'Executive'))}</b>`; }
}



function clearSession() {
  localStorage.removeItem(AUTH_KEY);
}

async function loginWithExecutive(username, password) {
  const response = await apiFetch("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Login failed");
  }

  setSession(data.user);
  return data.user;
}

function showLoginScreen() {
  window.location.replace("/login");
  return;
  const app = document.getElementById("app");
  if (!app) return;

  app.innerHTML = `
    <div class="login-wrap">
      <div class="login-card">
        <div class="ey">Executive Login</div>
        <h2>Green Finance Portal</h2>
        <form id="executiveLoginForm" class="form">
          <div class="field">
            <label>Username</label>
            <input type="text" name="username" placeholder="Enter username" required>
          </div>
          <div class="field">
            <label>Password</label>
            <input type="password" name="password" placeholder="Enter password" required>
          </div>
          <button type="submit" class="btn primary" style="width:100%">Login</button>
        </form>
      </div>
    </div>
  `;

  document.getElementById("executiveLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const username = String(form.get("username") || "").trim();
    const password = String(form.get("password") || "");

    try {
      const user = await loginWithExecutive(username, password);
      toast(`Welcome ${user.name}`);
      applyRolePermissions();
      document.querySelector("aside").style.display = "";
      document.querySelector("main header").style.display = "";
      showDatabaseLoadingState();
      const loaded = await bootstrapDatabase();
      if (loaded) render(); else showDatabaseUnavailableState();
    } catch (error) {
      toast(error.message || "Invalid login");
    }
  });

  const side = document.querySelector("aside");
  const header = document.querySelector("main header");
  if (side) side.style.display = "none";
  if (header) header.style.display = "none";
}

function togglePasswordVisibility(id, button) {
  const input = document.getElementById(id);
  if (!input) return;
  input.type = input.type === "password" ? "text" : "password";
  if (button) button.textContent = input.type === "password" ? "👁" : "🙈";
}

function dateAdd(d, n) {
  let x = new Date(d);
  x.setDate(x.getDate() + n);
  return x.toISOString().slice(0, 10);
}

const types = ["Personal Loan", "Home Loan", "Car Loan", "Bike Loan", "Business Loan", "Education Loan", "Gold Loan", "Property Loan", "Vehicle Loan", "Agriculture Loan", "Medical Loan", "Wedding Loan", "Consumer Loan", "Other Loan"];

// Initial Setup & Seed Data
if (!hasData(K.p)) put(K.p, [["PL001", "Personal Loan", 2000, 2500, 250, 100], ["PL002", "Home Loan", 50000, 60000, 3000, 120], ["PL003", "Car Loan", 50000, 60000, 3000, 120]].map(x => ({ id: x[0], type: x[1], amount: x[2], repay: x[3], emi: x[4], tenure: x[5] })));
if (!hasData(K.e)) put(K.e, []);

const ex = get(K.e);
if (!hasData(K.c)) put(K.c, Array.from({ length: 5 }, (_, i) => ({ id: `C${String(i + 1).padStart(3, "0")}`, loanId: `LN-2026-${String(101 + i).padStart(5, "0")}`, name: ["Rahul Sharma", "Priya Mehta", "Vikram Malhotra", "Sneha Kapoor", "Arjun Patel"][i], executive: ex.length ? ex[i % ex.length].name : "", phone: `98${String(10000000 + i)}`, email: `customer${i + 1}@example.com`, age: 28 + i, aadhaar: `XXXX XXXX ${9000 + i}`, pan: `ABCDE${100 + i}F`, address: "New Delhi", occupation: "Businessman", guarantor: { name: "Demo Guarantor", age: 40, phone: "9710000000", email: "g@example.com", aadhaar: "XXXX XXXX 8000", pan: "BCDEF100G", address: "New Delhi", occupation: "Private Employee", relationship: "Brother" }, loanType: types[i], amount: 2000 * (i + 1), repay: 2500 * (i + 1), tenure: 100 + i * 10, emi: 250 * (i + 1), approval: "2026-08-10", firstEmi: "2026-08-11", lastEmi: "2026-11-18", status: "Active", remarks: "Maintained well." })));
if (!hasData(K.a)) put(K.a, []);
if (!hasData(K.r)) put(K.r, []);
if (!hasData(K.m)) put(K.m, []);
if (!hasData(K.loans)) put(K.loans, []);


if (!hasData(K.profiles)) {
  put(K.profiles, []);
}

// Initial Wallet & History Setup
if (!hasData(K.w)) {
  let wallet = {};
  get(K.e).forEach(e => wallet[e.name] = { collected: 5000, submitted: 2000 });
  put(K.w, wallet);
}
if (!hasData(K.h)) {
  put(K.h, []);
}

// Global Validation
function validatePhone(p) { return /^[6-9]\d{9}$/.test(p); }
function validatePAN(p) { return /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(p); }

// CSV Export Utility
function exportTableToCSV(filename, tableId) {
  if (!isAdminUser()) return toast("Export CSV is available to Admin and SuperAdmin only.");
  let rows = [];
  let table = document.getElementById(tableId);
  if(!table) return;
  for (let row of table.rows) {
    let cols = [...row.cells].map(c => `"${c.innerText.replace(/"/g, '""')}"`);
    rows.push(cols.join(","));
  }
  let csvContent = "data:text/csv;charset=utf-8," + rows.join("\n");
  let link = document.createElement("a");
  link.href = encodeURI(csvContent);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function downloadStoredFile(fileMeta, fallbackName = "document") {
  const dataUrl = fileMeta?.dataUrl;
  if (!dataUrl) return toast("Document data is not available.");
  try {
    const comma = dataUrl.indexOf(",");
    if (comma < 0) throw new Error("Invalid document data.");
    const header = dataUrl.slice(0, comma), content = dataUrl.slice(comma + 1);
    const mime = header.match(/^data:([^;]+)/i)?.[1] || fileMeta.type || "application/octet-stream";
    const binary = /;base64/i.test(header) ? atob(content) : decodeURIComponent(content);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileMeta.name || fallbackName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    console.error(error);
    toast("Unable to download this document.");
  }
}
async function downloadProfileProof(profileId, key, fileIndex = 0) {
  const profile = findProfileById(profileId);
  const storedProof = profile?.[key];
  const fileMeta = Array.isArray(storedProof) ? storedProof[fileIndex] : storedProof;
  const dataUrl = typeof fileMeta === "string" ? fileMeta : fileMeta?.dataUrl;
  if (dataUrl) {
    downloadStoredFile(typeof fileMeta === "string" ? { dataUrl } : fileMeta, key === "aadhaarProof" ? "Aadhaar-Proof" : key === "selfImage" ? "Self-Image" : key === "otherDocument" ? "Other-Document" : "PAN-Proof");
    return;
  }
  if (!DB_ONLINE) return toast("Document data is not available.");

  try {
    const response = await apiFetch(`/api/profile-file/${encodeURIComponent(profileId)}/${encodeURIComponent(key)}`);
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "Unable to download profile document.");
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = fileMeta?.name || (key === "aadhaarProof" ? "Aadhaar-Proof" : key === "selfImage" ? "Self-Image" : key === "otherDocument" ? "Other-Document" : "PAN-Proof");
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    console.error(error);
    toast(error.message || "Unable to download profile document.");
  }
}

// UI Helpers
function head(title, sub, button = "") { return `<div class="head"><div><div class="ey">${sub}</div><h1>${title}</h1></div>${button}</div>`; }
function tableCard(title, headers, rows, id) {
  const tableClass = id === "et" ? " executive-table-wrap" : "";
  const exportButton = isAdminUser() ? `<button class="btn secondary" onclick="exportTableToCSV('${id}.csv','${id}')" style="margin-right:8px;">Export CSV</button>` : "";
  return `<div class="card"><div class="toolbar"><b>${title}</b><div>${exportButton}<input class="find" data-table="${id}" placeholder="Search..."></div></div><div class="table${tableClass}"><table id="${id}"><thead><tr>${headers.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function field(l, n, v = "", t = "text", full = false) { return `<div class="field ${full ? "full" : ""}"><label>${l}</label>${t === "text" && full ? `<textarea name="${n}">${esc(v)}</textarea>` : `<input type="${t}" name="${n}" value="${esc(v)}" required>`}${t === "date" ? `<small class="date-format-hint">DD/MM/YYYY</small>` : ""}</div>`; }
function num(l, n, v) { return field(l, n, v || 0, "number"); }
function sel(l, n, a, v) { return `<div class="field"><label>${l}</label><select name="${n}">${a.map(z => `<option ${z === v ? "selected" : ""}>${z}</option>`).join("")}</select></div>`; }
function person(p, x, g = false) { return [["Full Name", "name"], ["Age", "age"], ["Phone Number", "phone"], ["Email", "email"], ["Aadhaar Number", "aadhaar"], ["PAN Number", "pan"], ["Address", "address"], ["Occupation", "occupation"], ...(g ? [["Relationship with Customer", "relationship"]] : [])].map(([l, n]) => field(l, p + n, x[n] || "")).join(""); }

function formFields(x = {}, g = {}, id) {
  let exs = get(K.e).filter(e => String(e.status || 'Active').toLowerCase() === 'active' && !['NRE', 'FAMILY'].includes(String(e.role || '').trim().toUpperCase())).map(e => `<option ${e.name === x.executive ? "selected" : ""}>${esc(e.name)}</option>`).join("");
  return `<form id="customerForm" class="form"><div class="grid"><div class="title">Loan Details</div>${field("Loan ID", "loanId", x.loanId || "")}${field("Customer Name", "name", x.name || "")}${sel("Loan Type", "loanType", types, x.loanType)}${num("Given Amount", "amount", x.amount)}${num("Repay Amount", "repay", x.repay)}${num("Tenure (Days)", "tenure", x.tenure)}${num("EMI", "emi", x.emi)}${field("Loan Approval Date", "approval", x.approval || "", "date")}${field("First EMI Date", "firstEmi", x.firstEmi || "", "date")}${field("Last EMI Date", "lastEmi", x.lastEmi || "", "date")}${sel("Loan Status", "status", ["Active", "Inactive", "Merged"], x.status)}<div class="field"><label>Assigned Executive</label><select name="executive"><option>Select Executive</option>${exs}</select></div>${field("Remarks", "remarks", x.remarks || "", "text", true)}<div class="title">Customer Details</div>${person("customer", x)}<div class="title">Guarantor Details</div>${person("guarantor", g, true)}</div><div class="formfoot"><button type="button" class="btn secondary close">Cancel</button><button class="btn primary">Save Customer</button></div></form>`;
}


// ==================== Customers ====================
const profileRelations = ["Father","Mother","Brother","Sister","Spouse","Son","Daughter","Friend","Relative","Other"];

function profileField(label, name, value="", type="text", required=true, extra="") {
  return `<div class="field"><label>${label}${required ? " *" : ""}</label>
    <input type="${type}" name="${name}" value="${esc(value)}" ${required ? "required" : ""} ${extra}>${type === "date" ? `<small class="date-format-hint">DD/MM/YYYY</small>` : ""}</div>`;
}

function profileContactRows(contacts=[]) {
  return contacts.map((c, i) => `
    <div class="other-contact-row" data-contact-index="${i}">
      <div class="field"><label>Name</label><input name="oc_name" value="${esc(c.name)}" required></div>
      <div class="field"><label>Relation</label><select name="oc_relation" required>${profileRelations.map(r => `<option ${r===c.relation?"selected":""}>${r}</option>`).join("")}</select></div>
      <div class="field"><label>Contact Number</label><input name="oc_phone" inputmode="numeric" maxlength="10" value="${esc(c.phone)}" required></div>
      <button type="button" class="other-delete" title="Delete contact" aria-label="Delete contact">×</button>
    </div>`).join("");
}

function profileDrawer(id="") {
  const profiles = get(K.profiles);
  const x = id ? findProfileById(id) : {otherContacts:[]};
  if (id && !x) return;
  const contacts = Array.isArray(x.otherContacts) ? x.otherContacts : [];
  const proofLabel = f => Array.isArray(f) ? f.map(item => esc(item.name)).join(", ") : f ? `${esc(f.name)} (${Math.round((f.size||0)/1024)} KB)` : "No file uploaded";

  // Same centered popup/modal pattern as Add Customer.
  modal(`<div class="mhead"><div><div class="ey">Customers</div><h2>${id ? "Edit Customer" : "Add Customer"}</h2></div><button type="button" class="close">×</button></div>
    <form id="profileForm" class="profile-form">
      <div class="profile-section">
        <div class="profile-section-title">Personal Details</div>
        <div class="grid">
          ${profileField("Name","name",x.name||"")}
          ${profileField("Date of Birth","dateOfBirth",x.dateOfBirth ? String(x.dateOfBirth).slice(0,10) : "","date",true,`max="${new Date().toISOString().slice(0,10)}"`)}
          ${profileField("Age","age",calculateAge(x.dateOfBirth),"number",false,'readonly aria-readonly="true" placeholder="Calculated from Date of Birth"')}
          ${profileField("Contact Number","phone",x.phone||"","tel",true,'inputmode="numeric" maxlength="10"')}
          ${profileField("Email","email",x.email||"","email",false)}
          ${profileField("Address","address",x.address||"","text",true)}
          ${profileField("Area / Route","routeName",x.routeName||"","text",false,'placeholder="e.g. Ashok Nagar / Route 1"')}

          ${profileField("Work","work",x.work||"","text",false)}
          ${profileField("Work Place","workPlace",x.workPlace||"","text",false)}
          ${profileField("Office Contact Number","officePhone",x.officePhone||"","tel",false,'inputmode="numeric" maxlength="10"')}
          ${profileField("Aadhaar No.","aadhaar",x.aadhaar||"","text",true,'inputmode="numeric" maxlength="12"')}
          ${profileField("PAN No.","pan",x.pan||"","text",false,'maxlength="10" style="text-transform:uppercase"')}
          <div class="field"><label>Aadhaar Proof (Front and Back)</label><input type="file" name="aadhaarProof" accept="image/*" multiple><small class="file-help">Select up to 2 images (front and back) • Maximum 1 MB${x.aadhaarProof ? ` • Existing: ${proofLabel(x.aadhaarProof)}` : ""}</small></div>
          <div class="field"><label>Other Document</label><input type="file" name="otherDocument" accept="image/*,.doc,.docx,.pdf"><small class="file-help">Optional � Maximum 1 MB${x.otherDocument ? ` � Existing: ${proofLabel(x.otherDocument)}` : ""} � Stored in SQL Server</small></div><div class="field"><label>PAN Proof (Optional)</label><input type="file" name="panProof" accept="image/*,.doc,.docx,.pdf"><small class="file-help">Image, DOC/DOCX or PDF • Maximum 1 MB${x.panProof ? ` • Existing: ${proofLabel(x.panProof)}` : ""}</small></div>
          <div class="field"><label>Self Image</label><input type="file" name="selfImage" accept="image/*">${x.selfImage?.dataUrl ? `<img id="profileSelfImagePreview" class="profile-self-image edit-self-image" src="${esc(x.selfImage.dataUrl)}" alt="Existing Self Image">` : `<div id="profileSelfImagePreview" class="profile-image-empty">No image uploaded</div>`}<small class="file-help">Image only • Maximum 1 MB • Stored in SQL Server${x.selfImage ? ` • Existing image: ${esc(x.selfImage.name||"uploaded")}` : ""}</small></div>
        </div>
      </div>

      <div class="profile-section">
        <div class="other-contact-head">
          <div>
            <div class="profile-section-title">Other Contact</div>
            <p>Add family or alternate contacts when required.</p>
          </div>
          <button type="button" class="btn secondary" id="addOtherContact">＋ Add Other Contact</button>
        </div>
        <div id="otherContactsList">${profileContactRows(contacts)}</div>
        <div id="contactLimitMsg" class="contact-limit-msg" ${contacts.length >= 10 ? "" : "hidden"}>Maximum 10 contacts allowed.</div>
      </div>

      <div class="formfoot profile-formfoot">
        <button type="button" class="btn secondary close">Cancel</button>

        <button type="submit" class="btn primary">${id ? "Update Profile" : "Save Profile"}</button>
      </div>

      </form>`);

  bindProfileDrawer(id, contacts.length);
}

function profileContactRow() {
  return `<div class="other-contact-row">
    <div class="field"><label>Name</label><input name="oc_name" required></div>
    <div class="field"><label>Relation</label><select name="oc_relation" required>${profileRelations.map(r => `<option>${r}</option>`).join("")}</select></div>
    <div class="field"><label>Contact Number</label><input name="oc_phone" inputmode="numeric" maxlength="10" required></div>
    <button type="button" class="other-delete" title="Delete contact" aria-label="Delete contact">×</button>
  </div>`;
}

function validateAadhaar(v) { return !v || /^\d{12}$/.test(v); }
function validateEmail(v) { return !v || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v); }

function hasSelectedFile(file) {
  return !!(file && typeof file.size === "number" && file.size > 0 && file.name);
}

function fileToBytes(file) {
  return new Promise((resolve, reject) => {
    if (!hasSelectedFile(file)) return resolve(null);
    const reader = new FileReader();
    reader.onload = () => resolve(Array.from(new Uint8Array(reader.result)));
    reader.onerror = () => reject(reader.error || new Error("Unable to read file"));
    reader.readAsArrayBuffer(file);
  });
}

function fileMeta(file, key) {
  return file ? {name:file.name, type:file.type || "application/octet-stream", size:file.size, key} : null;
}

function fileMetaWithData(file, key) {
  return new Promise((resolve, reject) => {
    if (!hasSelectedFile(file)) return resolve(null);
    const reader = new FileReader();
    reader.onload = () => resolve({
      name: file.name,
      type: file.type || "application/octet-stream",
      size: file.size,
      key: key || null,
      dataUrl: String(reader.result || "")
    });
    reader.onerror = () => reject(reader.error || new Error("Unable to read file"));
    reader.readAsDataURL(file);
  });
}

function validateUpload(file, label, imageOnly=false) {
  // Empty File objects are returned when no new file is selected (important while editing).
  if (!hasSelectedFile(file)) return true;

  if (file.size > 1024 * 1024) {
    toast(`${label} must be under 1 MB.`);
    return false;
  }

  const ext = (String(file.name || "").split(".").pop() || "").toLowerCase();
  const type = String(file.type || "").toLowerCase();
  const imageExts = ["jpg", "jpeg", "png", "gif", "webp", "bmp", "jfif", "heic", "heif"];
  const isImageByType = type.startsWith("image/");
  const isImageByExtension = imageExts.includes(ext);

  // Some Windows browsers return an empty/incorrect MIME type for JPG/JPEG files.
  // Therefore validate Self Image by MIME type OR a known image extension.
  if (imageOnly) {
    if (!isImageByType && !isImageByExtension) {
      toast(`${label} must be a valid image (JPG, JPEG, PNG, WEBP, GIF, BMP).`);
      return false;
    }
    return true;
  }

  const allowed = isImageByType || isImageByExtension || ["pdf", "doc", "docx"].includes(ext);
  if (!allowed) {
    toast(`${label} must be an image, DOC/DOCX or PDF.`);
    return false;
  }
  return true;
}

function nextProfileId(profiles = get(K.profiles) || []) {
  let maxNo = 0;
  for (const profile of profiles) {
    const match = String(profile?.id || "").match(/(\d+)$/);
    if (match) {
      const num = Number(match[1]);
      if (num > maxNo) maxNo = num;
    }
  }
  return `PF${String(maxNo + 1).padStart(3, "0")}`;
}

function isDuplicateProfileField(profiles = [], currentId, field, value) {
  const cleanValue = String(value || "").trim();
  if (!cleanValue) return false;

  return profiles.some(profile => {
    if (currentId && String(profile?.id || "") === String(currentId)) return false;
    return String(profile?.[field] || "").trim() === cleanValue;
  });
}

function bindProfileDrawer(id, initialCount) {
  const form = $("#profileForm");
  const list = $("#otherContactsList");
  const selfImageInput = form.querySelector('input[name="selfImage"]');
  const dobInput = form.querySelector('input[name="dateOfBirth"]');
  const ageInput = form.querySelector('input[name="age"]');
  dobInput?.addEventListener("input", () => { ageInput.value = calculateAge(dobInput.value); });
  const selfImagePreview = () => {
    const file = selfImageInput?.files?.[0];
    if (!file || !hasSelectedFile(file)) return;
    const url = URL.createObjectURL(file);
    const oldPreview = form.querySelector('#profileSelfImagePreview');
    if (oldPreview) {
      if (oldPreview.tagName === 'IMG' && oldPreview.src.startsWith('blob:')) URL.revokeObjectURL(oldPreview.src);
      oldPreview.outerHTML = `<img id="profileSelfImagePreview" class="profile-self-image edit-self-image" src="${esc(url)}" alt="New Self Image">`;
    }
  };
  selfImageInput?.addEventListener('change', selfImagePreview);
  const addBtn = $("#addOtherContact");
  const limitMsg = $("#contactLimitMsg");

  function updateContactLimit() {
    const count = list.querySelectorAll(".other-contact-row").length;
    addBtn.disabled = count >= 10;
    limitMsg.hidden = count < 10;
  }

  addBtn.addEventListener("click", (e) => {
    e.preventDefault();
    const count = list.querySelectorAll(".other-contact-row").length;
    if (count >= 10) return;
    list.insertAdjacentHTML("beforeend", profileContactRow());
    updateContactLimit();
    const rows = list.querySelectorAll(".other-contact-row");
    const last = rows[rows.length - 1];
    last.querySelector('input[name="oc_name"]').focus();
  });

  list.addEventListener("click", e => {
    const btn = e.target.closest(".other-delete");
    if (!btn) return;
    btn.closest(".other-contact-row").remove();
    updateContactLimit();
  });

  list.addEventListener("input", e => {
    if (e.target.matches('input[name="oc_phone"]')) e.target.value = e.target.value.replace(/\D/g, "").slice(0, 10);
  });

  form.querySelectorAll('input[name="phone"], input[name="officePhone"]').forEach(input => {
    input.addEventListener("input", () => input.value = input.value.replace(/\D/g,"").slice(0,10));
  });
  form.querySelector('input[name="aadhaar"]').addEventListener("input", e => e.target.value = e.target.value.replace(/\D/g,"").slice(0,12));
  form.querySelector('input[name="pan"]').addEventListener("input", e => e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,10));

  form.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(form);
    const phone = String(fd.get("phone")||"");
    const officePhone = String(fd.get("officePhone")||"");
    const aadhaar = String(fd.get("aadhaar")||"");
    const pan = String(fd.get("pan")||"").toUpperCase();
    const email = String(fd.get("email")||"").trim();
    const address = String(fd.get("address")||"").trim();
    const dateOfBirth = String(fd.get("dateOfBirth") || "");
    const age = calculateAge(dateOfBirth);
    const rows = [...list.querySelectorAll(".other-contact-row")];
    const aadhaarProofFile = fd.get("aadhaarProof");
    const panProofFile = fd.get("panProof");
    const selfImageFile = fd.get("selfImage");
    const aadhaarProofFiles = [...fd.getAll("aadhaarProof")].filter(hasSelectedFile);
    if (aadhaarProofFiles.length > 2) return toast("Select at most two Aadhaar proof images (front and back).");
    const newAadhaarProof = aadhaarProofFiles.length > 0;
    const newPanProof = hasSelectedFile(panProofFile);
    const newSelfImage = hasSelectedFile(selfImageFile);
    const otherDocumentFile = fd.get("otherDocument");

    const name = String(fd.get("name")||"").trim();
    if (!name) return toast("Name is mandatory!");
    if (!dateOfBirth || !Number.isInteger(age) || age < 18 || age > 120) return toast("Enter a valid Date of Birth. Customer age must be 18-120 years.");
    if (!phone) return toast("Contact Number is mandatory!");
    if (!address) return toast("Address is mandatory!");
    if (!aadhaar) return toast("Aadhaar Number is mandatory!");
    
    if (!validatePhone(phone)) return toast("Enter a valid 10-digit Contact Number!");
    if (officePhone && !validatePhone(officePhone)) return toast("Enter a valid 10-digit Office Contact Number!");
    if (!validateEmail(email)) return toast("Enter a valid Email address!");
    if (!validateAadhaar(aadhaar)) return toast("Aadhaar Number must be exactly 12 digits!");
    if (pan && !validatePAN(pan)) return toast("PAN Number is invalid. Use format ABCDE1234F.");
    if (aadhaarProofFiles.some(file => !validateUpload(file, "Aadhaar Proof", true)) || !validateUpload(panProofFile, "PAN Proof") || !validateUpload(otherDocumentFile, "Other Document") || !validateUpload(selfImageFile, "Self Image", true)) return;

    const otherContacts = [];
    for (const row of rows) {
      const name = row.querySelector('[name="oc_name"]').value.trim();
      const relation = row.querySelector('[name="oc_relation"]').value;
      const cp = row.querySelector('[name="oc_phone"]').value.trim();
      if (!name || !relation || !cp) return toast("Complete every Other Contact row or delete it.");
      if (!validatePhone(cp)) return toast("Other Contact numbers must be valid 10-digit numbers.");
      otherContacts.push({name, relation, phone:cp});
    }

    const profiles = get(K.profiles) || [];
    if (isDuplicateProfileField(profiles, id, "phone", phone)) {
      return toast("This mobile number is already used in another profile.");
    }
    if (isDuplicateProfileField(profiles, id, "aadhaar", aadhaar)) {
      return toast("This Aadhaar number is already used in another profile.");
    }
    if (isDuplicateProfileField(profiles, id, "pan", pan)) {
      return toast("This PAN number is already used in another profile.");
    }

    try {
      const old = id ? findProfileById(id) : null;
      const profileId = id || nextProfileId(profiles);
      const profile = {
        ...(old || {}),
        id: profileId,
        name: String(fd.get("name")||"").trim(),
        dateOfBirth,
        age,
        phone,
        email,
        address,
        routeName: String(fd.get("routeName")||"").trim(),
        work: String(fd.get("work")||"").trim(),
        workPlace: String(fd.get("workPlace")||"").trim(),
        officePhone,
        aadhaar,
        pan,
        aadhaarProof: newAadhaarProof ? await Promise.all(aadhaarProofFiles.map(file => fileMetaWithData(file, null))) : (old?.aadhaarProof || null),
        panProof: newPanProof ? await fileMetaWithData(panProofFile, null) : (old?.panProof || null),
        payerLocation: old?.payerLocation || "",
        otherDocument: hasSelectedFile(otherDocumentFile) ? await fileMetaWithData(otherDocumentFile, null) : (old?.otherDocument || null),
        selfImage: newSelfImage ? await fileMetaWithData(selfImageFile, null) : (old?.selfImage || null),
        otherContacts
      };

      const nextProfiles = id ? replaceProfileById(id, profile) : [...profiles, profile];
      if (DB_ONLINE) {
        const response = await apiFetch(id ? `/api/profiles/${encodeURIComponent(id)}` : "/api/profiles", {
          method: id ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(profile)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Unable to save profile");
        const saved = data.profile || profile;
        put(K.profiles, id ? replaceProfileById(id, saved) : [...profiles, saved]);
      } else {
        put(K.profiles, nextProfiles);
      }

      close();
      render("profiles");
      toast(id ? "Profile updated" : "Profile saved");
    } catch (err) {
      console.error(err);
      const msg = String(err && err.name || "");
      if (msg === "QuotaExceededError") {
        toast("Storage is full. Please remove an old profile/document and try again.");
      } else {
        toast(err.message || "Unable to save uploaded file. Please check the file (under 1 MB) and try again.");
      }
    }
  };

  updateContactLimit();
}

function profileFileEndpoint(profileId, key) {
  return `/api/profile-file/${encodeURIComponent(profileId)}/${encodeURIComponent(key)}`;
}

function isProfileImage(file) {
  const type = typeof file === "object" ? String(file?.type || "") : "";
  const name = typeof file === "object" ? String(file?.name || "") : "";
  return (typeof file === "string" && /^data:image\//i.test(file)) ||
    type.toLowerCase().startsWith("image/") ||
    /\.(jpe?g|png|gif|webp|bmp|jfif|heic|heif)$/i.test(name);
}

function profileFileImageSource(file) {
  const dataUrl = typeof file === "string" ? file : file?.dataUrl;
  if (typeof dataUrl === "string" && /^data:image\//i.test(dataUrl)) return dataUrl;
  return "";
}

function profileFileImageAttributes(profileId, key, file) {
  const source = profileFileImageSource(file);
  if (source) return `src="${esc(source)}"`;
  return DB_ONLINE && profileId && file
    ? `data-profile-file-url="${esc(profileFileEndpoint(profileId, key))}"`
    : "";
}

function bindProfileProofDownloads() {
  all("#modal [data-profile-download]").forEach(button => {
    button.addEventListener("click", event => {
      event.preventDefault();
      downloadProfileProof(button.dataset.profileId, button.dataset.profileKey, Number(button.dataset.fileIndex || 0));
    });
  });
}

function hydrateProfileViewImages() {
  bindProfileProofDownloads();
  all("#modal img[data-profile-file-url]").forEach(async image => {
    try {
      const response = await apiFetch(image.dataset.profileFileUrl);
      if (!response.ok) throw new Error("Unable to load profile image.");
      const blob = await response.blob();
      if (!blob.type.startsWith("image/")) throw new Error("Stored profile file is not an image.");
      image.src = URL.createObjectURL(blob);
    } catch (error) {
      console.error(error);
      image.hidden = true;
    }
  });
}

function profileProofMarkup(profile, key, label) { const stored = profile[key]; if (!stored || (Array.isArray(stored) && !stored.length)) return `<div><label>${label}</label><b>Not uploaded</b></div>`; const files = Array.isArray(stored) ? stored : [stored]; if (key === "aadhaarProof") return `<div class="profile-document-field"><label>${label}</label><div class="profile-view-grid">${files.slice(0,2).map((file,index)=>{ const imageAttributes=isProfileImage(file)?profileFileImageAttributes(profile.id,key,file):""; const name=file&&typeof file==="object"?(file.name||`Image ${index+1}`):`Image ${index+1}`; const side=index===0?"Front Image":"Back Image"; return `<div><b>${side}: ${esc(name)}</b>${imageAttributes?`<img class="profile-proof-preview" ${imageAttributes} alt="Aadhaar ${side}">`:""}<button type="button" class="btn secondary proof-download" data-profile-download="true" data-profile-id="${esc(profile.id)}" data-profile-key="${esc(key)}" data-file-index="${index}">Download ${side}</button></div>`;}).join("")}</div></div>`; const file=files[0]; const imageAttributes=isProfileImage(file)?profileFileImageAttributes(profile.id,key,file):""; const name=typeof file==="object"?(file.name||label):label; return `<div class="profile-document-field"><label>${label}</label><b>${esc(name)}</b>${imageAttributes?`<img class="profile-proof-preview" ${imageAttributes} alt="${esc(label)}">`:""}<button type="button" class="btn secondary proof-download" data-profile-download="true" data-profile-id="${esc(profile.id)}" data-profile-key="${esc(key)}" data-file-index="0">Download</button></div>`; }

function profileViewSections(profile) {
  const contacts = normalizeProfileContacts(profile.otherContacts ?? profile.other_contacts ?? []);
  const contactMarkup = contacts.map(contact =>
    `<div class="profile-contact-view"><b>${esc(contact.name)}</b><span>${esc(contact.relation)}</span><span>${esc(contact.phone)}</span></div>`).join("");
  const hasDocuments = profile.aadhaarProof || profile.panProof || profile.selfImage || profile.otherDocument;
  const selfImageAttributes = profile.selfImage ? profileFileImageAttributes(profile.id, "selfImage", profile.selfImage) : "";
  return `
    ${hasDocuments ? `<div class="profile-view-section"><h3>Uploaded Documents</h3><div class="profile-view-grid">
      ${profileProofMarkup(profile, "aadhaarProof", "Aadhaar Proof")}
      ${profileProofMarkup(profile, "panProof", "PAN Proof")}${profileProofMarkup(profile, "otherDocument", "Other Document")}
      <div class="profile-self-image-field"><label>Self Image</label>${selfImageAttributes ? `<img class="profile-self-image" ${selfImageAttributes} alt="${esc(profile.name || "Profile")} Self Image">` : `<b>Not uploaded</b>`}${profile.selfImage ? `<button type="button" class="btn secondary proof-download" data-profile-download="true" data-profile-id="${esc(profile.id)}" data-profile-key="selfImage" data-file-index="0">Download Self Image</button>` : ""}</div>
    </div></div>` : ""}
    <div class="profile-view-section"><h3>Other Contact (${contacts.length})</h3>${contactMarkup || '<div class="empty-contact">No other contacts added.</div>'}</div>`;
}

function viewProfile(id) {
  const x = findProfileById(id);
  if (!x) return;
  window.__customerLedgerData = null;
  modal(`<div class="mhead"><div><div class="ey">Customers</div><h2>Customer Details</h2></div><div class="profile-view-actions"><button type="button" class="btn secondary" onclick="printCustomerLedger()">Print Statement</button><button class="close">Close</button></div></div>
    <div class="profile-view">
      <div class="profile-view-section"><h3>Personal Details</h3><div class="profile-view-grid">
        ${[["Name",x.name],["Date of Birth",formatDateDMY(x.dateOfBirth)],["Age",calculateAge(x.dateOfBirth) || x.age],["Contact Number",x.phone],["Email",x.email],["Address",x.address],["Area / Route",x.routeName],["Work",x.work],["Work Place",x.workPlace],["Office Contact Number",x.officePhone],["Aadhaar No.",x.aadhaar],["PAN No.",x.pan]].map(a=>`<div><label>${a[0]}</label><b>${esc(a[1] || "�")}</b></div>`).join("")}
      </div></div>
      ${profileViewSections(x)}
      <div class="profile-view-section"><h3>Loan History</h3><div id="customerLoanHistory" class="dashboard-empty">Loading past loans and payment details...</div></div>
    </div><div class="foot"><button class="btn secondary close">Close</button></div>`);
  hydrateProfileViewImages();
  loadCustomerLoanHistory(x);
}

async function loadCustomerLoanHistory(profile) {
  const host = document.getElementById("customerLoanHistory");
  if (!host) return;
  const loans = (get(K.loans) || []).filter(loan => {
    const applicantId = typeof loan.applicant === "object" ? (loan.applicant.id ?? loan.applicant.profile_id) : loan.applicant;
    return normalizeProfileId(applicantId) === normalizeProfileId(profile.id);
  });
  if (!loans.length) {
    host.innerHTML = '<div class="dashboard-empty">No past or current loans found for this customer.</div>';
    return;
  }
  const session = getSession();
  try {
    const details = await Promise.all(loans.map(async loan => {
      const query = new URLSearchParams({ executiveId: String(session?.id || "") });
      const response = await apiFetch(`/api/payments/loan/${encodeURIComponent(loan.id)}?${query.toString()}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Unable to load ${loan.id}`);
      const history = Array.isArray(data.history) ? data.history : [];
      const paid = history.reduce((sum, row) => sum + Math.max(0, Number(row.receiving_amount || 0)), 0);
      const pending = history.reduce((sum, row) => sum + Math.max(0, Number(row.paying_amount || 0) - Number(row.receiving_amount || 0)), 0);
      const penalty = history.reduce((sum, row) => sum + (row.penalty_paid ? 0 : Math.max(0, Number(row.penalty_amount || 0))), 0);
      const next = history.filter(row => Math.max(0, Number(row.paying_amount || 0) - Number(row.receiving_amount || 0)) > 0 && !["Closed", "Cancelled"].includes(String(row.status || "")))
        .sort((a, b) => String(a.payment_date || "").localeCompare(String(b.payment_date || "")))[0];
      return { loan, data, paid, pending, penalty, next };
    }));
    if (!document.getElementById("customerLoanHistory")) return;
    window.__customerLedgerData = { customer: profile, loans: details };
    host.innerHTML = `<div class="customer-ledger-actions"><button type="button" class="btn secondary" onclick="printCustomerLedger()">Print Customer Statement</button></div><div class="table"><table><thead><tr><th>Loan ID</th><th>Status</th><th>Paid</th><th>Pending</th><th>Next Due</th><th>Penalty Due</th><th>Details</th></tr></thead><tbody>${details.map(item => `<tr><td><b>${esc(item.loan.id)}</b></td><td>${esc(item.loan.status || item.data.loan?.status || "Active")}</td><td>${money(item.paid)}</td><td>${money(item.pending)}</td><td>${item.next ? `${paymentDateDisplay(item.next.payment_date)} � ${money(Math.max(0, Number(item.next.paying_amount || 0) - Number(item.next.receiving_amount || 0)))}` : "�"}</td><td>${money(item.penalty)}</td><td><button class="btn secondary" onclick="openCustomerPaymentHistory('${esc(String(item.loan.id))}')">Payment History</button></td></tr>`).join("")}</tbody></table></div>`;
  } catch (error) {
    if (document.getElementById("customerLoanHistory")) host.innerHTML = `<div class="dashboard-empty">Loan payment details could not be loaded: ${esc(error.message)}</div>`;
  }
}

function printCustomerLedger() {
  const statement = window.__customerLedgerData;
  if (!statement?.loans?.length) return toast("Customer statement is still loading or has no loan records.");
  const customer = statement.customer || {};
  const allRows = statement.loans.flatMap(item => (item.data.history || []).map(row => ({ ...row, loanId: item.loan.id })));
  const totalPaid = statement.loans.reduce((sum, item) => sum + item.paid, 0);
  const totalPending = statement.loans.reduce((sum, item) => sum + item.pending, 0);
  const totalPenalty = statement.loans.reduce((sum, item) => sum + item.penalty, 0);
  const loanSummary = statement.loans.map(item => `<tr><td>${esc(item.loan.id)}</td><td>${esc(item.loan.status || item.data.loan?.status || "Active")}</td><td>${money(item.paid)}</td><td>${money(item.pending)}</td><td>${money(item.penalty)}</td></tr>`).join("");
  const transactions = allRows.map(row => `<tr><td>${esc(row.loanId)}</td><td>${esc(paymentDateDisplay(row.payment_date))}</td><td>${esc(row.day_number ?? "")}</td><td>${money(row.paying_amount)}</td><td>${money(row.receiving_amount)}</td><td>${money(Math.max(0, Number(row.paying_amount || 0) - Number(row.receiving_amount || 0)))}</td><td>${money(row.penalty_paid ? 0 : row.penalty_amount)}</td><td>${row.penalty_paid ? "Yes" : "No"}</td><td>${money(row.discount_amount)}</td><td>${esc(row.status || "")}</td></tr>`).join("");
  const printWindow = window.open("", "_blank");
  if (!printWindow) return toast("Allow pop-ups to print the customer statement.");
  printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Customer Statement - ${esc(customer.name || "Customer")}</title><style>body{font:13px Arial,sans-serif;color:#172033;margin:28px}h1{font-size:22px;margin:0 0 5px}h2{font-size:16px;margin:22px 0 8px}.meta,.totals{display:flex;gap:24px;margin:14px 0}.meta span,.totals span{display:block;color:#526078}.meta b,.totals b{display:block;margin-top:4px}table{width:100%;border-collapse:collapse;margin-top:8px}th,td{border:1px solid #cbd3df;padding:6px;text-align:left;font-size:11px}th{background:#edf2f8}small{color:#526078}@media print{body{margin:12mm}tr{page-break-inside:avoid}}</style></head><body><h1>Customer Ledger / Statement</h1><small>Generated ${esc(new Date().toLocaleString("en-IN"))}</small><div class="meta"><div><span>Customer</span><b>${esc(customer.name || "�")}</b></div><div><span>Mobile</span><b>${esc(customer.phone || "�")}</b></div><div><span>Customer ID</span><b>${esc(customer.id || "�")}</b></div></div><div class="totals"><div><span>Total Loans</span><b>${statement.loans.length}</b></div><div><span>Total Paid</span><b>${money(totalPaid)}</b></div><div><span>Total Pending</span><b>${money(totalPending)}</b></div><div><span>Penalty Due</span><b>${money(totalPenalty)}</b></div></div><h2>Loan Summary</h2><table><thead><tr><th>Loan ID</th><th>Status</th><th>Paid</th><th>Pending</th><th>Penalty Due</th></tr></thead><tbody>${loanSummary}</tbody></table><h2>Payment Transactions</h2><table><thead><tr><th>Loan ID</th><th>Date</th><th>Day</th><th>Due</th><th>Received</th><th>Pending</th><th>Penalty Due</th><th>Penalty Paid</th><th>Discount</th><th>Status</th></tr></thead><tbody>${transactions || `<tr><td colspan="10">No payment records found.</td></tr>`}</tbody></table><script>window.onload=()=>{window.focus();window.print();};<\/script></body></html>`);
  printWindow.document.close();
}
async function openCustomerPaymentHistory(loanId) {
  const session = getSession();
  try {
    const query = new URLSearchParams({ executiveId: String(session?.id || "") });
    const response = await apiFetch(`/api/payments/loan/${encodeURIComponent(loanId)}?${query.toString()}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Unable to load payment history.");
    renderPaymentHistory(data.history || [], data.loan || { id: loanId });
  } catch (error) {
    toast(error.message || "Unable to load payment history.");
  }
}

async function deleteProfile(id) {
  if (!confirm("Are you sure you want to delete this profile?")) return;

  const profiles = get(K.profiles);
  const next = profiles.filter(p => normalizeProfileId(p?.id) !== normalizeProfileId(id));

  try {
    if (DB_ONLINE) {
      const response = await apiFetch(`/api/profiles/${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to delete profile");
    }

    put(K.profiles, next);
    render("profiles");
    toast("Profile deleted");
  } catch (error) {
    console.error(error);
    toast(error.message || "Unable to delete profile.");
  }
}

function renderProfiles() {
  const allProfiles = get(K.profiles) || [];
  const visibleProfileIds = new Set((get(K.loans) || []).map(loan => {
    const applicant = loan.applicant;
    return normalizeProfileId(typeof applicant === "object" ? (applicant?.id ?? applicant?.profile_id) : applicant);
  }).filter(Boolean));
  const d = isAdminUser() ? allProfiles : allProfiles.filter(profile => visibleProfileIds.has(normalizeProfileId(profile.id)));
  const rows = d.map((x,i) => `<tr>
    <td>${i+1}</td><td><b>${esc(x.name)}</b></td><td>${esc(x.phone)}</td><td>${esc(x.email)}</td>
    <td>${esc(x.routeName || "-")}</td><td>${esc(x.dateOfBirth ? formatDateDMY(x.dateOfBirth) : "�")}</td><td>${esc(calculateAge(x.dateOfBirth) || x.age || "�")}</td><td>${esc(x.work)}</td><td>${esc(x.workPlace)}</td>
    <td><div class="actions">
      <button class="btn secondary" onclick="viewProfile('${esc(String(x.id ?? ""))}')">View</button>${isAdminUser() ? `
      <button class="btn secondary" onclick="profileDrawer('${esc(String(x.id ?? ""))}')">Edit</button>
      <button class="btn danger" onclick="deleteProfile('${esc(String(x.id ?? ""))}')">Delete</button>` : ""}
    </div></td>
  </tr>`).join("");

  return head("Customers", "Customer Management",
    `<button class="btn primary top-add-btn" onclick="profileDrawer()">＋ Add Customer</button>`) +
    `<div class="card profile-list-card">
      <div class="toolbar">
        <b>Customer List <span class="record-count">${d.length}</span></b>
        <input class="find profile-search" data-table="profileTable" placeholder="Search by name, contact number, email...">
      </div>
      <div class="table"><table id="profileTable"><thead><tr>
        <th>S.No.</th><th>Name</th><th>Contact Number</th><th>Email</th><th>Area / Route</th><th>Date of Birth</th><th>Age</th><th>Work</th><th>Work Place</th><th>Action</th>
      </tr></thead><tbody>${rows || `<tr><td colspan="10" class="empty-table">No profiles found.</td></tr>`}</tbody></table></div>
    </div>`;
}

let showInactiveExecutives = false;

// Render Main App Views
async function refreshTransactionAccounts() {
  const response = await apiFetch("/api/transaction-accounts");
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Unable to load transaction accounts.");
  return Array.isArray(payload.data) ? payload.data : [];
}

async function refreshTransactionsFromServer() {
  const response = await apiFetch("/api/transactions");
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Unable to load transactions.");
  const rows = Array.isArray(payload.data) ? payload.data : [];
  APP_DATA[K.transactions] = rows;
  return rows;
}

function transactionAccountLabel(account) {
  if (!account) return "—";
  const role = String(account.role || "").toUpperCase() === "NRE" ? "Family" : String(account.role || "");
  return `${account.name || "Unknown"}${role ? ` (${role})` : ""}`;
}

async function newTransactionForm() {
  try {
    const accounts = await refreshTransactionAccounts();
    const session = getSession();
    const admin = isAdminUser();
    const today = new Date().toISOString().slice(0, 10);
    if (!accounts.length) return toast("No active accounts found in the connected database. Check /api/health and DB_DATABASE.");

    const options = accounts.map(a => `<option value="${esc(a.id)}">${esc(transactionAccountLabel(a))}</option>`).join("");
    const own = accounts.find(a => Number(a.id) === Number(session?.id));
    if (!admin && !own) return toast("Your active account was not found.");

    modal(`<div class="mhead"><div><div class="ey">Transaction Management</div><h2>New Transaction</h2></div><button class="close">×</button></div>
      <form class="form transaction-form" id="transactionForm">
        <div class="grid">
          <div class="field"><label>From A/C</label>
            ${admin
              ? `<select name="fromAc" required><option value="">Select From A/C</option>${options}</select>`
              : `<select name="fromAc" required disabled><option value="${esc(own.id)}" selected>${esc(transactionAccountLabel(own))}</option></select><input type="hidden" name="fromAcFixed" value="${esc(own.id)}">`}
          </div>
          <div class="field"><label>To A/C</label><select name="toAc" required><option value="">Select To A/C</option>${options}</select></div>
          <div class="field full"><label>Remark</label><textarea name="remark" rows="3" placeholder="Enter transaction remark"></textarea></div>
          <div class="field"><label>Amount</label><input type="number" name="amount" min="0.01" step="0.01" placeholder="Enter amount" required></div>
          <div class="field"><label>Mode</label><select name="mode" required><option value="Cash">Cash</option><option value="Online">Online</option></select></div>
          <div class="field"><label>Date</label><input type="date" name="date" value="${today}" required></div>
        </div>
        <div class="formfoot"><button type="button" class="btn secondary close">Cancel</button><button type="submit" class="btn primary">Submit Transaction</button></div>
      </form>`);

    const form = $("#transactionForm");
    if (!form) return;
    form.onsubmit = async event => {
      event.preventDefault();
      const fd = new FormData(form);
      const fromAc = admin ? String(fd.get("fromAc") || "") : String(fd.get("fromAcFixed") || "");
      const toAc = String(fd.get("toAc") || "");
      const amount = Number(fd.get("amount") || 0);
      const date = String(fd.get("date") || "");
      const remark = String(fd.get("remark") || "").trim();
      if (!fromAc || !toAc) return toast("Select From A/C and To A/C.");
      if (!date) return toast("Select transaction date.");
      if (!(amount > 0)) return toast("Enter a valid amount.");
      try {
        const response = await apiFetch("/api/transactions", {
          method: "POST",
          headers: {"Content-Type":"application/json"},
          body: JSON.stringify({ fromAc: Number(fromAc), toAc: Number(toAc), amount, date, remark, mode: String(fd.get("mode") || "Cash") })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Unable to save transaction.");
        close();
        await refreshTransactionsFromServer();
        render("transactions");
        toast("Transaction saved successfully");
      } catch (error) {
        console.error(error);
        toast(error.message || "Unable to save transaction.");
      }
    };
  } catch (error) {
    console.error(error);
    toast(error.message || "Unable to load transaction accounts.");
  }
}

// Report pages always load real SQL records; no demo or localStorage fallback.
function reportDate(value) {
  if (!value) return "—";
  const d = new Date(value);
  return esc(formatDateDMY(value));
}
function reportMoney(value) { return money(Number(value || 0)); }
async function loadReportAccounts() {
  const root = $("#app");
  if (!root) return;
  root.innerHTML = `<div class="report-page-shell">${head("Reports", "Account Statements")}<div class="card"><div class="empty-state" style="padding:28px;text-align:center;color:#77869a">Loading accounts from SQL Server...</div></div></div>`;
  try {
    const response = await apiFetch("/api/reports/accounts");
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Unable to load report accounts.");
    const rows = (payload.data || []).map(account => `<tr><td>${esc(account.id)}</td><td><b>${esc(account.name || "—")}</b></td><td>${esc(account.role || "Executive")}</td><td>${badge(account.status || "Active")}</td><td><button class="btn primary" onclick="openAccountStatement(${Number(account.id)})">View Statement</button></td></tr>`).join("");
    root.innerHTML = `<div class="report-page-shell">${head("Reports", "Account Statements")}${tableCard("All Accounts", ["Account ID", "Name", "Role", "Status", "Action"], rows || `<tr><td colspan="5" class="empty-table">No SQL accounts found.</td></tr>`, "reportAccountsTable")}</div>`;
    bind();
    const accountsTable = $("#reportAccountsTable"), sortDirection = {};
    const roleOrder = { admin: 0, executive: 1, nre: 2 };
    accountsTable.querySelectorAll("thead th").forEach((header, column) => {
      if (column > 2) return;
      header.classList.add("sortable-header");
      header.title = "Click to sort";
      header.addEventListener("click", event => {
        if (event.target.closest(".column-filter")) return;
        const ascending = sortDirection[column] === undefined ? true : !sortDirection[column];
        sortDirection[column] = ascending;
        const body = accountsTable.tBodies[0];
        const rows = [...body.rows];
        rows.sort((left, right) => {
          const a = left.cells[column].textContent.trim(), b = right.cells[column].textContent.trim();
          let result = 0;
          if (column === 0) result = Number(a) - Number(b);
          else if (column === 1) result = a.localeCompare(b, undefined, { sensitivity: "base" });
          else { const aRole = roleOrder[a.toLowerCase()] ?? 3, bRole = roleOrder[b.toLowerCase()] ?? 3; result = aRole - bRole || a.localeCompare(b, undefined, { sensitivity: "base" }); }
          return (ascending ? result : -result) || Number(left.cells[0].textContent) - Number(right.cells[0].textContent);
        });
        body.replaceChildren(...rows);
        applyCurrentPageSearch();
      });
    });
    applyCurrentPageSearch();
  } catch (error) {
    root.innerHTML = `<div class="report-page-shell">${head("Reports", "Account Statements")}<div class="card" style="padding:24px"><b>Unable to load reports</b><p>${esc(error.message || "Unknown error")}</p><button class="btn secondary" onclick="loadReportAccounts()">Retry</button></div></div>`;
  }
}
async function openAccountStatement(accountId) {
  const root = $("#app");
  if (!root) return;
  root.innerHTML = `<div class="report-page-shell">${head("Reports", "Account Statement", `<button class="btn secondary" onclick="loadReportAccounts()">← All Accounts</button>`)}<div class="card"><div class="empty-state" style="padding:28px;text-align:center;color:#77869a">Loading statement from SQL Server...</div></div></div>`;
  try {
    const response = await apiFetch(`/api/reports/accounts/${encodeURIComponent(accountId)}/statement`);
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Unable to load statement.");
    const account = payload.account || {};
    const allEntries = payload.entries || [];
    const dateKey = value => String(value || "").slice(0, 10);
    const renderRows = entries => entries.slice().reverse().map(entry => `<tr><td>${reportDate(entry.date)}</td><td>${esc(entry.name || "—")}</td><td>${esc(entry.loanId || "—")}</td><td>${esc(entry.entry || "Payment")}</td><td class="amount-negative">${entry.dr ? reportMoney(entry.dr) : "—"}</td><td class="amount-positive">${entry.cr ? reportMoney(entry.cr) : "—"}</td><td><b>${reportMoney(entry.balance)}</b></td></tr>`).join("");
    const rows = renderRows(allEntries);
    const openingDate = payload.openingDate ? `<span>Opening date: <b>${reportDate(payload.openingDate)}</b></span>` : "";
    root.innerHTML = `<div class="report-page-shell">${head("Reports", "Account Statement", `<button class="btn secondary" onclick="loadReportAccounts()">← All Accounts</button>`)}<div class="report-account-shell"><div class="statement-date-filters"><label>Duration<select id="statementDuration"><option value="all">All Time</option><option value="today">Today</option><option value="week">This Week</option><option value="month">This Month</option><option value="custom">Custom Range</option></select></label><label>From Date<input type="date" id="statementFromDate"></label><label>To Date<input type="date" id="statementToDate"></label><button type="button" class="btn primary" id="applyStatementDates">Apply</button><button type="button" class="btn secondary" id="clearStatementDates">Clear</button></div><div class="report-summary-grid"><div class="report-summary-card"><label>Account</label><strong>${esc(account.name || "—")}</strong><small>${esc(account.role || "Executive")} · ID ${esc(account.id)}</small></div><div class="report-summary-card"><label>Opening Balance</label><strong id="statementOpeningBalance">${reportMoney(payload.openingBalance)}</strong><small>${openingDate || "Opening balance"}</small></div><div class="report-summary-card"><label>Closing Balance</label><strong id="statementClosingBalance">${reportMoney(payload.closingBalance)}</strong><small>Opening + CR − DR</small></div></div><div class="report-table-wrap">${tableCard("Statement", ["Date", "Applicant Name", "Loan ID", "Entry", "DR (Debit)", "CR (Credit)", "Balance"], rows || `<tr><td colspan="7" class="empty-table">No transactions found for this account.</td></tr>`, "accountStatementTable")}</div></div></div>`;
    const duration = $("#statementDuration"), fromInput = $("#statementFromDate"), toInput = $("#statementToDate");
    const localDateKey = date => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
    duration.onchange = () => {
      const end = new Date();
      if (duration.value === "all") { fromInput.value = ""; toInput.value = ""; }
      if (duration.value === "today") { fromInput.value = localDateKey(end); toInput.value = localDateKey(end); }
      if (duration.value === "week") { const start = new Date(end); start.setDate(start.getDate() - ((start.getDay()+6)%7)); fromInput.value = localDateKey(start); toInput.value = localDateKey(end); }
      if (duration.value === "month") { const start = new Date(end.getFullYear(), end.getMonth(), 1); fromInput.value = localDateKey(start); toInput.value = localDateKey(end); }
      if (duration.value !== "custom") applyStatementFilter();
    };
    const applyStatementFilter = () => {
      const from = fromInput.value, to = toInput.value;
      if (from && to && from > to) return toast("From Date must be on or before To Date.");
      const filtered = allEntries.filter(entry => (!from || dateKey(entry.date) >= from) && (!to || dateKey(entry.date) <= to));
      const before = from ? allEntries.filter(entry => dateKey(entry.date) < from) : [];
      const periodOpening = before.length ? Number(before[before.length-1].balance || 0) : Number(payload.openingBalance || 0);
      const throughEnd = to ? allEntries.filter(entry => dateKey(entry.date) <= to) : allEntries;
      const periodClosing = filtered.length ? Number(filtered[filtered.length-1].balance || periodOpening) : (from ? periodOpening : (throughEnd.length ? Number(throughEnd[throughEnd.length-1].balance || periodOpening) : periodOpening));
      const tbody = $("#accountStatementTable tbody");
      tbody.innerHTML = renderRows(filtered) || `<tr><td colspan="7" class="empty-table">No transactions found for this date range.</td></tr>`;
      $("#statementOpeningBalance").textContent = reportMoney(periodOpening);
      $("#statementClosingBalance").textContent = reportMoney(periodClosing);
      applyCurrentPageSearch();
    };
    $("#applyStatementDates").onclick = applyStatementFilter;
    $("#clearStatementDates").onclick = () => { duration.value = "all"; fromInput.value = ""; toInput.value = ""; applyStatementFilter(); };
    bind();
    applyCurrentPageSearch();
  } catch (error) {
    root.innerHTML = `<div class="report-page-shell">${head("Reports", "Account Statement", `<button class="btn secondary" onclick="loadReportAccounts()">← All Accounts</button>`)}<div class="card" style="padding:24px"><b>Unable to load statement</b><p>${esc(error.message || "Unknown error")}</p><button class="btn secondary" onclick="openAccountStatement(${Number(accountId)})">Retry</button></div></div>`;
  }
}

// Render Main App Views
async function refreshTransactionAccounts() {
  const response = await apiFetch("/api/transaction-accounts");
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Unable to load transaction accounts.");
  return Array.isArray(payload.data) ? payload.data : [];
}

async function refreshTransactionsFromServer() {
  const response = await apiFetch("/api/transactions");
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Unable to load transactions.");
  const rows = Array.isArray(payload.data) ? payload.data : [];
  APP_DATA[K.transactions] = rows;
  return rows;
}

function transactionAccountLabel(account) {
  if (!account) return "—";
  const role = String(account.role || "").toUpperCase() === "NRE" ? "Family" : String(account.role || "");
  return `${account.name || "Unknown"}${role ? ` (${role})` : ""}`;
}

async function newTransactionForm() {
  try {
    const accounts = await refreshTransactionAccounts();
    const session = getSession();
    const admin = isAdminUser();
    const today = new Date().toISOString().slice(0, 10);
    if (!accounts.length) return toast("No active accounts found in the connected database. Check /api/health and DB_DATABASE.");

    const options = accounts.map(a => `<option value="${esc(a.id)}">${esc(transactionAccountLabel(a))}</option>`).join("");
    const own = accounts.find(a => Number(a.id) === Number(session?.id));
    if (!admin && !own) return toast("Your active account was not found.");

    modal(`<div class="mhead"><div><div class="ey">Transaction Management</div><h2>New Transaction</h2></div><button class="close">×</button></div>
      <form class="form transaction-form" id="transactionForm">
        <div class="grid">
          <div class="field"><label>From A/C</label>
            ${admin
              ? `<select name="fromAc" required><option value="">Select From A/C</option>${options}</select>`
              : `<select name="fromAc" required disabled><option value="${esc(own.id)}" selected>${esc(transactionAccountLabel(own))}</option></select><input type="hidden" name="fromAcFixed" value="${esc(own.id)}">`}
          </div>
          <div class="field"><label>To A/C</label><select name="toAc" required><option value="">Select To A/C</option>${options}</select></div>
          <div class="field full"><label>Remark</label><textarea name="remark" rows="3" placeholder="Enter transaction remark"></textarea></div>
          <div class="field"><label>Amount</label><input type="number" name="amount" min="0.01" step="0.01" placeholder="Enter amount" required></div>
          <div class="field"><label>Date</label><input type="date" name="date" value="${today}" required></div>
        </div>
        <div class="formfoot"><button type="button" class="btn secondary close">Cancel</button><button type="submit" class="btn primary">Submit Transaction</button></div>
      </form>`);

    const form = $("#transactionForm");
    if (!form) return;
    form.onsubmit = async event => {
      event.preventDefault();
      const fd = new FormData(form);
      const fromAc = admin ? String(fd.get("fromAc") || "") : String(fd.get("fromAcFixed") || "");
      const toAc = String(fd.get("toAc") || "");
      const amount = Number(fd.get("amount") || 0);
      const date = String(fd.get("date") || "");
      const remark = String(fd.get("remark") || "").trim();
      if (!fromAc || !toAc) return toast("Select From A/C and To A/C.");
      if (!date) return toast("Select transaction date.");
      if (!(amount > 0)) return toast("Enter a valid amount.");
      try {
        const response = await apiFetch("/api/transactions", {
          method: "POST",
          headers: {"Content-Type":"application/json"},
          body: JSON.stringify({ fromAc: Number(fromAc), toAc: Number(toAc), amount, date, remark })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Unable to save transaction.");
        close();
        await refreshTransactionsFromServer();
        render("transactions");
        toast("Transaction saved successfully");
      } catch (error) {
        console.error(error);
        toast(error.message || "Unable to save transaction.");
      }
    };
  } catch (error) {
    console.error(error);
    toast(error.message || "Unable to load transaction accounts.");
  }
}

function dashboardMetricSpinner() {
  return `<span class="dashboard-metric-spinner" role="status" aria-label="Loading"></span>`;
}

async function refreshTodayDue() {
  const dueTotalEl = document.getElementById("todayDueTotal");
  const dueCountEl = document.getElementById("todayDueCount");
  const collectedTotalEl = document.getElementById("todayCollectedTotal");
  const collectedCountEl = document.getElementById("todayCollectedCount");
  const pendingTotalEl = document.getElementById("todayPendingTotal");
  const pendingCountEl = document.getElementById("todayPendingCount");
  const emiCollectedEl = document.getElementById("emiCollectedTotal");
  const penaltyCollectedEl = document.getElementById("penaltyCollectedTotal");
  const penaltyDueEl = document.getElementById("penaltyDueTotal");
  const totals = [dueTotalEl, collectedTotalEl, pendingTotalEl, emiCollectedEl, penaltyCollectedEl, penaltyDueEl];
  if (totals.some(element => !element) || !dueCountEl || !collectedCountEl || !pendingCountEl) return;
  window.__dashboardMetricsState = "loading";
  totals.forEach(element => { element.innerHTML = dashboardMetricSpinner(); });
  try {
    const response = await apiFetch("/api/payments/due-today");
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Unable to load today's collection.");
    const summary = payload.summary;
    const requiredTotals = ["todayDue", "todayCollected", "todayPending", "emiCollected", "penaltyCollected", "penaltyDue"];
    if (!summary || requiredTotals.some(key => !Object.prototype.hasOwnProperty.call(summary, key))) {
      throw new Error("Dashboard totals are incomplete.");
    }
    window.__todayDueItems = Array.isArray(payload.data) ? payload.data : [];
    window.__todayReceipts = Array.isArray(summary.receipts) ? summary.receipts : [];
    dueTotalEl.textContent = money(Number(summary.todayDue));
    const dueCount = Number(summary.todayDueCount || 0);
    dueCountEl.textContent = `${dueCount} scheduled payment${dueCount === 1 ? "" : "s"}`;
    collectedTotalEl.textContent = money(Number(summary.todayCollected));
    const collectedCount = Number(summary.todayCollectedCount || 0);
    collectedCountEl.textContent = `${collectedCount} receipt${collectedCount === 1 ? "" : "s"} recorded today`;
    pendingTotalEl.textContent = money(Number(summary.todayPending));
    const pendingCount = Number(summary.todayPendingCount || 0);
    pendingCountEl.textContent = `${pendingCount} unpaid item${pendingCount === 1 ? "" : "s"}`;
    emiCollectedEl.textContent = money(Number(summary.emiCollected));
    penaltyCollectedEl.textContent = money(Number(summary.penaltyCollected));
    penaltyDueEl.textContent = money(Number(summary.penaltyDue));
    window.__dashboardMetricsState = "ready";
  } catch (error) {
    window.__dashboardMetricsState = "error";
    totals.forEach(element => { element.textContent = "�"; });
    dueCountEl.textContent = collectedCountEl.textContent = pendingCountEl.textContent = "Data unavailable. Tap a card to retry.";
    console.error(error);
  }
}
function showDashboardMetricsState() {
  const failed = window.__dashboardMetricsState === "error";
  const body = failed
    ? `<div class="dashboard-detail-empty">Dashboard totals could not be loaded. Retry before viewing this list.</div><div class="foot"><button type="button" class="btn primary" onclick="close();refreshTodayDue()">Retry</button></div>`
    : `<div class="dashboard-detail-loading"><span class="database-spinner" aria-hidden="true"></span><b>Loading dashboard details...</b></div>`;
  modal(`<div class="mhead"><div><div class="ey">Dashboard Details</div><h2>Finance totals</h2></div><button type="button" class="close" aria-label="Close details">�</button></div>${body}`);
}
function showTodayDueList() {
  if (window.__dashboardMetricsState !== "ready") return showDashboardMetricsState();
  const items = window.__todayDueItems || [];
  const rows = items.map(item => `<tr><td>${esc(item.dueDate || "Today")}</td><td>${esc(item.loanId)}</td><td><b>${esc(item.customerName)}</b></td><td>${money(item.installmentDue)}</td><td>${money(item.penaltyDue)}</td><td><b>${money(item.amountDue)}</b></td><td><button class="btn primary" onclick="openTodayDuePayment('${esc(String(item.loanId))}')">Receive Payment</button></td></tr>`).join("");
  modal(`<div class="mhead"><div><div class="ey">Today's Collection</div><h2>Customers Due Today</h2></div><button class="close">x</button></div>${rows ? `<div class="table"><table><thead><tr><th>Due Date</th><th>Loan ID</th><th>Customer</th><th>EMI Due</th><th>Penalty Due</th><th>Total Due</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="empty-state" style="padding:24px">No payments are due today.</div>`}<div class="foot"><button class="btn secondary close">Close</button></div>`);
}

function showDashboardDetailList(title, subtitle, headers, rows, emptyMessage = "No details available.") {
  const table = rows.length
    ? `<div class="dashboard-detail-table"><table><thead><tr>${headers.map(label => `<th>${esc(label)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`
    : `<div class="dashboard-detail-empty">${esc(emptyMessage)}</div>`;
  modal(`<div class="mhead"><div><div class="ey">Dashboard Details</div><h2>${esc(title)}</h2>${subtitle ? `<small>${esc(subtitle)}</small>` : ""}</div><button type="button" class="close" aria-label="Close details">�</button></div>${table}<div class="foot"><button type="button" class="btn secondary close">Close</button></div>`);
}

function showTodayPendingDetails() {
  showTodayDueList();
}

function showTodayReceiptDetails(type = "all") {
  if (window.__dashboardMetricsState !== "ready") return showDashboardMetricsState();
  const receipts = window.__todayReceipts || [];
  const filtered = receipts.filter(receipt => type === "emi" ? Number(receipt.emi_amount) > 0 : type === "penalty" ? Number(receipt.penalty_amount) > 0 : true);
  const title = type === "emi" ? "EMI Collected" : type === "penalty" ? "Penalty Collected" : "Today Collected";
  const rows = filtered.map(receipt => {
    const emi = Number(receipt.emi_amount || 0), penalty = Number(receipt.penalty_amount || 0);
    const date = String(receipt.receipt_date || "").slice(0, 10);
    return `<tr><td>${esc(date)}</td><td><b>${esc(receipt.customer_name || "Customer")}</b></td><td>${esc(receipt.loan_id || "�")}</td><td>${money(emi)}</td><td>${money(penalty)}</td><td><b>${money(emi + penalty)}</b></td><td>${esc(receipt.received_by_name || "�")}</td></tr>`;
  });
  showDashboardDetailList(title, "Today's recorded customer receipts", ["Date", "Customer", "Loan ID", "EMI", "Penalty", "Received", "Collected By"], rows, "No receipt details have been recorded today.");
}

function showTodayPenaltyDueDetails() {
  if (window.__dashboardMetricsState !== "ready") return showDashboardMetricsState();
  const items = (window.__todayDueItems || []).filter(item => Number(item.penaltyDue || 0) > 0);
  const rows = items.map(item => `<tr><td><b>${esc(item.customerName || "Customer")}</b></td><td>${esc(item.loanId || "�")}</td><td>${esc(item.dueDate || "�")}</td><td>${money(item.penaltyDue)}</td><td>${money(item.installmentDue)}</td></tr>`);
  showDashboardDetailList("Penalty Due", "Unpaid penalties on outstanding installments", ["Customer", "Loan ID", "Due Date", "Penalty Due", "EMI Due"], rows, "No unpaid penalties are currently due.");
}

function showDashboardBalanceDetails(type) {
  const session = getSession();
  const wallet = get(K.w) || {};
  const entries = isAdminUser()
    ? Object.entries(wallet)
    : [[session?.name || "My Account", wallet[session?.name] || { collected: 0, submitted: 0 }]];
  if (window.__walletBalancesAvailable !== true) {
    showDashboardDetailList("Wallet Balance", "Wallet balances were not included in the database response.", ["Account", "Balance"], [], "Balance details are unavailable. Refresh after the wallet data source is restored.");
    return;
  }
  const balances = entries.map(([name, values]) => {
    const total = Number(values?.walletBalance ?? (Number(values?.collected || 0) - Number(values?.submitted || 0)));
    const cash = Number(values?.cashBalance ?? total);
    const online = Number(values?.onlineBalance || 0);
    return { name, cash, online, total: cash + online };
  });
  if (type === "cash" || type === "online") {
    const label = type === "cash" ? "Cash" : "Online";
    const rows = balances.map(item => `<tr><td>${esc(item.name)}</td><td>${money(item[type])}</td></tr>`);
    showDashboardDetailList(`${label} Balance`, `${label} wallet funds by account`, ["Account", `${label} Balance`], rows, `No ${label.toLowerCase()} balance details are available.`);
    return;
  }
  const rows = balances.map(item => `<tr><td>${esc(item.name)}</td><td>${money(item.cash)}</td><td>${money(item.online)}</td><td><b>${money(item.total)}</b></td></tr>`);
  rows.push(`<tr class="dashboard-detail-total"><td><b>Total</b></td><td><b>${money(balances.reduce((sum, item) => sum + item.cash, 0))}</b></td><td><b>${money(balances.reduce((sum, item) => sum + item.online, 0))}</b></td><td><b>${money(balances.reduce((sum, item) => sum + item.total, 0))}</b></td></tr>`);
  showDashboardDetailList("Total Balance", "Cash plus Online wallet funds", ["Account", "Cash", "Online", "Total"], rows, "No balance details are available.");
}

function showDashboardWalletDetails() {
  if (window.__walletBalancesAvailable !== true) {
    showDashboardDetailList("Cash Summary", "Wallet data is unavailable.", ["Account", "Balance"], [], "The database did not return wallet summary data.");
    return;
  }
  render("wallet");
}
function showAdminWalletDetails() {
  const session = getSession();
  if (!session) return;
  const wallet = get(K.w)?.[session.name] || {};
  const cash = Number(wallet.cashBalance || 0);
  const online = Number(wallet.onlineBalance || 0);
  const total = Number(isAdminUser() ? wallet.adminBalance ?? cash + online : wallet.walletBalance ?? cash + online);
  modal('<div class="mhead"><div><div class="ey">' + esc(session.name || "My Account") + '</div><h2>Wallet Balance</h2></div><button type="button" class="close">Close</button></div><div class="details"><div class="detail"><label>Total Amount</label><b>' + money(total) + '</b></div><div class="detail"><label>Cash</label><b>' + money(cash) + '</b></div><div class="detail"><label>Online</label><b>' + money(online) + '</b></div></div><div class="foot"><button type="button" class="btn secondary close">Close</button></div>');
}
function addAdminWalletAmount() {
  if (!isAdminUser()) return;
  modal(`<div class="mhead"><div><div class="ey">My Wallet</div><h2>Add Amount</h2></div><button class="close">x</button></div><form class="form" id="adminWalletCreditForm"><div class="field"><label>Mode</label><select name="mode" required><option value="Cash">Cash</option><option value="Online">Online</option></select></div><div class="field"><label>Amount (Rs)</label><input name="amount" type="number" min="0.01" step="0.01" required autofocus></div><div class="formfoot"><button type="button" class="btn secondary close">Cancel</button><button class="btn primary">Add to Wallet</button></div></form>`);
  const form = document.getElementById("adminWalletCreditForm");
  form.onsubmit = async event => {
    event.preventDefault();
    const amount = Number(form.elements.namedItem("amount").value);
    if (!Number.isFinite(amount) || amount <= 0) return toast("Enter a valid amount greater than zero.");
    const button = form.querySelector("button.primary");
    if (button) { button.disabled = true; button.textContent = "Saving..."; }
    try {
      const response = await apiFetch("/api/admin-wallet/credit", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount, mode: form.elements.namedItem("mode").value })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Unable to add wallet amount.");
      await refreshWalletBalances();
      close();
      render("dashboard");
      toast(`${money(amount)} added to your wallet.`);
    } catch (error) {
      if (button) { button.disabled = false; button.textContent = "Add to Wallet"; }
      toast(error.message || "Unable to add wallet amount.");
    }
  };
}
async function sendExecutiveWalletAmount() {
  if (!isExecutiveUser()) return;
  try {
    const response = await apiFetch("/api/transaction-accounts");
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Unable to load Admin accounts.");
    const admins = (payload.data || []).filter(account => ["admin", "superadmin"].includes(String(account.role || "").trim().toLowerCase()));
    if (!admins.length) return toast("No active Admin or Super Admin wallet is available.");
    const wallet = get(K.w)?.[getSession()?.name] || {};
    const cashAvailable = Number(wallet.cashBalance || 0);
    const onlineAvailable = Number(wallet.onlineBalance || 0);
    modal(`<div class="mhead"><div><div class="ey">Wallet Transfer</div><h2>Send Amount to Admin</h2></div><button class="close">x</button></div><form class="form" id="executiveWalletTransferForm"><div class="grid"><div class="field"><label>Send to</label><select name="toAc" required>${admins.map(account => `<option value="${esc(account.id)}">${esc(account.name)} (${esc(account.role)})</option>`).join("")}</select></div><div class="field"><label>Mode</label><select name="mode" required><option value="">Select Cash or Online</option><option value="Cash">Cash</option><option value="Online">Online</option></select><small id="executiveWalletModeAvailable">Choose a mode to see its available balance.</small></div><div class="field"><label>Amount</label><input name="amount" type="number" min="0.01" step="0.01" max="0" required></div><div class="field full"><label>Remark</label><input name="remark" value="Executive wallet handover"></div></div><div class="formfoot"><button type="button" class="btn secondary close">Cancel</button><button class="btn primary">Send Amount</button></div></form>`);
    const form = document.getElementById("executiveWalletTransferForm");
    const modeSelect = form.elements.namedItem("mode");
    const amountInput = form.elements.namedItem("amount");
    const modeAvailable = document.getElementById("executiveWalletModeAvailable");
    const updateModeAvailable = () => {
      const available = modeSelect.value === "Cash" ? cashAvailable : modeSelect.value === "Online" ? onlineAvailable : 0;
      amountInput.max = String(available);
      modeAvailable.textContent = modeSelect.value ? `Available ${modeSelect.value}: ${money(available)}` : "Choose a mode to see its available balance.";
    };
    modeSelect.addEventListener("change", updateModeAvailable);
    updateModeAvailable();
    form.onsubmit = async event => {
      event.preventDefault();
      const amount = Number(amountInput.value);
      const mode = modeSelect.value;
      const max = mode === "Cash" ? cashAvailable : mode === "Online" ? onlineAvailable : 0;
      if (!mode) return toast("Select Cash or Online mode.");
      if (!Number.isFinite(amount) || amount <= 0 || amount > max) return toast(`Enter an amount up to ${money(max)} in ${mode}.`);
      const button = form.querySelector("button.primary");
      if (button) { button.disabled = true; button.textContent = "Sending..."; }
      try {
        const transfer = await apiFetch("/api/wallet-transfers", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ toAc: Number(form.elements.namedItem("toAc").value), amount, mode, remark: form.elements.namedItem("remark").value })
        });
        const result = await transfer.json().catch(() => ({}));
        if (!transfer.ok) throw new Error(result.error || "Wallet transfer failed.");
        close();
        await bootstrapDatabase();
        render("dashboard");
        toast(`${money(amount)} transfer request submitted. Receiver approval is required before either wallet changes.`);
      } catch (error) {
        if (button) { button.disabled = false; button.textContent = "Send Amount"; }
        toast(error.message || "Wallet transfer failed.");
      }
    };
  } catch (error) {
    toast(error.message || "Unable to start wallet transfer.");
  }
}


async function convertWalletMode() {
  const session = getSession();
  if (!session?.id) return toast("Please login again.");
  const wallet = get(K.w)?.[session.name] || {};
  const cash = Number(wallet.cashBalance ?? wallet.walletBalance ?? 0);
  const online = Number(wallet.onlineBalance || 0);
  modal(`<div class="mhead"><div><div class="ey">Wallet Management</div><h2>Convert Cash / Online</h2></div><button class="close">x</button></div>
    <p>Cash balance: ${money(cash)} | Online balance: ${money(online)}</p>
    <form class="form" id="walletConversionForm"><div class="grid">
      <div class="field"><label>Convert From</label><select name="fromMode"><option value="Cash">Cash</option><option value="Online">Online</option></select></div>
      <div class="field"><label>Convert To</label><select name="toMode"><option value="Online">Online</option><option value="Cash">Cash</option></select></div>
      <div class="field"><label>Amount</label><input name="amount" type="number" min="0.01" step="0.01" required></div>
    </div><div class="formfoot"><button type="button" class="btn secondary close">Cancel</button><button class="btn primary">Convert</button></div></form>`);
  const form = document.getElementById("walletConversionForm");
  form.onsubmit = async event => {
    event.preventDefault();
    const amount = Number(form.elements.namedItem("amount").value);
    const fromMode = form.elements.namedItem("fromMode").value;
    const toMode = form.elements.namedItem("toMode").value;
    const available = fromMode === "Cash" ? cash : online;
    if (!Number.isFinite(amount) || amount <= 0 || amount > available) return toast(`Enter an amount up to ${money(available)} in ${fromMode}.`);
    const response = await apiFetch("/api/wallet-conversions", {
      method: "POST", headers: {"Content-Type":"application/json"},
      body: JSON.stringify({fromMode, toMode, amount})
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) return toast(result.error || "Wallet conversion failed.");
    await refreshWalletBalances();
    close();
    render("dashboard");
    toast(`${money(amount)} converted from ${fromMode} to ${toMode}.`);
  };
}

async function loadPendingWalletTransfers() {
  const host = document.getElementById("walletTransferApprovals");
  if (!host || !isAdminUser()) return;
  host.innerHTML = `<div class="card"><div class="toolbar"><b>Pending Wallet Transfers</b></div><div class="empty-state">Loading transfer requests...</div></div>`;
  try {
    const response = await apiFetch("/api/wallet-transfers/pending");
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Unable to load wallet transfer requests.");
    const requests = Array.isArray(payload.data) ? payload.data : [];
    const rows = requests.length ? requests.map(item => `<tr>
      <td>${esc(item.requestedAt || "-")}</td>
      <td><b>${esc(item.fromName || "Executive")}</b> (ID ${esc(item.fromExecutiveId)})</td>
      <td>${money(item.amount)}</td>
      <td>${esc(item.mode || "Cash")}</td>
      <td>${esc(item.remark || "-")}</td>
      <td><button class="btn success" onclick="decideWalletTransfer(${Number(item.transferId)}, 'approve')">Approve</button>
          <button class="btn danger" onclick="decideWalletTransfer(${Number(item.transferId)}, 'reject')">Reject</button></td>
    </tr>`).join("") : `<tr><td colspan="5">No pending wallet transfers.</td></tr>`;
    if (host.isConnected) {
      host.innerHTML = tableCard("Pending Wallet Transfers", ["Requested", "From Executive", "Amount", "Mode", "Remark", "Action"], rows, "walletTransferApprovalsTable");
    }
  } catch (error) {
    if (host.isConnected) host.innerHTML = `<div class="card"><div class="toolbar"><b>Pending Wallet Transfers</b></div><div class="empty-state">${esc(error.message || "Unable to load transfer requests.")}</div></div>`;
  }
}

async function decideWalletTransfer(transferId, action) {
  const label = action === "approve" ? "approve" : "reject";
  if (!confirm(`Are you sure you want to ${label} this wallet transfer?`)) return;
  try {
    const response = await apiFetch(`/api/wallet-transfers/${encodeURIComponent(transferId)}/decision`, {
      method: "POST",
      headers: {"Content-Type":"application/json"},
      body: JSON.stringify({action})
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Unable to update wallet transfer.");
    await refreshWalletBalances();
    await loadPendingWalletTransfers();
    toast(action === "approve" ? `${money(result.amount)} ${result.mode || "Cash"} transfer approved. Sender and receiver ${result.mode || "Cash"} wallets are updated.` : "Transfer rejected. Wallet balances are unchanged.");
  } catch (error) {
    toast(error.message || "Unable to update wallet transfer.");
  }
}

function openTodayDuePayment(loanId) {
  window.__returnToDashboardAfterPayment = true;
  close();
  openPayment(loanId);
}
function render(p = "dashboard", fromHistory = false) {
  const session = getSession();
  if (!session) return showLoginScreen();
  if (!isAdminUser() && ["executives","prefix","closeinactive","reports"].includes(p)) p = "addloan";
  const pageHistoryState = { ...(history.state || {}), loanPortalPage: p };
  if (fromHistory) {
    history.replaceState(pageHistoryState, "", location.href);
  } else if (history.state?.loanPortalPage !== p) {
    if (!history.state?.loanPortalPage) history.replaceState(pageHistoryState, "", location.href);
    else history.pushState(pageHistoryState, "", location.href);
  }
  all("nav a").forEach(a => {
    const active = a.dataset.p === p;
    a.classList.toggle("active", active);
    if (active) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  let h = "";
  let c = get(K.c), a = get(K.a), e = get(K.e), r = get(K.r), w = get(K.w), hist = get(K.h);

  if (p === "profiles") {
    if (DB_ONLINE && !profilesLoadedFromServer) {
      const currentRows = get(K.profiles);
      if (!currentRows.length) {
        refreshProfilesFromServer().then(() => {
          const appRoot = document.getElementById("app");
          if (appRoot) {
            appRoot.innerHTML = renderProfiles();
            bind();
            applyCurrentPageSearch();
          }
        });
        return;
      }
    }

    h = renderProfiles();
  }

  if (p === "dashboard") {
    const allLoans = Array.isArray(get(K.loans)) ? get(K.loans) : [];
    const dashboardLoans = isExecutiveUser()
      ? allLoans.filter(loan =>
          Number(loan.assignedExecutiveId) === Number(session.id) ||
          Number(loan.executive2Id) === Number(session.id) ||
          Number(loan.executive3Id) === Number(session.id) ||
          String(loan.executive || "").trim().toLowerCase() === String(session.name || "").trim().toLowerCase())
      : allLoans;
    const activeLoans = dashboardLoans.filter(loan => String(loan.status || "Active").toLowerCase() === "active");
    const closedLoans = dashboardLoans.filter(loan => ["closed", "inactive"].includes(String(loan.status || "").toLowerCase()));
    const activeLoanValue = activeLoans.reduce((total, loan) => total + Number(loan.loanAmount || 0), 0);
    const scheduledRepayment = activeLoans.reduce((total, loan) => total + Number(loan.repayAmount || 0), 0);
    const walletBalancesAvailable = window.__walletBalancesAvailable === true;
    const walletRows = isAdminUser()
      ? Object.values(w)
      : [w[session.name] || { collected: 0, submitted: 0 }];
    const totalCollected = walletBalancesAvailable ? walletRows.reduce((total, wallet) => total + Number(wallet?.collected || 0), 0) : null;
    const totalSubmitted = walletBalancesAvailable ? walletRows.reduce((total, wallet) => total + Number(wallet?.submitted || 0), 0) : null;
    const inHandCash = walletBalancesAvailable ? (isAdminUser() ? totalCollected - totalSubmitted : Number(w[session.name]?.walletBalance ?? (totalCollected - totalSubmitted))) : null;
    const cashBalance = walletBalancesAvailable ? (isAdminUser() ? walletRows.reduce((total, row) => total + Number(row?.cashBalance || 0), 0) : Number(w[session.name]?.cashBalance ?? inHandCash)) : null;
    const onlineBalance = walletBalancesAvailable ? (isAdminUser() ? walletRows.reduce((total, row) => total + Number(row?.onlineBalance || 0), 0) : Number(w[session.name]?.onlineBalance || 0)) : null;
    const totalBalance = cashBalance === null ? null : cashBalance + onlineBalance;
    const dashboardMoney = amount => amount === null ? "N/A" : money(amount);
    const recentLoans = dashboardLoans.slice().sort((left, right) =>
      (Date.parse(right.savedAt || "") || 0) - (Date.parse(left.savedAt || "") || 0)
    ).slice(0, 5);
    const recentLoanRows = recentLoans.map(loan => {
      const applicant = resolveProfileObject(loan.applicant);
      const executives = loanExecutiveNames(loan) || loan.executive || "—";
      return `<div class="dashboard-loan-row">
        <div><b>${esc(loan.id)} � ${esc(applicant?.name || "—")}</b><small>${esc(loan.savedAt ? formatDateDMY(loan.savedAt) : "")}</small></div>
        <div><b>${money(loan.loanAmount)}</b><small>${esc(loan.tenure || 0)} days</small></div>
        <div><b>${esc(executives)}</b><small>${esc(loan.status || "Active")}</small></div>
        <button class="btn secondary" onclick="viewAddLoan('${esc(String(loan.id))}')">View</button>
      </div>`;
    }).join("");
    const quickActions = isAdminUser()
      ? `<button onclick="addLoanForm()">＋ Create Loan</button><button onclick="render('profiles')">Manage Profiles</button><button onclick="render('reports')">View Reports</button>`
      : `<button onclick="render('addloan')">View My Assigned Loans</button><button onclick="render('profiles')">View Profiles</button>`;
    const greeting = isAdminUser() ? "Loan Administration" : `Welcome, ${esc(session.name || "Executive")}`;

    h = head("Dashboard", "Loan Management") +
      `<div class="welcome card"><div><div class="ey">${greeting}</div><h2>Loan Operations Overview</h2><p>Track loan creation, repayments, assignments, and cash handovers.</p></div><div class="welcome-right">${session ? `<div class="card admin-wallet-top-card" role="button" tabindex="0" aria-label="View cash and online wallet balance" onclick="showAdminWalletDetails()" onkeydown="if(event.key==&quot;Enter&quot;||event.key==&quot; &quot;){event.preventDefault();showAdminWalletDetails()}" style="background:linear-gradient(135deg,#eaf7ef,#d8f0df);color:#145b48"><div class="admin-wallet-title" style="color:#145b48"><span class="admin-wallet-icon">&#8377;</span><span>${esc(session.name || "My Account")} Wallet</span></div><strong style="display:block!important;color:#123f32!important;font-size:25px;line-height:1.2;margin:10px 0 12px">${money(Number(isAdminUser() ? w[session.name]?.adminBalance || 0 : w[session.name]?.walletBalance || 0))}</strong>${isAdminUser() ? `<button class="btn" type="button" onclick="event.stopPropagation();addAdminWalletAmount()" style="display:flex;align-items:center;gap:6px;padding:8px 11px;border:0;border-radius:9px;background:#187c48;color:#fff;font-size:11px;font-weight:750"><span aria-hidden="true">+</span> Add Amount</button>` : `<button class="btn" type="button" onclick="event.stopPropagation();sendExecutiveWalletAmount()" style="display:flex;align-items:center;gap:6px;padding:8px 11px;border:0;border-radius:9px;background:#187c48;color:#fff;font-size:11px;font-weight:750"><span aria-hidden="true">&#8599;</span> Send to Admin</button>`}</div>` : ""}<button class="btn secondary" type="button" onclick="convertWalletMode()">Convert Cash / Online</button><div class="dash-date">${formatDateDMY(new Date())}</div></div></div>
       <div class="dashboard-today-grid">
         <div class="card dashboard-today-card due" onclick="showTodayDueList()" role="button" tabindex="0"><span>Today Due</span><strong id="todayDueTotal"><span class="dashboard-metric-spinner" role="status" aria-label="Loading"></span></strong><small id="todayDueCount">Scheduled payments</small></div>
         <div class="card dashboard-today-card collected" onclick="showTodayReceiptDetails('all')" role="button" tabindex="0"><span>Today Collected</span><strong id="todayCollectedTotal"><span class="dashboard-metric-spinner" role="status" aria-label="Loading"></span></strong><small id="todayCollectedCount">Receipts recorded today</small></div>
         <div class="card dashboard-today-card pending" onclick="showTodayPendingDetails()" role="button" tabindex="0"><span>Today Pending</span><strong id="todayPendingTotal"><span class="dashboard-metric-spinner" role="status" aria-label="Loading"></span></strong><small id="todayPendingCount">Outstanding dues, including arrears</small></div>
         <div class="card dashboard-today-card cashbook" onclick="render('transactions')" role="button" tabindex="0"><span>Cash Book</span><strong>Open ledger</strong><small>View cash entries and transactions</small></div>
       </div>
       <section class="dashboard-breakdown-section">
         <div class="dashboard-breakdown-heading"><div class="ey">Today's Collection Breakdown</div></div>
         <div class="dashboard-breakdown-grid">
           <div class="card dashboard-breakdown-card emi" onclick="showTodayReceiptDetails('emi')"><span>EMI Collected</span><strong id="emiCollectedTotal"><span class="dashboard-metric-spinner" role="status" aria-label="Loading"></span></strong><small>EMI receipts recorded today</small></div>
           <div class="card dashboard-breakdown-card penalty-collected" onclick="showTodayReceiptDetails('penalty')"><span>Penalty Collected</span><strong id="penaltyCollectedTotal"><span class="dashboard-metric-spinner" role="status" aria-label="Loading"></span></strong><small>Penalty receipts recorded today</small></div>
           <div class="card dashboard-breakdown-card penalty-due" onclick="showTodayPenaltyDueDetails()"><span>Penalty Due</span><strong id="penaltyDueTotal"><span class="dashboard-metric-spinner" role="status" aria-label="Loading"></span></strong><small>Unpaid penalty balance</small></div>
         </div>
       </section>
       <section class="dashboard-balance-section">
         <div class="dashboard-balance-heading"><div><div class="ey">Current Funds</div><h2>Account Balance</h2></div><small>Total = Cash + Online</small></div>
         <div class="dashboard-balance-grid">
           <div class="card dashboard-balance-card total" onclick="showDashboardBalanceDetails('total')"><span>Total Balance</span><strong>${dashboardMoney(totalBalance)}</strong><small>${walletBalancesAvailable ? "Cash plus Online funds" : "Wallet data unavailable"}</small></div>
           <div class="card dashboard-balance-card cash" onclick="showDashboardBalanceDetails('cash')"><span>Cash Balance</span><strong>${dashboardMoney(cashBalance)}</strong><small>${walletBalancesAvailable ? "Cash currently in hand" : "Wallet data unavailable"}</small></div>
           <div class="card dashboard-balance-card bank" onclick="showDashboardBalanceDetails('online')"><span>Online Balance</span><strong>${dashboardMoney(onlineBalance)}</strong><small>UPI / bank wallet funds</small></div>
         </div>
       </section>
       <div class="stats dashboard-stats">
         <div class="card stat" onclick="render('addloan')" style="cursor:pointer"><span>Active Loans</span><strong>${activeLoans.length}</strong><small>Loans currently in repayment</small></div>
         <div class="card stat" onclick="render('addloan')" style="cursor:pointer"><span>Active Loan Value</span><strong>${money(activeLoanValue)}</strong><small>Principal issued</small></div>
         <div class="card stat" onclick="render('addloan')" style="cursor:pointer"><span>Scheduled Repayment</span><strong>${money(scheduledRepayment)}</strong><small>Repay amount for active loans</small></div>
         <div class="card stat" onclick="render('closeinactive')" style="cursor:pointer"><span>Closed / Inactive</span><strong>${closedLoans.length}</strong><small>Completed or inactive loans</small></div>
         <div class="card stat" onclick="showDashboardWalletDetails()" style="cursor:pointer"><span>Total Collected</span><strong>${dashboardMoney(totalCollected)}</strong><small>${walletBalancesAvailable ? (isAdminUser() ? "Across all executives" : "Collected by you") : "Wallet data unavailable"}</small></div>
         <div class="card stat" onclick="showDashboardWalletDetails()" style="cursor:pointer"><span>Received by Admin</span><strong>${dashboardMoney(totalSubmitted)}</strong><small>${walletBalancesAvailable ? `Cash handed over${isAdminUser() ? "" : " by you"}` : "Wallet data unavailable"}</small></div>
       </div>
       <div class="dashboard-panels">
         <section class="card dashboard-loans"><div class="dash-title"><b>${isAdminUser() ? "Recent Loans" : "My Assigned Loans"}</b><button class="dashboard-link" onclick="render('addloan')">View all loans</button></div>
           ${recentLoanRows || `<div class="dashboard-empty">No loans to display yet. ${isAdminUser() ? "Create a loan to get started." : "No loans are currently assigned to you."}</div>`}
         </section>
         <section class="card dash-card"><div class="dash-title"><b>Next Steps</b><span>${isAdminUser() ? "Loan workflow" : "Your workspace"}</span></div><div class="quick-actions">${quickActions}</div></section>
       </div>`;
  }

  // Executive Wallet & Collection Section
  if (p === "wallet") {
    let walletRows = e.map(exItem => {
      let exData = w[exItem.name] || { collected: 0, submitted: 0 };
      let inHand = exData.collected - exData.submitted;
      return `<tr>
        <td><b>${esc(exItem.name)}</b></td>
        <td>${money(exData.collected)}</td>
        <td>${money(exData.submitted)}</td>
        <td><b style="color:${inHand > 0 ? '#c32c39' : '#187c48'}">${money(inHand)}</b></td>
        <td>
          <button class="btn success" onclick="collectEMIDialog('${esc(exItem.name)}')">＋ Collect EMI</button>
          <button class="btn primary" onclick="receiveCashDialog('${esc(exItem.name)}', ${inHand})">↪ Receive Cash</button>
        </td>
      </tr>`;
    }).join("");

    let historyRows = hist.slice().reverse().map((hItem, idx) => `<tr>
      <td>${hist.length - idx}</td>
      <td><b>${esc(hItem.executive)}</b></td>
      <td><b style="color:#187c48">${money(hItem.amount)}</b></td>
      <td>${hItem.date}</td>
      <td><span class="badge active">${hItem.mode}</span></td>
      <td>${esc(hItem.remarks || "N/A")}</td>
    </tr>`).join("");

    h = head("Executive Wallet & Cash Handover", "Collection Management") +
      tableCard("Executive Wallet Summary", ["Executive Name", "Total Collected", "Submitted to Admin", "Cash In Hand", "Action"], walletRows, "wt") +
      `<br>` +
      tableCard("Payment Received History (Admin Log)", ["#", "Executive Name", "Amount Received", "Date", "Payment Mode", "Remarks"], historyRows, "ht");
  }

  if (p === "prefix") {
    let d = get(K.p);
    h = head("Loan Plans", "Loan Configuration", `<button class="btn primary top-add-btn" onclick="customizedLoanForm()">＋ Add Loan</button>`) +
      tableCard("Loan Plans", ["ID", "Plan Name", "Frequency", "Loan Type", "Given Amount", "Repay Amount", "EMI", "Tenure", "Action"], d.map(x => `<tr><td>${x.id}</td><td><b>${esc(x.planName || x.type)}</b></td><td>${esc(x.frequency === "custom days" ? `Every ${x.customDays} days` : (x.frequency || "daily").replace(/^./,c=>c.toUpperCase()))}</td><td>${esc(x.type)}</td><td>${money(x.amount)}</td><td>${money(x.repay)}</td><td>${money(x.emi)}</td><td>${x.tenure} Days</td><td><button class="btn secondary" onclick="prefixForm('${x.id}')">Edit</button> <button class="btn danger" onclick="deletePrefixLoan('${x.id}')">Delete</button></td></tr>`).join(""), "pt");
  }

  if (p === "customers") {
    let d = get(K.c);
    h = head("Customers", "Customer Management", `<button class="btn primary" onclick="customerForm()">＋ Add Customer</button>`) + tableCard("Customer List", ["#", "Customer Name", "Executive Name", "Status", "Action"], d.map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.name)}</b></td><td>${esc(x.executive)}</td><td>${badge(x.status)}</td><td><button class="btn secondary" onclick="viewCustomer('${x.id}')">View</button> <button class="btn secondary" onclick="customerForm('${x.id}')">Edit</button> <button class="btn danger" onclick="del(K.c,'${x.id}','customers')">Delete</button></td></tr>`).join(""), "ct");
  }

  if (p === "executives") {
    if (!isAdminUser()) return render("addloan");
    const allExecs = get(K.e);
    const d = showInactiveExecutives ? allExecs : allExecs.filter(x => String(x.status || "Active") === "Active");
    const toggle = `<label class="status-toggle"><input type="checkbox" ${showInactiveExecutives ? "checked" : ""} onchange="toggleExecutiveStatus(this.checked)"><span></span><b>${showInactiveExecutives ? "Active + Inactive" : "Active Only"}</b></label>`;
    const rows = d.map(x => {
      const isSuperAdminAccount = String(x.role || "").trim().toLowerCase() === "superadmin";
      const canManageAccount = !isSuperAdminAccount || isSuperAdminUser();
      const isOwnSuperAdminAccount = isSuperAdminAccount && Number(getSession()?.id) === Number(x.executive_id ?? x.id);
      const statusAction = String(x.status) === "Active"
        ? (isOwnSuperAdminAccount ? "" : `<button class="btn danger" onclick="del(K.e,'${esc(x.id)}','executives')">Inactive</button>`)
        : `<button class="btn success" onclick="setExecutiveActive('${esc(x.id)}')">Activate</button>`;
      return `<tr><td>${esc(x.executive_id ?? x.id)}</td><td><b>${esc(x.name)}</b></td><td>${esc(x.phone)}</td><td>${badge(x.status)}</td><td>${esc(x.role || "Executive")}</td><td><div class="executive-row-actions"><button class="btn secondary" onclick="showExecutiveLoginInfo('${esc(x.id)}')">Login Info</button><button class="btn secondary" onclick="viewExec('${esc(x.id)}')">View</button> ${canManageAccount ? `<button class="btn secondary" onclick="execForm('${esc(x.id)}')">Edit</button> ${statusAction}` : ""}</div></td></tr>`;
    }).join("");
    h = head("Executive", "Team Management", `<div style="display:flex;align-items:center;gap:12px">${toggle}<button class="btn primary" onclick="execForm()">＋ Add Executive</button></div>`) + tableCard("Executive List", ["ID", "Name", "Phone Number", "Status", "Role", "Action"], rows, "et");
  }

  if (p === "applications") {
    let d = get(K.a);
    h = head("Loan Application", "Applications") + tableCard("All Applications", ["Customer Name", "Executive Name", "Given Amount", "Status", "Action"], d.map(x => `<tr><td><b>${x.customer}</b></td><td>${x.executive}</td><td>${money(x.amount)}</td><td>${badge(x.status)}</td><td><button class="btn secondary" onclick="viewApp('${x.id}')">View</button> <button class="btn success" onclick="approve('${x.id}')">Approve</button> <button class="btn danger" onclick="reject('${x.id}')">Reject</button></td></tr>`).join(""), "at");
  }

  if (p === "rejected") {
    let d = get(K.r);
    h = head("Reject Loan", "Rejected Applications") + tableCard("Rejected Loan List", ["Customer Name", "Executive Name", "Given Amount", "Status", "Action"], d.map(x => `<tr><td>${x.customer}</td><td>${x.executive}</td><td>${money(x.amount)}</td><td>${badge("Rejected")}</td><td><button class="btn secondary" onclick="viewApp('${x.id}',true)">View</button> <button class="btn success" onclick="approveRejected('${x.id}')">Approve</button></td></tr>`).join(""), "rt");
  }


  if (p === "transactions") {
    if (!get(K.transactions).length && DB_ONLINE && !window.__transactionsLoaded) {
      window.__transactionsLoaded = true;
      refreshTransactionsFromServer().then(() => {
        const appRoot = document.getElementById("app");
        if (appRoot) { render("transactions"); }
      }).catch(error => { window.__transactionsLoaded = false; toast(error.message || "Unable to load transactions."); });
      h = head("Cash Book", "Transaction Management", `<button class="btn primary top-add-btn" onclick="newTransactionForm()">＋ New Transaction</button>`) + `<div class="card"><div class="empty-state" style="padding:28px;text-align:center;color:#77869a">Loading transactions...</div></div>`;
    } else {
      const rows = (get(K.transactions) || []).map(x => `<tr>
        <td>${esc(x.date || "—")}</td>
        <td><b>${esc(x.fromName || "—")}</b>${x.fromAc ? `<small class="tx-id">ID: ${esc(x.fromAc)}</small>` : ""}</td>
        <td><b>${esc(x.toName || "—")}</b>${x.toAc ? `<small class="tx-id">ID: ${esc(x.toAc)}</small>` : ""}</td>
        <td>${esc(x.fromLoan || "—")}</td>
        <td>${esc(x.toLoan || "—")}</td>
        <td><b>${money(x.amount)}</b></td>
        <td>${x.loanCreditAmount !== null && x.loanCreditAmount !== undefined ? `<b>${money(x.loanCreditAmount)}</b>` : "�"}</td>
        <td>${esc(x.remark || "—")}</td>
      </tr>`).join("");
      h = head("Cash Book", "Transaction Management", `<button class="btn primary top-add-btn" onclick="newTransactionForm()">＋ New Transaction</button>`) +
        tableCard("Cash Book Entries", ["Date", "From A/C", "To A/C", "From Loan", "To Loan", "Amount", "Loan Credit", "Remark"], rows || "", "transactionTable");
    }
  }

  if (p === "addloan") {
    const session = getSession();
    let d = get(K.loans).filter(x => String(x.status || "Active") === "Active").sort((a,b) => { const aId = Number(String(a.id).match(/(\d+)$/)?.[1] || a.id) || 0; const bId = Number(String(b.id).match(/(\d+)$/)?.[1] || b.id) || 0; return aId - bId || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }); });
    if (isExecutiveUser()) d = d.filter(x => Number(x.assignedExecutiveId) === Number(session.id) || Number(x.executive2Id) === Number(session.id) || Number(x.executive3Id) === Number(session.id) || String(x.executive || "").trim().toLowerCase() === String(session.name || "").trim().toLowerCase());
    const loanRows = (d || []).map((x, index) => {
      const applicant = resolveProfileObject(x.applicant);
      const actions = isAdminUser()
        ? `<button class="btn payment-action" onclick="openPayment('${esc(String(x.id))}')">Payment</button> <button class="btn secondary" onclick="viewAddLoan('${esc(String(x.id))}')">View</button> <button class="btn danger" onclick="deleteAddLoan('${esc(String(x.id))}')">Delete</button>`
        : `<button class="btn payment-action" onclick="openPayment('${esc(String(x.id))}')">Payment</button> <button class="btn secondary" onclick="viewAddLoan('${esc(String(x.id))}')">View</button>`;
      return `<tr><td>${esc(x.id)}</td><td><b>${esc(applicant?.name || "—")}</b></td><td><span data-loan-balance="${index}">${money(x.repayAmount)}</span></td><td><span data-loan-days="${index}" data-loan-original-days="${Number(x.tenure) || 0}" data-loan-original-repay="${Number(x.repayAmount) || 0}" data-loan-emi="${Number(x.emi) || 0}">${esc(x.tenure)} Days</span></td><td>${esc(x.executive)}</td><td>${actions}</td></tr>`;
    }).join("");
    const title = isExecutiveUser() ? "My Assigned Loans" : "Add Loan";
    h = head(title, isExecutiveUser() ? "Assigned Customer Loans" : "Loan Creation", isAdminUser() ? `<button class="btn primary top-add-btn" onclick="addLoanForm()">＋ New Loan</button>` : "") +
      tableCard("Active Loan List", ["Loan ID", "Applicant", "Repay Amount", "Tenure", "Executive", "Action"], loanRows, "alt");
  }

  if (p === "pendingloans") {
    if (!isAdminUser()) return render("addloan");
    const pending = get(K.loans).filter(x => String(x.status || "").toLowerCase() === "pending");
    const rows = pending.map(x => {
      const applicant = resolveProfileObject(x.applicant);
      const canApprove = isSuperAdminUser() || Number(x.loanAmount) <= 30000;
      return `<tr><td>${esc(x.id)}</td><td><b>${esc(applicant?.name || "-")}</b></td><td>${money(x.loanAmount)}</td><td>${esc(x.executive || "-")}</td><td>${badge("Pending")}</td><td>${canApprove ? `<button class="btn success" onclick="approveAddedLoan('${esc(String(x.id))}')">Approve &amp; Disburse</button>` : `<small>Requires Super Admin</small>`} <button class="btn secondary" onclick="viewAddLoan('${esc(String(x.id))}')">View</button></td></tr>`;
    }).join("");
    h = head("Pending Approvals", "Loan disbursements and executive wallet transfers") + tableCard("Awaiting Loan Approval", ["Loan ID", "Applicant", "Given Amount", "Executive", "Status", "Action"], rows, "pendingloanstable") + `<div id="walletTransferApprovals" style="margin-top:16px"></div>`;
  }

  if (p === "closeinactive") {
    if (!isAdminUser()) return render("addloan");
    let d = get(K.loans).filter(x => ["Closed", "Inactive"].includes(String(x.status || ""))).sort((a,b)=>(Date.parse(b.savedAt||"")||0)-(Date.parse(a.savedAt||"")||0));
    const loanRows = (d || []).map((x, index) => {
      const applicant = resolveProfileObject(x.applicant);
      const status = String(x.status || "Inactive");
      return `<tr><td>${esc(x.id)}</td><td><b>${esc(applicant?.name || "—")}</b></td><td>${money(x.loanAmount)}</td><td>${money(x.repayAmount)}</td><td>${esc(x.executive)}</td><td>${badge(status)}</td><td><button class="btn primary" onclick="newLoanFromInactive('${esc(String(x.id))}')">New Loan</button> <button class="btn secondary" onclick="viewAddLoan('${esc(String(x.id))}')">View</button></td></tr>`;
    }).join("");
    h = head("Close & Inactive", "Closed / Inactive Loans") +
      tableCard("Closed & Inactive Loan List", ["Loan ID", "Applicant", "Given Amount", "Repay Amount", "Executive", "Status", "Action"], loanRows, "cilt");
  }

  if (p === "merged") {
    let d = get(K.m);
    h = head("Merged", "Loan Management", `<button class="btn primary" onclick="mergeForm()">＋ Add</button>`) + tableCard("Merged Loan List", ["Old Loan ID", "Customer Name", "Given Amount", "Balance", "New Given Amount", "Executive", "Action"], d.map(x => `<tr><td>${x.oldLoanId}</td><td>${x.customer}</td><td>${money(x.loanAmount)}</td><td>${money(x.balance)}</td><td>${money(x.newLoanAmount)}</td><td>${x.executive}</td><td><button class="btn secondary" onclick="viewMerged('${x.id}')">View</button> <button class="btn secondary" onclick="mergeForm('${x.id}')">Edit</button> <button class="btn danger" onclick="del(K.m,'${x.id}','merged')">Delete</button></td></tr>`).join(""), "mt");
  }

  if (p === "reports") {
    loadReportAccounts();
    return;
  }

  $("#app").innerHTML = `<div class="content">${h}</div>`;
  bind();
  if (p === "addloan") {
    const loanTable = $("#alt");
    const loanIdHeader = loanTable?.querySelector("thead th");
    const loanBody = loanTable?.tBodies[0];
    if (loanIdHeader && loanBody) {
      loanIdHeader.classList.add("sortable-header");
      loanIdHeader.title = "Click to sort Loan ID";
      let ascending = true;
      loanIdHeader.addEventListener("click", event => {
        if (event.target.closest(".column-filter")) return;
        ascending = !ascending;
        const rows = [...loanBody.rows];
        rows.sort((left, right) => {
          const leftId = Number(String(left.cells[0].textContent.trim()).match(/(\d+)$/)?.[1] || left.cells[0].textContent) || 0;
          const rightId = Number(String(right.cells[0].textContent.trim()).match(/(\d+)$/)?.[1] || right.cells[0].textContent) || 0;
          const result = leftId - rightId || left.cells[0].textContent.trim().localeCompare(right.cells[0].textContent.trim(), undefined, { numeric: true });
          return ascending ? result : -result;
        });
        loanBody.replaceChildren(...rows);
        applyCurrentPageSearch();
      });
    }
  }
  applyCurrentPageSearch();
  if (p === "addloan" && DB_ONLINE) loadActiveLoanSummaries();
  if (p === "pendingloans" && isAdminUser()) loadPendingWalletTransfers();
  if (p === "dashboard") refreshTodayDue();
}

// Bind Events & Actions
function installColumnFilters() {
  all("#app table").forEach(table => {
    const headers = [...table.querySelectorAll("thead th")];
    headers.forEach((th, column) => {
      if (th.querySelector(".column-filter")) return;
      const input = document.createElement("input");
      input.type = "search";
      input.className = "column-filter";
      input.placeholder = "Filter";
      input.setAttribute("aria-label", `Filter ${th.textContent.trim()}`);
      input.addEventListener("input", applyCurrentPageSearch);
      th.appendChild(input);
    });
  });
}
function bind() {
  applyResponsiveTableCards();
  installColumnFilters();
  all(".find").forEach(i => i.oninput = applyCurrentPageSearch);
  all(".close").forEach(x => x.onclick = close);
}

function applyResponsiveTableCards() {
  all("#app table").forEach(table => {
    const headers = [...table.querySelectorAll("thead th")].map(header => header.textContent.trim());
    if (!headers.length) return;

    table.querySelectorAll("tbody tr").forEach(row => {
      [...row.cells].forEach((cell, index) => {
        if (cell.colSpan > 1 || cell.hasAttribute("data-label")) return;
        cell.setAttribute("data-label", headers[index] || "");
      });
    });
  });
}

function modal(inner) { $("#modal").innerHTML = `<div class="box">${inner}</div>`; $("#modal").classList.add("open"); }
function close() { $("#modal").classList.remove("open", "drawer-mode"); $("#modal").innerHTML = ""; }

// Handover Cash Dialog (Receive Cash from Executive)
function receiveCashDialog(execName, maxBal) {
  modal(`<div class="mhead"><h2>Receive Cash from ${esc(execName)}</h2><button class="close">×</button></div>
    <form class="form" id="cashForm">
      <div class="grid">
        ${field("Executive", "executive", execName, "text")}
        ${num("Amount Received", "amount", maxBal)}
        ${field("Date", "date", new Date().toISOString().slice(0, 10), "date")}
        ${sel("Payment Mode", "mode", ["Cash", "UPI / Bank Transfer", "Cheque"], "Cash")}
        ${field("Remarks / Notes", "remarks", "Cash collected from Executive", "text", true)}
      </div>
      <div class="formfoot">
        <button type="button" class="btn secondary close">Cancel</button>
        <button class="btn primary">Confirm Receipt</button>
      </div>
    </form>`);

  $("#cashForm").onsubmit = e => {
    e.preventDefault();
    let f = new FormData(e.target);
    let amt = +f.get("amount");
    if (amt <= 0) return toast("Enter valid amount");

    let wallet = get(K.w);
    if (!wallet[execName]) wallet[execName] = { collected: 0, submitted: 0 };
    wallet[execName].submitted += amt;
    put(K.w, wallet);

    let hist = get(K.h);
    hist.push({
      id: "H" + (hist.length + 101),
      executive: execName,
      amount: amt,
      date: f.get("date"),
      mode: f.get("mode"),
      remarks: f.get("remarks")
    });
    put(K.h, hist);

    close();
    render("wallet");
    toast(`Received ${money(amt)} from ${execName}`);
  };
}

// Executive Collects EMI Dialog (Simulate Customer Payment)
function collectEMIDialog(execName) {
  const allLoans=(get(K.loans)||[]).filter(loan=>{const assigned=loanExecutiveNames(loan).split(',').map(name=>name.trim()).filter(Boolean);return !assigned.length||assigned.includes(execName);});
  const session=getSession(),dateValue=new Date().toISOString().slice(0,10);
  modal(`<div class="mhead"><div><div class="ey">Collection Management</div><h2>Collect EMI - ${esc(execName)}</h2></div><button class="close">x</button></div><div class="emi-collection-list-wrap"><div id="emiCollectionList" class="emi-collection-list"><div class="dashboard-empty"><span class="dashboard-metric-spinner"></span> Loading customer dues...</div></div></div><form class="form" id="emiForm"><input type="hidden" name="loanId"><div class="grid"><div class="field"><label>Selected Customer</label><input name="customerName" readonly placeholder="Choose a customer above"></div>${num("EMI Amount Collected","amount",0)}<div class="field"><label>Payment Mode</label><select name="paymentMode" required><option value="">Select payment mode</option><option value="Cash">Cash</option><option value="UPI">UPI</option><option value="Bank">Bank</option></select></div>${field("Date","date",dateValue,"date")}</div><div class="formfoot"><button type="button" class="btn secondary close">Cancel</button><button class="btn success">Add to Executive Wallet</button></div></form>`);
  const form=$("#emiForm"),listHost=$("#emiCollectionList");if(!form||!listHost)return;
  const amountInput=form.elements.namedItem("amount");
  form.onsubmit=e=>{e.preventDefault();const amount=Number(amountInput.value),paymentMode=form.elements.namedItem("paymentMode").value;if(!form.elements.namedItem("loanId").value)return toast("Select a customer first.");if(amount<=0)return toast("Enter valid amount");if(!paymentMode)return toast("Select payment mode.");const wallet=get(K.w);if(!wallet[execName])wallet[execName]={collected:0,submitted:0};wallet[execName].collected+=amount;wallet[execName].collectionModes=wallet[execName].collectionModes||{Cash:0,UPI:0,Bank:0};wallet[execName].collectionModes[paymentMode]=(Number(wallet[execName].collectionModes[paymentMode])||0)+amount;wallet[execName].collections=wallet[execName].collections||[];wallet[execName].collections.push({loanId:form.elements.namedItem("loanId").value,customer:form.elements.namedItem("customerName").value,amount,paymentMode,date:form.elements.namedItem("date").value});put(K.w,wallet);close();render("wallet");toast(`Collected ${money(amount)} via ${paymentMode} added to ${execName}'s wallet`);};
  (async()=>{
    const rows=await Promise.all(allLoans.map(async loan=>{
      const applicant=resolveProfileObject(loan.applicant)||{},profile=applicant.id?findProfileById(applicant.id):null,person={...(profile||{}),...applicant};let history=[],historyLoaded=!DB_ONLINE;
      if(DB_ONLINE){try{const query=new URLSearchParams({executiveId:String(session?.id||"")}),response=await apiFetch(`/api/payments/loan/${encodeURIComponent(loan.id)}?${query.toString()}`),data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Could not load customer dues");history=Array.isArray(data.history)?data.history:[];historyLoaded=true;}catch(error){console.warn("Unable to load EMI details",loan.id,error);}}
      const open=history.filter(item=>Math.max(0,Number(item.paying_amount||0)-Number(item.receiving_amount||0))>0&&!['Closed','Cancelled'].includes(String(item.status||''))).sort((a,b)=>String(a.payment_date||'').localeCompare(String(b.payment_date||'')));
      const pending=historyLoaded?open.reduce((sum,item)=>sum+Math.max(0,Number(item.paying_amount||0)-Number(item.receiving_amount||0)),0):Number(loan.repayAmount||0),today=new Date(`${dateValue}T00:00:00`);
      const addressParts=String(person.address||"").split(",").map(part=>part.trim()).filter(Boolean);
      const routeName=String(person.routeName||person.route_name||(addressParts.length>1?addressParts[addressParts.length-2]:addressParts[0])||"Unassigned Route").trim();
      const overdue=open.reduce((max,item)=>{const due=new Date(`${String(item.payment_date||'').slice(0,10)}T00:00:00`);return due<today?Math.max(max,Math.floor((today-due)/86400000)):max;},0),collectAmount=open[0]?Math.max(0,Number(open[0].paying_amount||0)-Number(open[0].receiving_amount||0)):Number(loan.emi||0),emiAmount=Number(loan.emi||open[0]?.paying_amount||0);
      return {loan,person,routeName,phone:person.phone||person.mobile||"",image:person.selfImage?.dataUrl||"",id:String(person.id||""),emi:emiAmount,collectAmount,pending,overdue};
    }));
    if(!document.getElementById("emiCollectionList"))return;const dueRows=rows.filter(row=>row.pending>0||!DB_ONLINE);window.__emiCollectionRows=dueRows;
    const routeGroups=new Map();
    [...dueRows].sort((a,b)=>a.routeName.localeCompare(b.routeName)||String(a.person.name||"").localeCompare(String(b.person.name||""))).forEach(row=>{if(!routeGroups.has(row.routeName))routeGroups.set(row.routeName,[]);routeGroups.get(row.routeName).push(row);});
    listHost.innerHTML=dueRows.length?`<div class="emi-route-groups">${[...routeGroups.entries()].map(([route,routeRows])=>`<section class="emi-route-group"><div class="emi-route-heading"><b>${esc(route)}</b><span>${routeRows.length} customer${routeRows.length===1?"":"s"}</span></div><div class="table emi-collection-table"><table><thead><tr><th>Customer</th><th>Mobile</th><th>EMI Amount</th><th>Pending Amount</th><th>Overdue Days</th><th>Action</th></tr></thead><tbody>${routeRows.map(row=>{const index=dueRows.indexOf(row),initials=String(row.person.name||"Customer").trim().split(/\s+/).map(part=>part[0]).join("").slice(0,2).toUpperCase();return `<tr><td><div class="emi-customer-cell"><div class="emi-customer-avatar"><img data-emi-image-id="${esc(row.id)}" data-image-data="${esc(row.image)}" src="${esc(row.image)}" alt="" style="display:${row.image?"block":"none"}"><span class="loan-person-photo-fallback" style="display:${row.image?"none":"flex"}">${esc(initials)}</span></div><div><b>${esc(row.person.name||"Customer")}</b><small>Loan ${esc(row.loan.id||"")}</small></div></div></td><td>${esc(row.phone||"-")}</td><td><b>${money(row.emi)}</b></td><td>${money(row.pending)}</td><td><span class="emi-overdue-badge ${row.overdue?"late":"current"}">${row.overdue} days</span></td><td><button type="button" class="btn success" onclick="selectEMICollectionCustomer(${index})">Select</button></td></tr>`;}).join("")}</tbody></table></div></section>`).join("")}</div>`:'<div class="dashboard-empty">No pending EMI customers found for this executive.</div>';

    all('[data-emi-image-id]').forEach(img=>loadLoanProfileSelfImage(img.dataset.emiImageId,img));
  })();
}
function selectEMICollectionCustomer(index){const row=window.__emiCollectionRows?.[Number(index)],form=$("#emiForm");if(!row||!form)return;form.elements.namedItem("loanId").value=String(row.loan.id||"");form.elements.namedItem("customerName").value=row.person.name||"Customer";form.elements.namedItem("amount").value=Number(row.collectAmount||row.emi||0);}

// Executive Form
function hasExecutiveUsernameConflict(username, excludeId = null) {
  const candidate = String(username ?? "").trim().toLowerCase();
  if (!candidate) return false;
  return (get(K.e) || []).some(v => {
    if (excludeId !== null && String(v.id) === String(excludeId)) return false;
    const current = String(v.username || "").trim().toLowerCase();
    return current && current === candidate;
  });
}

function execForm(id) {
  const x = id ? get(K.e).find(v => String(v.id) === String(id)) : {};
  const existingImage = x?.photo?.dataUrl || x?.photo?.data_url || x?.selfImage?.dataUrl || "";
  const isFamily = String(x?.role || "").toUpperCase() === "NRE";

  modal(`<div class="mhead"><h2>${id ? "Edit" : "Add"} Executive</h2><button class="close">×</button></div>
  <form class="form" id="ef">
    <div class="grid">
      ${id ? `<div class="field"><label>Executive ID</label><input type="text" value="${esc(x.executive_id ?? x.id ?? "")}" readonly disabled></div>` : ""}
      ${field("Name", "name", x.name || "")}
      ${field("Phone Number", "phone", x.phone || "")}
      ${field("Email", "email", x.email || "")}
      ${field("Username", "username", x.username || "")}
      <div class="field"><label>Password</label><div class="password-wrap"><input id="execPassword" type="password" name="password" value="${esc(x.password || "")}" required><button type="button" class="password-eye" onclick="togglePasswordVisibility('execPassword',this)" aria-label="Show password">👁</button></div></div>
      ${field("Joining Date", "joining", x.joining || "", "date")}
      ${sel("Status", "status", ["Active", "On Leave", "Inactive", "Resigned"], x.status)}
      ${id && isFamily
        ? `<div class="field"><label>Role</label><input type="text" value="NRE (Family)" readonly></div>`
        : `<div class="field"><label>Role</label><label class="check-row"><input type="checkbox" name="isAdmin" ${String(x.role || "Executive").toLowerCase()==="admin" ? "checked" : ""}> Admin</label>${(!id || isSuperAdminUser()) ? `<label class="check-row"><input type="checkbox" name="isSuperAdmin" ${String(x.role || "").toLowerCase()==="superadmin" ? "checked" : ""}> Super Admin</label>` : ""}</div>
           ${!id ? `<div class="field"><label>Family</label><label class="check-row"><input type="checkbox" name="family" id="familyExecutive"> Family</label><small class="file-help">Family records use Role = NRE, have no login credentials, and cannot log in.</small></div>` : ""}`}
      <div class="field"><label>Executive Photo (Optional)</label><input type="file" name="photo" accept="image/*">${existingImage ? `<img id="executivePhotoPreview" class="executive-edit-photo" src="${esc(existingImage)}" alt="Existing Executive Photo">` : `<div id="executivePhotoPreview" class="profile-image-empty">No photo uploaded</div>`}<small class="file-help">JPG, JPEG, PNG, WEBP, GIF or BMP • Maximum 1 MB${existingImage ? " • Existing photo will be kept if no new photo is selected" : ""}</small></div>
    </div>
    <div class="formfoot"><button type="button" class="btn secondary close">Cancel</button><button class="btn primary">Save Executive</button></div>
  </form>`);

  const formEl = $("#ef");
  const familyCheck = formEl.querySelector('[name="family"]');
  const adminCheck = formEl.querySelector('[name="isAdmin"]');
  const superAdminCheck = formEl.querySelector('[name="isSuperAdmin"]');

  function syncFamilyUI() {
    const family = isFamily || Boolean(familyCheck?.checked);
    const userInput = formEl.querySelector('[name="username"]');
    const passInput = formEl.querySelector('[name="password"]');
    if (userInput) {
      userInput.disabled = family;
      userInput.required = !family;
      if (family) userInput.value = "";
    }
    if (passInput) {
      passInput.disabled = family;
      passInput.required = !family;
      if (family) passInput.value = "";
    }
    if (adminCheck) adminCheck.disabled = family;
    if (superAdminCheck) superAdminCheck.disabled = family;
  }
  adminCheck?.addEventListener("change", () => { if (adminCheck.checked && superAdminCheck) superAdminCheck.checked = false; });
  superAdminCheck?.addEventListener("change", () => { if (superAdminCheck.checked && adminCheck) adminCheck.checked = false; });
  familyCheck?.addEventListener("change", syncFamilyUI);
  syncFamilyUI();

  const executivePhotoInput = formEl.querySelector('input[name="photo"]');
  executivePhotoInput?.addEventListener('change', () => {
    const file = executivePhotoInput.files?.[0];
    if (!file || !hasSelectedFile(file)) return;
    const url = URL.createObjectURL(file);
    const preview = $("#executivePhotoPreview");
    if (preview) {
      if (preview.tagName === 'IMG' && preview.src.startsWith('blob:')) URL.revokeObjectURL(preview.src);
      preview.outerHTML = `<img id="executivePhotoPreview" class="executive-edit-photo" src="${esc(url)}" alt="New Executive Photo">`;
    }
  });

  formEl.onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), d = get(K.e), o = Object.fromEntries(f);
    if(!validatePhone(o.phone)) return toast("Enter valid 10-digit Phone Number!");
    const family = isFamily || (!id && f.get("family") === "on");
    if (!family && (!o.username || !o.password)) return toast("Username and password are required.");
    if (!family && hasExecutiveUsernameConflict(o.username, id)) return toast("This username is already in use. Please choose a different username.");
    const photoFile = f.get("photo");
    if (!validateUpload(photoFile, "Executive Photo", true)) return;
    if (hasSelectedFile(photoFile) && photoFile.size > 1024 * 1024) return;

    const newPhoto = hasSelectedFile(photoFile) ? await fileMetaWithData(photoFile, null) : null;
    const old = id ? d.find(v => String(v.id) === String(id)) : null;
    const payload = {
      id: id ? (old?.executive_code || old?.id || id) : "",
      name: o.name,
      phone: o.phone,
      email: o.email,
      username: family ? "" : o.username,
      password: family ? "" : o.password,
      joining: o.joining,
      status: o.status || "Active",
      role: family ? "NRE" : (f.get("isSuperAdmin") === "on" ? "SuperAdmin" : f.get("isAdmin") === "on" ? "Admin" : "Executive"),
      family,
      photo: newPhoto || old?.photo || old?.selfImage || null
    };

    try {
      if (DB_ONLINE) {
        const target = id ? `/api/executives/${encodeURIComponent(id)}` : "/api/executives";
        const response = await apiFetch(target, { method: id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Executive save failed");
        const saved = normalizeExecutiveRow(data.executive || payload);
        if (id) put(K.e, d.map(v => String(v.id) === String(id) ? saved : v));
        else put(K.e, [...d, saved]);
      } else {
        put(K.e, id ? d.map(v => String(v.id) === String(id) ? { ...v, ...payload } : v) : [...d, { ...payload, id: payload.id || `EX${String(d.length + 1).padStart(3, "0")}` }]);
      }

      const wallet = get(K.w);
      if (!wallet[payload.name]) wallet[payload.name] = { collected: 0, submitted: 0 };
      put(K.w, wallet);
      close(); render("executives"); toast(family ? "Family/NRE saved" : "Executive saved");
    } catch (error) {
      toast(error.message || "Could not save executive");
      console.error(error);
    }
  };
}

function toggleExecutiveStatus(value) { showInactiveExecutives = !!value; render("executives"); }
async function setExecutiveActive(id) {
  try {
    const x = get(K.e).find(v => String(v.id) === String(id));
    if (!x) return;
    const response = await apiFetch(`/api/executives/${encodeURIComponent(id)}`, {method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify({...x, status:"Active", role:x.role || "Executive"})});
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(data.error || "Unable to activate executive");
    put(K.e, get(K.e).map(v => String(v.id) === String(id) ? normalizeExecutiveRow(data.executive) : v));
    render("executives"); toast("Executive activated");
  } catch(e) { toast(e.message || "Unable to activate executive"); }
}

function showExecutiveLoginInfo(id) {
  const executive = get(K.e).find(item => String(item.id) === String(id));
  if (!executive) return;
  const loginTime = executive.last_login_time ? new Date(executive.last_login_time).toLocaleString() : "Never logged in";
  const device = executive.last_login_device || "No device recorded";
  const ip = executive.last_login_ip || "No IP recorded";
  modal(`<div class="mhead"><div><div class="ey">Executive Account</div><h2>Last Login Information</h2></div><button class="close">x</button></div><div class="details"><div class="detail"><label>Account</label><b>${esc(executive.name || "Executive")}</b></div><div class="detail"><label>Last Login</label><b>${esc(loginTime)}</b></div><div class="detail"><label>IP Address</label><b>${esc(ip)}</b></div><div class="detail" style="grid-column:1/-1"><label>Device</label><b style="display:block;overflow-wrap:anywhere;line-height:1.5">${esc(device)}</b></div></div><div class="foot"><button class="btn secondary close">Close</button></div>`);
}

function viewExec(id) {
  const x = get(K.e).find(v => String(v.id) === String(id));
  if (!x) return;
  const image = x.photo?.dataUrl || x.photo?.data_url || x.selfImage?.dataUrl || "";
  modal(`<div class="mhead"><h2>Executive Details</h2><button class="close">×</button></div><div class="executive-view-head">${image ? `<img class="executive-view-photo" src="${esc(image)}" alt="${esc(x.name)} Executive Photo">` : `<div class="executive-view-photo executive-photo-fallback">${esc((x.name||"EX").split(" ").map(v=>v[0]).join("").slice(0,2).toUpperCase())}</div>`}<div><h3>${esc(x.name || "—")}</h3><span>${esc(x.id || "")}</span></div></div><div class="details">${[["Executive ID", x.id], ["Name", x.name], ["Phone Number", x.phone], ["Email", x.email], ["Username", x.username], ["Joining Date", formatDateDMY(x.joining)], ["Status", x.status]].map(a => `<div class="detail"><label>${a[0]}</label><b>${esc(a[1])}</b></div>`).join("")}</div><div class="foot"><button class="btn secondary close">Close</button></div>`);
}

// Customer Form & Functions
function customerForm(id) {
  let x = id ? get(K.c).find(v => v.id === id) : { guarantor: {} };
  modal(`<div class="mhead"><h2>${id ? "Edit" : "Add"} Customer</h2><button class="close">×</button></div>${formFields(x, x.guarantor, id)}`);
  
  let cf = $("#customerForm"), first = cf.querySelector('[name="firstEmi"]'), last = cf.querySelector('[name="lastEmi"]'), tenure = cf.querySelector('[name="tenure"]'), approval = cf.querySelector('[name="approval"]');
  function calcLast() { if (first.value && tenure.value) last.value = dateAdd(first.value, Math.max(0, +tenure.value - 1)); }
  first.addEventListener("change", calcLast);
  tenure.addEventListener("input", calcLast);
  if (approval) approval.addEventListener("change", () => { if (!first.value) { first.value = dateAdd(approval.value, 1); calcLast(); } });
  calcLast();

  cf.onsubmit = e => {
    e.preventDefault();
    let f = new FormData(e.target), d = get(K.c);
    let custPhone = f.get("customerphone");
    let custPAN = f.get("customerpan");

    if (custPhone && !validatePhone(custPhone)) return toast("Invalid Customer Phone Number!");
    if (custPAN && !validatePAN(custPAN)) return toast("Invalid PAN Number format (e.g. ABCDE1234F)");

    let o = {
      ...(id ? d.find(v => v.id === id) : {}),
      id: id || "C" + String(d.length + 1).padStart(3, "0"),
      loanId: f.get("loanId"), name: f.get("name"), loanType: f.get("loanType"),
      amount: +f.get("amount"), repay: +f.get("repay"), tenure: +f.get("tenure"), emi: +f.get("emi"),
      approval: f.get("approval") || new Date().toISOString().slice(0, 10),
      firstEmi: f.get("firstEmi") || dateAdd(f.get("approval") || new Date(), 1),
      lastEmi: f.get("lastEmi") || dateAdd(f.get("firstEmi") || new Date(), Math.max(0, (+f.get("tenure") || 0) - 1)),
      status: f.get("status"), executive: f.get("executive"), remarks: f.get("remarks"),
      phone: custPhone, email: f.get("customeremail"), age: +f.get("customerage"),
      aadhaar: f.get("customeraadhaar"), pan: custPAN, address: f.get("customeraddress"), occupation: f.get("customeroccupation"),
      guarantor: { name: f.get("guarantorname"), age: +f.get("guarantorage"), phone: f.get("guarantorphone"), email: f.get("guarantoremail"), aadhaar: f.get("guarantoraadhaar"), pan: f.get("guarantorpan"), address: f.get("guarantoraddress"), occupation: f.get("guarantoroccupation"), relationship: f.get("relationship") }
    };
    put(K.c, id ? d.map(v => v.id === id ? o : v) : [...d, o]);
    close();
    render("customers");
    toast("Customer saved");
  };
}

function viewCustomer(id) { let x = get(K.c).find(v => v.id === id); viewCommon(x, "Customer Loan Details"); }
function personCard(title, x, g = false) { return `<div class="person"><h3>${title}</h3><div class="personbody">${[["Full Name", x.name], ["Age", x.age], ["Phone Number", x.phone], ["Email", x.email], ["Aadhaar Number", x.aadhaar], ["PAN Number", x.pan], ["Address", x.address], ["Occupation", x.occupation], ...(g ? [["Relationship", x.relationship]] : [])].map(a => `<div><label>${a[0]}</label><div>${esc(a[1] || "—")}</div></div>`).join("")}</div></div>`; }
function viewCommon(x, title) { modal(`<div class="mhead"><div><h2>${title}</h2><small>${esc(x.loanId || "")}</small></div><button class="close">×</button></div><div class="details">${[["Loan ID", x.loanId], ["Customer Name", x.name || x.customer], ["Guarantor", x.guarantor?.name || x.guarantor], ["Loan Type", x.loanType || "Personal Loan"], ["Given Amount", money(x.amount)], ["Repay Amount", money(x.repay)], ["Tenure", x.tenure + " Days"], ["EMI", money(x.emi)], ["Loan Approval Date", formatDateDMY(x.approval)], ["First EMI Date", formatDateDMY(x.firstEmi)], ["Last EMI Date", formatDateDMY(x.lastEmi)], ["Loan Status", x.status], ["Executive", x.executive], ["Remarks", x.remarks]].map(a => `<div class="detail"><label>${a[0]}</label><b>${esc(a[1] || "—")}</b></div>`).join("")}</div><div class="people">${personCard("Customer Details", x)}${personCard("Guarantor Details", x.guarantor || {}, true)}</div><div class="foot"><button class="btn secondary close">Close</button></div>`); }

function customizedLoanForm(id = "") {
  prefixForm(id);
}

async function prefixForm(id = "") {
  id = String(id || "");
  let x = id ? get(K.p).find(v => String(v.id) === id) : {};
  if (id && !x && DB_ONLINE) {
    try { await refreshPrefixLoansFromServer(); x = get(K.p).find(v => String(v.id) === id); } catch(e) {}
  }
  if (id && !x) return;
  modal(`<div class="mhead"><h2>${id ? "Edit" : "Add"} Loan Plan</h2><button class="close">×</button></div>${formPrefix(x || {}, id)}`);
  const form = $("#pf");
  if (!form) return;
  const frequencySelect=form.querySelector("#planFrequency"), customDaysField=form.querySelector("#planCustomDaysField"), customDaysInput=form.elements.namedItem("customDays");
  frequencySelect?.addEventListener("change",()=>{const isCustom=frequencySelect.value==="custom days";customDaysField.style.display=isCustom?"":"none";customDaysInput.required=isCustom;if(!isCustom)customDaysInput.value="";});
  form.onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(form);
    const loan = { planName: String(f.get("planName") || "").trim(), frequency: f.get("frequency") || "daily", customDays: Number(f.get("customDays") || 0) || null, type: f.get("type"), amount: +f.get("amount"), repay: +f.get("repay"), emi: +f.get("emi"), tenure: +f.get("tenure") };
    if (!loan.planName) return toast("Enter Loan Plan Name.");
    if (!loan.type) return toast("Select Loan Type.");
    if (loan.frequency === "custom days" && (!Number.isInteger(loan.customDays) || loan.customDays < 1 || loan.customDays > 365)) return toast("Custom frequency must be between 1 and 365 days.");
    if (loan.amount < 0 || loan.repay < 0 || loan.emi < 0 || loan.tenure < 0) return toast("Loan values cannot be negative.");
    try {
      if (DB_ONLINE) {
        const saved = await savePrefixLoanToServer(loan, id);
        if (id) put(K.p, get(K.p).map(v => String(v.id) === id ? saved : v));
        else put(K.p, [...get(K.p), saved]);
      } else {
        const nextId = Math.max(0, ...get(K.p).map(v => Number(v.id) || 0)) + 1;
        put(K.p, id ? get(K.p).map(v => String(v.id) === id ? {...loan, id:Number(id)} : v) : [...get(K.p), {...loan, id:nextId}]);
      }
      close(); render("prefix"); toast(id ? "Loan Plan updated" : "Loan Plan saved to SQL");
    } catch (error) { console.error(error); toast(error.message || "Unable to save Loan Plan."); }
  };
}

function formPrefix(x, id) { const frequency=String(x.frequency||"daily").toLowerCase(); return `<form class="form" id="pf"><div class="grid"><div class="field"><label>Loan Plan Name</label><input name="planName" value="${esc(x.planName || x.type || "")}" maxlength="150" placeholder="e.g. Festival Special" required></div><div class="field"><label>Frequency</label><select name="frequency" id="planFrequency"><option value="daily" ${frequency==="daily"?"selected":""}>Daily</option><option value="weekly" ${frequency==="weekly"?"selected":""}>Weekly</option><option value="monthly" ${frequency==="monthly"?"selected":""}>Monthly</option><option value="custom days" ${frequency==="custom days"?"selected":""}>Custom Recovery Interval</option></select></div><div class="field" id="planCustomDaysField" style="display:${frequency==="custom days"?"":"none"}"><label>Recovery every (days)</label><input name="customDays" type="number" min="1" max="365" step="1" placeholder="e.g. 5, 10, 28" value="${esc(x.customDays||"")}" ${frequency==="custom days"?"required":""}></div><div class="field"><label>Loan Type</label><input name="type" list="prefixLoanTypeOptions" value="${esc(x.type || "")}" required><datalist id="prefixLoanTypeOptions">${types.map(t => `<option value="${esc(t)}">`).join("")}</datalist></div>${num("Given Amount", "amount", x.amount)}${num("Repay Amount", "repay", x.repay)}${num("EMI", "emi", x.emi)}${num("Tenure (Days)", "tenure", x.tenure)}</div><div class="formfoot"><button type="button" class="btn secondary close">Cancel</button><button class="btn primary">Save</button></div></form>`; }

function normalizeApplication(x) { return { ...x, name: x.customer, amount: +x.amount, guarantor: x.guarantorDetails || x.guarantor || {}, status: x.status, remarks: x.remarks || "" }; }
function viewApp(id, rejected = false) { let x = (rejected ? get(K.r) : get(K.a)).find(v => v.id === id); if (x) viewCommon(normalizeApplication(x), rejected ? "Rejected Loan Details" : "Loan Application Details"); }
function applicationToCustomer(x) { let d = get(K.c); return { id: "C" + String(d.length + 1).padStart(3, "0"), loanId: x.loanId, name: x.customer, executive: x.executive, loanType: x.loanType || "Personal Loan", amount: +x.amount, repay: +(x.repay || x.amount), tenure: +x.tenure, emi: +x.emi, approval: new Date().toISOString().slice(0, 10), firstEmi: dateAdd(new Date(), 1), lastEmi: dateAdd(new Date(), Math.max(0, (+x.tenure || 0) - 1)), status: "Active", remarks: "Approved loan application.", phone: x.customerDetails?.phone || "", email: x.customerDetails?.email || "", age: +(x.customerDetails?.age || 0), aadhaar: x.customerDetails?.aadhaar || "", pan: x.customerDetails?.pan || "", address: x.customerDetails?.address || "", occupation: x.customerDetails?.occupation || "", guarantor: x.guarantorDetails || {} }; }

function approve(id) { let x = get(K.a).find(v => v.id === id); if (!x) return; put(K.c, [...get(K.c), applicationToCustomer(x)]); put(K.a, get(K.a).filter(v => v.id !== id)); close(); render("applications"); toast("Approved → Customer panel"); }
function approveRejected(id) { let x = get(K.r).find(v => v.id === id); if (!x) return; put(K.c, [...get(K.c), applicationToCustomer(x)]); put(K.r, get(K.r).filter(v => v.id !== id)); close(); render("rejected"); toast("Approved → Customer panel"); }
function reject(id) { let x = get(K.a).find(v => v.id === id); if (!x) return; put(K.r, [...get(K.r), { ...x, status: "Rejected" }]); put(K.a, get(K.a).filter(v => v.id !== id)); close(); render("applications"); toast("Rejected → Reject Loan"); }


// ==================== Add Loan ====================
function profileSummary(p) {
  if (!p) return null;
  return {
    id:p.id, name:p.name||"", age:p.age||"", phone:p.phone||"", email:p.email||"",
    address:p.address||"", work:p.work||"", workPlace:p.workPlace||"", officePhone:p.officePhone||"",
    aadhaar:p.aadhaar||"", pan:p.pan||"", aadhaarProof:p.aadhaarProof||null, panProof:p.panProof||null,
    selfImage:p.selfImage||null, otherContacts:Array.isArray(p.otherContacts)?p.otherContacts:[]
  };
}
function profileMatches(value) {
  const query = String(value || "").trim().toLowerCase();
  if (!query) return [];
  const digits = query.replace(/\D/g, "");
  return (get(K.profiles) || []).filter(profile => {
    const name = String(profile.name || "").trim().toLowerCase();
    const phone = String(profile.phone || "").replace(/\D/g, "");
    const aadhaar = String(profile.aadhaar || "").replace(/\D/g, "");
    const pan = String(profile.pan || "").trim().toLowerCase();
    return name.includes(query)
      || (digits.length >= 4 && (phone.endsWith(digits) || aadhaar.includes(digits)))
      || (query.length >= 3 && pan.includes(query));
  });
}async function loadLoanProfileSelfImage(profileId, imgEl) {
  if (!profileId || !imgEl) return;
  try {
    const dataUrl = imgEl.dataset.imageData || "";
    const showImage = (src) => {
      if (!src) return;
      imgEl.src = src;
      imgEl.style.display = "block";
      const fallback = imgEl.parentElement?.querySelector(".loan-person-photo-fallback");
      if (fallback) fallback.style.display = "none";
    };

    // Bundled demo profiles can carry a tiny inline SVG.
    if (/^data:image\//i.test(dataUrl)) {
      showImage(dataUrl);
      return;
    }

    // User-uploaded images are loaded directly from SQL Server.
    const r = await apiFetch(`/api/profile-file/${encodeURIComponent(profileId)}/selfImage`);
    if (!r.ok) return;
    const blob = await r.blob();
    if (blob.type.startsWith("image/")) showImage(URL.createObjectURL(blob));
  } catch (e) {
    console.warn("Unable to load profile self image from SQL Server", e);
  }
}

function hydrateLoanPersonImages() {
  all(".loan-person-photo[data-profile-id]").forEach(img => {
    loadLoanProfileSelfImage(img.dataset.profileId, img);
  });
}

async function hydrateSelectedLoanPersonSummaries() {
  const hosts = all(".loan-person-history[data-profile-id]");
  const session = getSession();
  await Promise.all(hosts.map(async host => {
    const profileId = normalizeProfileId(host.dataset.profileId);
    const loans = (get(K.loans) || []).filter(loan => {
      const applicant = loan.applicant;
      const applicantId = typeof applicant === "object" ? (applicant?.id ?? applicant?.profile_id) : applicant;
      return normalizeProfileId(applicantId) === profileId;
    });
    if (!loans.length) { host.innerHTML = '<span>No previous loans</span>'; return; }
    try {
      const summaries = await Promise.all(loans.map(async loan => {
        const query = new URLSearchParams({ executiveId: String(session?.id || "") });
        const response = await apiFetch(`/api/payments/loan/${encodeURIComponent(loan.id)}?${query.toString()}`);
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Unable to load loan summary");
        const history = Array.isArray(data.history) ? data.history : [];
        const pending = history.reduce((sum, row) => sum + Math.max(0, Number(row.paying_amount || 0) - Number(row.receiving_amount || 0)), 0);
        const penalty = history.reduce((sum, row) => sum + (row.penalty_paid ? 0 : Math.max(0, Number(row.penalty_amount || 0))), 0);
        return { id: loan.id, status: loan.status || data.loan?.status || "Active", pending, penalty };
      }));
      if (!host.isConnected) return;
      host.innerHTML = `<b>Previous loans (${summaries.length})</b>${summaries.map(item => `<div class="loan-person-history-row"><span>${esc(item.id)} � ${esc(item.status)}</span><span>Pending ${money(item.pending)}${item.penalty ? ` � Penalty ${money(item.penalty)}` : ""}</span></div>`).join("")}`;
    } catch (error) { if (host.isConnected) host.innerHTML = '<span>Loan summary unavailable</span>'; }
  }));
}

function addLoanPersonCard(role, p) {
  const person = resolveProfileObject(p);
  const title = role==='applicant' ? 'Applicant' : role==='guarantor1' ? 'Guarantor 1' : 'Guarantor 2';
  const image = person ? (person.selfImage?.dataUrl || "") : "";
  const initials = person ? (person.name||title).split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase() : "";
  const photoId = person ? esc(person.id||"") : "";

  if (!person) {
    return `<div class="loan-person-card">
      <div class="loan-person-head">
        <div><span class="loan-role">${title}</span><h3>Not added</h3></div>
        <button type="button" class="loan-plus" onclick="selectLoanPerson('${role}')" aria-label="Add ${title}">＋</button>
      </div>
      <p class="loan-muted">Click + to search Customer List.</p>
    </div>`;
  }

  return `<div class="loan-person-card selected">
    <div class="loan-person-head">
      <div><span class="loan-role">${title}</span><h3>${esc(person.name)}</h3></div>
    </div>

    <div class="loan-person-photo-wrap">
      <img class="loan-person-photo"
           data-profile-id="${photoId}"
           data-image-data="${image ? esc(image) : ''}"
           src="${image ? esc(image) : ''}"
           alt="${esc(person.name||title)} Self Image"
           style="display:${image?'block':'none'}"
           onerror="this.style.display='none';this.nextElementSibling.style.display='flex';">
      <div class="loan-person-photo-fallback" style="display:${image?'none':'flex'}">
        ${esc(initials)}
      </div>
    </div>

    <div class="loan-person-basic">
      <span><b>Contact</b>${esc(person.phone||'—')}</span>
      <span><b>Address</b>${esc(person.address||'—')}</span>
      <span><b>Work</b>${esc(person.work||'—')}</span>
    </div>
    <div class="loan-person-history" data-profile-id="${photoId}">Loading prior loans and pending...</div>
    <div class="loan-person-actions"><button type="button" class="btn secondary loan-view-btn" onclick="viewLoanPerson('${role}')">View</button><button type="button" class="btn secondary loan-change-btn" onclick="selectLoanPerson('${role}')">Change</button></div>
  </div>`;
}

function captureAddLoanDraft() {
  const form = $("#addLoanForm");
  if (!form) return;
  const fd = new FormData(form);
  const executiveSelect = form.elements.namedItem("executive");
  const executiveOption = executiveSelect?.options[executiveSelect.selectedIndex];
  window.__newLoanDraft = {
    ...(window.__newLoanDraft || {}),
    prefixLoanId: fd.get("prefixLoan") || "",
    loanType: String(fd.get("loanType") || ""),
    loanAmount: Number(fd.get("loanAmount") || 0),
    fileCharge: Number(fd.get("fileCharge") || 0),
    disbursementMode: fd.get("disbursementMode") || "",
    disbursementAccountId: fd.get("disbursementAccountId") || "",
    repayAmount: Number(fd.get("repayAmount") || 0),
    penaltyFee: Number(fd.get("penaltyFee") || 0),
    tenure: Number(fd.get("tenure") || 0),
    emi: Number(fd.get("emi") || 0),
    remarks: String(fd.get("remarks") || ""),
    startDate: fd.get("startDate") || "",
    endDate: fd.get("endDate") || "",
    executive: fd.get("executive") || "",
    assignedExecutiveId: Number(executiveOption?.dataset?.executiveId || 0) || null,
    executive2Id: fd.get("executive2Id") || "",
    executive3Id: fd.get("executive3Id") || ""
  };
  window.__referenceRemark = String(fd.get("referenceRemark") || "").trim();
}
function addLoanForm(id="", referenceLoanId="", preserveDraft=false) {
  window.__editingLoanId=id||"";
  if (referenceLoanId) window.__referenceLoanId=referenceLoanId;
  else if (!id) window.__referenceLoanId="";
  const loans=get(K.loans), old=id?loans.find(x=>String(x.id)===String(id)):null;
  const source=window.__referenceLoanId && !id ? loans.find(x=>String(x.id)===String(window.__referenceLoanId)) : null;
  if(id&&!old)return;
  const prefix=get(K.p), activeEx=get(K.e).filter(e=>String(e.status || 'Active').toLowerCase()==='active' && String(e.role || 'Executive').trim().toUpperCase()==='EXECUTIVE');
  const activeDisbursementAccounts=get(K.e).filter(account=>String(account.status||'Active').toLowerCase()==='active');
  const data=(preserveDraft && window.__newLoanDraft) || old || window.__newLoanDraft || (source ? {
    applicant:source.applicant, guarantor1:source.guarantor1, guarantor2:source.guarantor2,
    loanType:"",loanAmount:"",fileCharge:0,disbursementMode:"",disbursementAccountId:"",repayAmount:"",penaltyFee:0,tenure:"",emi:"",startDate:"",endDate:"",executive:getSession()?.name||""
  } : {applicant:null,guarantor1:null,guarantor2:null,loanType:"",loanAmount:"",fileCharge:0,disbursementMode:"",disbursementAccountId:"",repayAmount:"",penaltyFee:0,tenure:"",emi:"",startDate:"",endDate:"",executive:""});
  window.__newLoanDraft=data;
  window.__activeAddLoanId=id||"";
  const referenceSection=source ? `<div class="loan-detail-section"><div class="title">Previous Loan Reference</div><div class="grid"><div class="field"><label>Reference Loan ID</label><input type="text" name="referenceLoanId" value="${esc(source.id)}" readonly></div><div class="field full"><label>Reference Remark</label><textarea name="referenceRemark" rows="3" placeholder="Why is this new loan being given?">${esc(window.__referenceRemark||'')}</textarea></div></div><p class="form-help">Reference ID is automatically the selected Close &amp; Inactive loan ID.</p></div>` : '';
  modal(`<div class="mhead"><div><div class="ey">Loan Management</div><h2>${id?'Edit Add Loan':source?'New Loan from Close & Inactive':'Add Loan'}</h2></div><button class="close">×</button></div>
    <form class="form add-loan-form" id="addLoanForm">
      <div class="loan-party-grid">${addLoanPersonCard('applicant',data.applicant)}${addLoanPersonCard('guarantor1',data.guarantor1)}${addLoanPersonCard('guarantor2',data.guarantor2)}</div>
      ${referenceSection}
      <div class="loan-detail-section"><div class="title">Loan Details</div><div class="grid">
        <div class="field"><label>Loan Plan</label><select name="prefixLoan" id="addLoanPrefix"><option value="">Select Loan Plan / Manual Entry</option>${prefix.map(x=>`<option value="${esc(x.id)}" ${String(x.id)===String(data.prefixLoanId)?'selected':''}>${esc(x.planName || x.type)} — ${esc(x.type)} — ${money(x.amount)}</option>`).join('')}</select></div>
        <div class="field"><label>Loan Type</label><input name="loanType" list="loanTypeOptions" value="${esc(data.loanType||'')}" required><datalist id="loanTypeOptions">${[...new Set([...types,...prefix.map(x=>x.type),...loans.map(x=>x.loanType)].filter(Boolean))].map(x=>`<option value="${esc(x)}">`).join('')}</datalist></div>
        ${num('Given Amount','loanAmount',data.loanAmount)}${num('File Charge','fileCharge',data.fileCharge ?? 0)}<div class="field"><label>Disbursement Mode</label><select name="disbursementMode" required><option value="">Select mode</option>${["Cash","Bank","UPI"].map(mode=>`<option value="${mode}" ${String(data.disbursementMode||"")===mode?"selected":""}>${mode}</option>`).join("")}</select></div><div class="field"><label>Disbursement From Account</label><select name="disbursementAccountId" required><option value="">Select source account</option>${activeDisbursementAccounts.map(account=>`<option value="${esc(account.executive_id ?? account.id)}" ${String(data.disbursementAccountId||"")===String(account.executive_id ?? account.id)?"selected":""}>${esc(transactionAccountLabel(account))}</option>`).join("")}</select></div>${num('Repay Amount','repayAmount',data.repayAmount)}${num('Penalty on Short Payment (₹)','penaltyFee',data.penaltyFee ?? 0)}${num('Tenure (Days)','tenure',data.tenure)}${num('EMI','emi',data.emi)}
        <div class="field full loan-schedule-preview-field"><label>Repayment Schedule Preview</label><div id="loanSchedulePreview" class="loan-schedule-preview"><span>Enter start date, tenure, repay amount and EMI to preview.</span></div></div>
        <div class="field full"><label>Remarks</label><textarea name="remarks" rows="3">${esc(data.remarks||'')}</textarea></div>
        ${field('Start Date','startDate',data.startDate||'','date')}${field('End Date','endDate',data.endDate||'','date')}
        ${[1,2,3].map(n=>`<div class="field"><label>Executive ${n}${n===1?' (Required)':' (Optional)'}</label><select name="${n===1?'executive':`executive${n}Id`}" id="addLoanExecutive${n}"><option value="">${n===1?'Select Active Executive':'None'}</option>${activeEx.map(e=>`<option value="${n===1?esc(e.name):esc(e.executive_id ?? '')}" data-executive-id="${esc(e.executive_id ?? '')}" ${(n===1?e.name===data.executive:String(e.executive_id)===String(data[`executive${n}Id`]||''))?'selected':''}>${esc(e.name)}</option>`).join('')}</select></div>`).join('')}
      </div></div>
      <div class="formfoot"><button type="button" class="btn secondary close">Cancel</button><button class="btn primary">${id?'Update Loan':'Save Loan'}</button></div>
    </form>`);
  hydrateLoanPersonImages();
  hydrateSelectedLoanPersonSummaries();
  const f=$('#addLoanForm'), prefixSelect=$('#addLoanPrefix'), amount=f.querySelector('[name="loanAmount"]'), repay=f.querySelector('[name="repayAmount"]'), tenure=f.querySelector('[name="tenure"]'), emi=f.querySelector('[name="emi"]'), start=f.querySelector('[name="startDate"]'), end=f.querySelector('[name="endDate"]'), type=f.querySelector('[name="loanType"]');
  function applyPrefix(){const x=get(K.p).find(v=>String(v.id)===String(prefixSelect.value));if(!x)return; amount.value=x.amount;repay.value=x.repay;tenure.value=x.tenure;emi.value=x.emi;type.value=x.type;calcEnd();renderSchedulePreview();}
  function calcEnd(){if(start.value&&tenure.value>0){end.value=dateAdd(new Date(start.value+'T00:00:00'),+tenure.value);}}
  function calcTenure(){if(start.value&&end.value){const a=new Date(start.value+'T00:00:00'),b=new Date(end.value+'T00:00:00');const days=Math.round((b-a)/86400000);if(days>=0)tenure.value=days;}}
  function renderSchedulePreview(){
    const host=$('#loanSchedulePreview');if(!host)return;
    const days=Number(tenure.value),total=Number(repay.value),installment=Number(emi.value);
    if(!start.value||!Number.isInteger(days)||days<1||!Number.isFinite(total)||total<=0||!Number.isFinite(installment)||installment<=0){host.innerHTML='<span>Enter start date, tenure, repay amount and EMI to preview.</span>';return;}
    if(days>2000){host.innerHTML='<span>Preview is limited to 2,000 instalments.</span>';return;}
    const selectedPlan=get(K.p).find(v=>String(v.id)===String(prefixSelect.value));
    const frequency=selectedPlan?.frequency||"daily", interval=frequency==="weekly"?7:frequency==="monthly"?30:frequency==="custom days"?Math.max(1,Number(selectedPlan.customDays)||1):1;
    const count=Math.ceil(days/interval), rows=[];let scheduledTotal=0;
    for(let index=0;index<count;index++){
      const before=Math.min(total,Math.round(installment*index*100)/100);
      const after=Math.min(total,Math.round(installment*(index+1)*100)/100);
      const due=Math.max(0,Math.round((after-before)*100)/100);scheduledTotal+=due;
      const date=new Date(`${start.value}T00:00:00`);date.setDate(date.getDate()+index*interval);
      rows.push(`<tr><td>${index+1}</td><td>${date.toLocaleDateString('en-GB')}</td><td><b>${money(due)}</b></td></tr>`);
    }
    const remaining=Math.max(0,Math.round((total-scheduledTotal)*100)/100);
    host.innerHTML=`<div class="loan-schedule-preview-summary">${count} instalment(s) � ${frequency==="custom days"?`Every ${interval} days`:frequency[0].toUpperCase()+frequency.slice(1)} � Scheduled ${money(scheduledTotal)}${remaining?` � Repay amount remaining ${money(remaining)}`:''}</div><div class="loan-schedule-preview-table"><table><thead><tr><th>EMI #</th><th>Due Date</th><th>EMI</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  }
  prefixSelect.onchange=applyPrefix; start.onchange=()=>{calcEnd();renderSchedulePreview()}; end.onchange=()=>{calcTenure();renderSchedulePreview()};
  // Keep given amount as an independent required input. Any two of Repay Amount,
  // Tenure and EMI calculate the third; EMI is whole rupees and day one absorbs rounding.
  let calculatingLoanValues = false;
  function syncLoanValues(changed) {
    if (calculatingLoanValues) return;
    calculatingLoanValues = true;
    const r = Number(repay.value), t = Number(tenure.value), m = Number(emi.value);
    const hasR = repay.value.trim() !== '' && Number.isFinite(r) && r > 0;
    const hasT = tenure.value.trim() !== '' && Number.isFinite(t) && t > 0;
    const hasM = emi.value.trim() !== '' && Number.isFinite(m) && m > 0;
    if (changed === 'repay' && hasR && hasM) {
      tenure.value = String(Math.max(1, Math.ceil(r / m)));
    } else if (changed === 'repay' && hasR && hasT) {
      emi.value = String(Math.max(1, Math.round(r / t)));
    } else if (changed === 'tenure' && hasT && hasR) {
      emi.value = String(Math.max(1, Math.round(r / t)));
    } else if (changed === 'tenure' && hasT && hasM) {
      repay.value = String(Math.round(m) * t);
    } else if (changed === 'emi' && hasM && hasR) {
      tenure.value = String(Math.max(1, Math.ceil(r / m)));
    } else if (changed === 'emi' && hasM && hasT) {
      repay.value = String(Math.round(m) * t);
    }
    if (tenure.value && Number(tenure.value) > 0) calcEnd();
    calculatingLoanValues = false;
    renderSchedulePreview();
  }
  renderSchedulePreview();
  repay.addEventListener('input', () => syncLoanValues('repay'));
  tenure.addEventListener('input', () => { calcEnd(); syncLoanValues('tenure'); });
  emi.addEventListener('input', () => syncLoanValues('emi'));
  f.onsubmit=async e=>{e.preventDefault();const fd=new FormData(f), d=get(K.loans); if(!data.applicant)return toast('Applicant is mandatory.'); if(!fd.get('loanAmount')||+fd.get('loanAmount')<=0)return toast('Enter Given Amount.'); if(!fd.get('repayAmount')||+fd.get('repayAmount')<+fd.get('loanAmount'))return toast('Repay Amount must be equal to or greater than Given Amount.'); if(fd.get('fileCharge')===''||!Number.isFinite(+fd.get('fileCharge'))||+fd.get('fileCharge')<0)return toast('Enter a valid File Charge (0 or more).'); if(fd.get('penaltyFee')===''||!Number.isFinite(+fd.get('penaltyFee'))||+fd.get('penaltyFee')<0)return toast('Enter a valid Penalty amount (0 or more).'); if(!fd.get('disbursementMode'))return toast('Select disbursement mode.'); if(!fd.get('disbursementAccountId'))return toast('Select disbursement source account.'); if(!fd.get('tenure')||+fd.get('tenure')<=0)return toast('Enter valid Tenure.'); if(!fd.get('emi')||+fd.get('emi')<=0)return toast('Enter valid EMI.'); if(!fd.get('startDate'))return toast('Select Start Date.'); if(!fd.get('endDate'))calcEnd(); if(!fd.get('executive'))return toast('Select an Active Executive.');
    const personIds = [data.applicant?.id, data.guarantor1?.id, data.guarantor2?.id].filter(Boolean).map(v => String(v));
    if (new Set(personIds).size !== personIds.length) return toast('Applicant, Guarantor 1 and Guarantor 2 must be different profiles.');
    if(source && !String(fd.get('referenceRemark')||'').trim())return toast('Enter Reference Remark.');
    const nextLoanId = typeof buildNextLoanId === 'function' ? buildNextLoanId(d.map(v => v && v.id)) : String(d.length + 1);
    const selectedExecutiveOption = f.querySelector('[name="executive"] option:checked');
    const assignedExecutiveId = Number(selectedExecutiveOption?.dataset?.executiveId || 0) || null;
    const executive2Id = Number(f.querySelector('[name="executive2Id"]').value || 0) || null;
    const executive3Id = Number(f.querySelector('[name="executive3Id"]').value || 0) || null;
    const selectedExecIds = [assignedExecutiveId, executive2Id, executive3Id].filter(Boolean);
    if (new Set(selectedExecIds).size !== selectedExecIds.length) return toast('Select different executives for each slot.');
    const o={...(old||{}),id:id||nextLoanId,applicant:data.applicant,guarantor1:data.guarantor1||null,guarantor2:data.guarantor2||null,prefixLoanId:prefixSelect.value,loanType:fd.get('loanType'),remarks:String(fd.get('remarks')||'').trim(),loanAmount:+fd.get('loanAmount'),fileCharge:+fd.get('fileCharge'),repayAmount:+fd.get('repayAmount'),disbursementMode:fd.get('disbursementMode'),disbursementAccountId:Number(fd.get('disbursementAccountId')),penaltyFee:+fd.get('penaltyFee'),tenure:+fd.get('tenure'),emi:+fd.get('emi'),startDate:fd.get('startDate'),endDate:fd.get('endDate'),executive:fd.get('executive'),assignedExecutiveId,executive2Id,executive3Id,status:(old?.status || 'Active'),createdBy:getSession()?.id || null,savedAt:new Date().toISOString()};
    if(source){o.referenceLoanId=source.id;o.referenceRemark=String(fd.get('referenceRemark')||'').trim();}
    try {
      if (DB_ONLINE) {
        const requestBody={...o, forceNewLoan:false};
        let response = await apiFetch(id ? `/api/loans/${encodeURIComponent(id)}` : '/api/loans', {method: id ? 'PUT' : 'POST',headers: { 'Content-Type': 'application/json' },body: JSON.stringify(requestBody)});
        let payload = await response.json().catch(() => ({}));
        if(!response.ok && (payload.code==='ACTIVE_LOAN_WARNING' || payload.code==='ACTIVE_LOAN_EXISTS') && !id){
          throw new Error(`${payload.error || 'This customer already has an active loan.'}${payload.activeLoanId ? ` Active Loan ID: ${payload.activeLoanId}.` : ''}`);
        }
        if (!response.ok) throw new Error(payload.error || 'Unable to save loan');
        const saved = payload.loan || o;
        put(K.loans, id ? d.map(v => String(v.id) === String(id) ? saved : v) : [...d, saved]);
      } else {
        put(K.loans, id ? d.map(v => v.id === id ? o : v) : [...d, o]);
      }
      window.__newLoanDraft=null;window.__editingLoanId='';window.__referenceLoanId='';window.__referenceRemark='';close();render('addloan');toast(id?'Loan updated':'Loan saved');
    } catch (error) { console.error(error); toast(error.message || 'Unable to save loan.'); }
  };
}

function newLoanFromInactive(id){
  const source=get(K.loans).find(x=>String(x.id)===String(id));
  if(!source || !['Closed','Inactive'].includes(String(source.status||''))) return toast('Closed / Inactive loan not found.');
  window.__referenceLoanId=String(source.id);
  window.__referenceRemark='';
  window.__newLoanDraft=null;
  addLoanForm('', String(source.id));
}

function selectLoanPerson(role) {
  captureAddLoanDraft();
  modal(`<div class="mhead"><div><div class="ey">Customer Search</div><h2>Search ${role === "applicant" ? "Applicant" : role === "guarantor1" ? "Guarantor 1" : "Guarantor 2"}</h2></div><button class="close" aria-label="Close">X</button></div><div class="profile-search-popup"><p>Type a name, mobile last 4 digits, Aadhaar, or PAN to see matches.</p><div class="field"><label>Name / Mobile last 4 digits / Aadhaar / PAN</label><input id="loanProfileQuery" type="search" placeholder="Type a name, mobile last 4 digits, Aadhaar, or PAN" autocomplete="off"></div><div id="loanProfileResult" aria-live="polite"></div></div>`);
  const input = $("#loanProfileQuery");
  const output = $("#loanProfileResult");

  const search = () => {
    const matches = profileMatches(input.value);
    if (!String(input.value || "").trim()) {
      output.innerHTML = '<div class="loan-no-result">Enter a customer name, mobile number, Aadhaar, or PAN.</div>';
      return;
    }
    if (!matches.length) {
      output.innerHTML = '<div class="loan-no-result">No matching customer found. Check the name or number and try again.</div>';
      return;
    }
    output.innerHTML = `<p class="loan-search-count">${matches.length} customer${matches.length === 1 ? "" : "s"} found</p>${matches.map((profile, index) => `<div class="loan-found-profile"><div><b>${esc(profile.name || "Customer")}</b><span>${esc(profile.phone || "No mobile number")}</span></div><div><label>Aadhaar</label>${esc(profile.aadhaar || "Not provided")}</div><div><label>Address</label>${esc(profile.address || "Not provided")}</div><button type="button" class="btn primary use-loan-profile" data-profile-index="${index}">Use This Customer</button></div>`).join("")}`;
    output.querySelectorAll(".use-loan-profile").forEach(button => {
      button.onclick = () => {
        const profile = matches[Number(button.dataset.profileIndex)];
        if (!profile) return;
        window.__loanPersonSelection = { role, profile: profileSummary(profile) };
        close();
        reopenAddLoanWithSelection();
      };
    });
  };
  input.addEventListener("input", search);
  input.focus();
  input.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); search(); }
  });
}function reopenAddLoanWithSelection(){const sel=window.__loanPersonSelection;if(!sel)return; const current=get(K.loans).find(x=>String(x.id)===String(window.__editingLoanId))||null; const data=window.__newLoanDraft||(current?{...current}:{applicant:null,guarantor1:null,guarantor2:null,loanType:"",loanAmount:"",fileCharge:0,disbursementMode:"",disbursementAccountId:"",repayAmount:"",tenure:"",emi:"",startDate:"",endDate:"",executive:""}); data[sel.role]=sel.profile; window.__newLoanDraft=data; const edit=window.__editingLoanId||""; const reference=window.__referenceLoanId||""; window.__loanPersonSelection=null; addLoanForm(edit,reference,true);}
function viewLoanPerson(role){const id=window.__activeAddLoanId;const loan=get(K.loans).find(x=>String(x.id)===String(id));const p=window.__newLoanDraft?.[role]||loan?.[role];if(p)viewProfileObject(p,role==='applicant'?'Applicant Details':role==='guarantor1'?'Guarantor 1 Details':'Guarantor 2 Details');}
function viewProfileObject(x,title){modal(`<div class="mhead"><div><div class="ey">Customer List</div><h2>${title}</h2></div><button class="close">×</button></div><div class="profile-view"><div class="profile-view-section"><h3>Personal Details</h3><div class="profile-view-grid">${[['Name',x.name],['Age',x.age],['Contact Number',x.phone],['Email',x.email],['Address',x.address],['Area / Route',x.routeName],['Work',x.work],['Work Place',x.workPlace],['Office Contact Number',x.officePhone],['Aadhaar No.',x.aadhaar],['PAN No.',x.pan]].map(a=>`<div><label>${a[0]}</label><b>${esc(a[1]||'—')}</b></div>`).join('')}</div></div>${profileViewSections(x)}</div><div class="foot"><button class="btn secondary close">Close</button></div>`);hydrateProfileViewImages();}
function loanExecutiveNames(loan = {}) {
  const executives = get(K.e) || [];
  const map = new Map(executives.map(ex => [String(ex.executive_id ?? ex.id), ex.name]));
  const names = [];
  const pushName = value => {
    if (!value) return;
    const text = String(value).trim();
    if (!text) return;
    if (!names.includes(text)) names.push(text);
  };

  pushName(loan.executive);
  if (loan.assignedExecutiveId) pushName(map.get(String(loan.assignedExecutiveId)) || String(loan.assignedExecutiveId));
  if (loan.executive2Id) pushName(map.get(String(loan.executive2Id)) || String(loan.executive2Id));
  if (loan.executive3Id) pushName(map.get(String(loan.executive3Id)) || String(loan.executive3Id));

  return names.join(', ');
}

function viewAddLoan(id){const x=get(K.loans).find(v=>String(v.id)===String(id));if(!x)return;window.__activeAddLoanId=id;window.__editingLoanId=id;const executiveNames=loanExecutiveNames(x);modal(`<div class="mhead"><div><div class="ey">Loan Management</div><h2>Loan Details</h2></div><button class="close">×</button></div><div class="loan-view-wrap"><div class="loan-party-grid">${addLoanPersonCard('applicant',x.applicant)}${addLoanPersonCard('guarantor1',x.guarantor1)}${addLoanPersonCard('guarantor2',x.guarantor2)}</div><div class="profile-view-section"><h3>Loan Details</h3><div class="profile-view-grid">${[['Loan ID',x.id],['Loan Plan',get(K.p).find(plan=>String(plan.id)===String(x.prefixLoanId))?.planName || x.prefixLoanId || 'Manual Entry'],['Loan Type',x.loanType],['Given Amount',money(x.loanAmount)],['File Charge',money(x.fileCharge ?? 0)],['Disbursement Mode',x.disbursementMode || '�'],['Disbursement From Account',get(K.e).find(account=>String(account.executive_id ?? account.id)===String(x.disbursementAccountId))?.name || '�'],['Repay Amount',money(x.repayAmount)],['Penalty on Short Payment',money(x.penaltyFee ?? 0)],['Tenure',x.tenure+' Days'],['EMI',money(x.emi)],['Start Date',formatDateDMY(x.startDate)],['End Date',formatDateDMY(x.endDate)],['Executive',executiveNames || x.executive]].map(a=>`<div><label>${a[0]}</label><b>${esc(a[1]||'—')}</b></div>`).join('')}</div></div></div><div class="foot"><button class="btn secondary close">Close</button></div>`);hydrateLoanPersonImages();hydrateSelectedLoanPersonSummaries();}
async function approveAddedLoan(id) {
  try {
    const response = await apiFetch(`/api/loans/${encodeURIComponent(id)}/approve`, { method: "POST" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Loan approval failed.");
    put(K.loans, get(K.loans).map(loan => String(loan.id) === String(id) ? { ...loan, status: "Active" } : loan));
    render("pendingloans");
    toast("Loan approved and disbursed.");
  } catch (error) { toast(error.message || "Loan approval failed."); }
}

async function deleteAddLoan(id){
  if (!confirm('Move this loan to Close & Inactive? The SQL record will be preserved.')) return;
  try {
    if (DB_ONLINE) {
      const response = await apiFetch(`/api/loans/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Unable to move loan');
    }
    put(K.loans, get(K.loans).map(x => String(x.id) === String(id) ? {...x,status:'Inactive'} : x));
    render('addloan');
    toast('Loan moved to Close & Inactive');
  } catch (error) { console.error(error); toast(error.message || 'Unable to move loan.'); }
}


function paymentDateDisplay(value) {
  return value ? formatDateDMY(value) : "—";
}

function paymentDateInput(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function paymentField(label, name, value, opts = {}) {
  const type = opts.type || "number";
  const readonly = opts.readonly ? "readonly" : "";
  const step = type === "number" ? 'step="0.01" min="0"' : "";
  return `<div class="field"><label>${label}</label><input type="${type}" name="${name}" value="${esc(value ?? "")}" ${step} ${readonly}>${type === "date" ? `<small class="date-format-hint">DD/MM/YYYY</small>` : ""}</div>`;
}

async function loadActiveLoanSummaries() {
  if (!DB_ONLINE) return;
  const session = getSession();
  if (!session?.id) return;
  const balanceNodes = [...document.querySelectorAll("[data-loan-balance]")];
  await Promise.all(balanceNodes.map(async node => {
    const index = node.dataset.loanBalance;
    const daysNode = document.querySelector(`[data-loan-days="${index}"]`);
    const row = node.closest("tr");
    const loanId = row?.cells[0]?.textContent.trim();
    if (!loanId) return;
    try {
      const query = new URLSearchParams({ executiveId: String(session.id) });
      const response = await apiFetch(`/api/payments/loan/${encodeURIComponent(loanId)}?${query.toString()}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !node.isConnected) return;
      const remainingAmount = Number(data.loan?.remainingAmount ?? data.loan?.repayAmount ?? 0);
      node.textContent = money(remainingAmount);
      if (daysNode?.isConnected) {
        const apiDays = Number(data.loan?.remainingDays || 0);
        const originalDays = Number(daysNode.dataset.loanOriginalDays || 0);
        const originalRepay = Number(daysNode.dataset.loanOriginalRepay || 0);
        const emi = Number(data.loan?.emi || daysNode.dataset.loanEmi || 0);
        const remainingDays = apiDays > 0 || remainingAmount <= 0 ? apiDays
          : emi > 0 ? Math.ceil(remainingAmount / emi)
          : originalRepay > 0 ? Math.ceil((remainingAmount / originalRepay) * originalDays)
          : originalDays;
        daysNode.textContent = `${remainingDays} Days`;
      }
    } catch (error) {
      console.error("Unable to refresh loan balance", error);
    }
  }));
}
async function openPayment(loanId, paymentId = "") {
  if (!DB_ONLINE) {
    toast("SQL Server is not connected.");
    return;
  }

  const session = getSession();
  if (!session?.id) {
    toast("Please login again.");
    return;
  }

  try {
    const query = new URLSearchParams({ executiveId: String(session.id) });
    const response = await apiFetch(`/api/payments/loan/${encodeURIComponent(loanId)}?${query.toString()}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Unable to load payment details.");
    renderPaymentModal(data, paymentId);
  } catch (error) {
    console.error(error);
    toast(error.message || "Unable to load payment details.");
  }
}

function renderPaymentHistory(history, loan) {
  const rows = Array.isArray(history) ? history : [];
  modal(`
    <div class="mhead payment-mhead">
      <div><div class="ey">Payment History</div><h2>${esc(loan.id || "")} — ${esc(loan.customerName || "")}</h2></div>
      <button class="close">×</button>
    </div>
    <div class="payment-history-card payment-history-modal-card">
      <div class="payment-history-head">
        <div><div class="ey">SQL Payment History</div><h3>All payment days</h3></div>
        <span>${rows.length} record(s)</span>
      </div>
      <div class="payment-history-scroll">
        <table class="payment-history-table">
          <thead><tr><th>Day</th><th>Date</th><th>Paying</th><th>Received</th><th>Unpaid</th><th>Penalty</th><th>Penalty Paid</th><th>Discount</th><th>Reference ID</th><th>Reference Remark</th><th>Status</th><th>Remark</th></tr></thead>
          <tbody>${rows.length ? rows.map(r => `<tr>
            <td>${esc(r.day_number)}</td>
            <td>${paymentDateDisplay(r.payment_date)}</td>
            <td>${money(r.paying_amount)}</td>
            <td>${money(r.receiving_amount)}</td>
            <td>${money(r.remaining_amount)}</td>
            <td>${money(r.penalty_amount)}</td>
            <td>${r.penalty_paid ? "Yes" : "No"}</td>
            <td>${money(r.discount_amount)}</td>
            <td>${esc(r.reference_id || "—")}</td>
            <td>${esc(r.reference_remark || "—")}</td>
            <td>${esc(r.status || "Pending")}</td>
            <td>${esc(r.remark || "—")}</td>
          </tr>`).join("") : `<tr><td colspan="12">No payment history found.</td></tr>`}</tbody>
        </table>
      </div>
    </div>
    <div class="payment-footer"><button class="btn secondary close">Close</button></div>
  `);
}

function renderPaymentModal(data, editPaymentId = "") {
  const loan = data.loan || {};
  const history = Array.isArray(data.history) ? data.history : [];
  const current = editPaymentId
    ? history.find(x => String(x.payment_id) === String(editPaymentId))
    : (data.current || null);

  if (!current) {
    modal(`
      <div class="mhead payment-mhead">
        <div><div class="ey">Payment</div><h2>${esc(loan.id || "")} — ${Number(loan.remainingAmount || 0) > 0 ? "No Payment Due Today" : "Payment Complete"}</h2></div>
        <button class="close">×</button>
      </div>
      <div class="payment-empty">
        <div class="payment-empty-icon">✓</div>
        <h3>${loan.status === "Closed" ? "Loan is Closed" : "No payment is due today"}</h3>
        <p>Pay Amount: <b>${money(loan.payAmount || 0)}</b> &nbsp; | &nbsp; Remaining Amount: <b>${money(loan.remainingAmount || 0)}</b></p>
      </div>
      <div class="payment-footer">
        <button type="button" class="btn secondary" id="paymentHistoryBtn">History</button>
        <button type="button" class="btn secondary close">Close</button>
      </div>
    `);
    const historyBtn = $("#paymentHistoryBtn");
    if (historyBtn) historyBtn.onclick = () => renderPaymentHistory(history, loan);
    return;
  }

  const isEdit = !!editPaymentId;
  const serverDate = data.serverDate || paymentDateInput(data.serverNow);
  const customer = loan.customerName || "—";
  const remaining = Number(loan.remainingAmount || 0);
  const penalty = Number(current.penalty_amount || 0);
  const paying = Math.max(0, Number(current.paying_amount || 0) - Number(current.receiving_amount || 0));
  const totalPaid = Number(loan.payAmount || 0);

  modal(`
    <div class="mhead payment-mhead">
      <div><div class="ey">Loan Payment</div><h2>${isEdit ? "Edit Payment" : "Payment Entry"}</h2></div>
      <div class="payment-head-actions">
        <button type="button" class="btn secondary" id="paymentHistoryBtn">History</button>
        <button class="close">×</button>
      </div>
    </div>

    <form class="form payment-form" id="paymentForm">
      <input type="hidden" name="paymentId" value="${esc(current.payment_id)}">
      <input type="hidden" name="loanId" value="${esc(loan.id)}">

      <div class="payment-top-grid">
        <div class="payment-card">
          <div class="payment-card-title">Loan Details</div>
          <div class="payment-info-grid">
            ${paymentField("Today's Date", "todayDate", serverDate, {type:"date", readonly:true})}
            ${paymentField("Loan ID", "loanIdDisplay", loan.id, {type:"text", readonly:true})}
            ${paymentField("Customer Name", "customerName", customer, {type:"text", readonly:true})}
            ${paymentField("Pay Amount", "payAmount", totalPaid, {type:"number", readonly:true})}
            ${paymentField("EMI", "emi", Number(loan.emi || 0), {type:"number", readonly:true})}
          </div>
        </div>

        <div class="payment-card payment-card-side">
          <div class="payment-card-title">Schedule</div>
          <div class="payment-info-grid">
            ${paymentField("Start Date", "startDate", paymentDateInput(loan.startDate), {type:"date", readonly:true})}
            ${paymentField("End Date", "endDate", paymentDateInput(loan.endDate), {type:"date", readonly:true})}
            ${paymentField("Remaining Amount", "remainingAmount", remaining, {type:"number", readonly:true})}
            ${paymentField("Penalty", "currentPenalty", penalty, {type:"number", readonly:true})}
          </div>
        </div>
      </div>

      <div class="payment-card payment-entry-card">
        <div class="payment-card-title">Payment Entry</div>
        <div class="payment-entry-grid">
          ${paymentField("Paying Amount", "payingAmount", paying, {type:"number", readonly:true})}
          ${paymentField("Receiving Amount", "receivingAmount", 0)}
          ${paymentField("Penalty Amount", "penaltyAmount", 0)}
          ${paymentField("Discount", "discountAmount", 0)}
          <div class="field"><label>Received As</label><select name="paymentMode" required><option value="Cash">Cash</option><option value="Online">Online</option></select></div>
        </div>
        <div class="field payment-remark">
          <label>Remark</label>
          <textarea name="remark" rows="3" placeholder="Enter payment remark">${esc(current.remark || "")}</textarea>
        </div>
        <div class="payment-day-meta">
          <span>Payment Day <b>${esc(current.day_number)}</b></span>
          <span>Due Date <b>${paymentDateDisplay(current.payment_date)}</b></span>
          <span>Status <b>${esc(current.status || "Pending")}</b></span>
          <span>Unpaid Carry Forward <b>${money(current.remaining_amount || 0)}</b></span>
        </div>
      </div>

      <div class="payment-footer">
        <button type="button" class="btn secondary close">Cancel</button>
        ${!isEdit ? `<button type="button" class="btn warning" id="closeLoanBtn">Close Loan</button>` : ""}
        <button type="submit" class="btn primary">${isEdit ? "Update Payment" : "Submit Payment"}</button>
      </div>
    </form>
  `);

  const historyBtn = $("#paymentHistoryBtn");
  if (historyBtn) historyBtn.onclick = () => renderPaymentHistory(history, loan);

  const form = $("#paymentForm");
  if (!form) return;

  form.onsubmit = async (event) => {
    event.preventDefault();
    const fd = new FormData(form);
    const receivingAmount = Number(fd.get("receivingAmount") || 0);
    const penaltyAmount = Number(fd.get("penaltyAmount") || 0);
    const discountAmount = Number(fd.get("discountAmount") || 0);

    if (receivingAmount < 0 || penaltyAmount < 0 || discountAmount < 0) {
      return toast("Amounts cannot be negative.");
    }
    if (penaltyAmount > penalty) return toast(`Penalty Amount cannot exceed ${money(penalty)}.`);
    if (discountAmount > Math.max(0, penalty - penaltyAmount)) return toast("Discount cannot exceed the unpaid penalty.");

    try {
      const response = await apiFetch("/api/payments", {
        method: "POST",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify({
          paymentId: Number(fd.get("paymentId") || 0),
          loanId: fd.get("loanId"),
          receivingAmount,
          paymentMode: String(fd.get("paymentMode") || "Cash"),
          penaltyAmount,
          discountAmount,
          paymentDate: String(fd.get("todayDate") || ""),
          remark: String(fd.get("remark") || ""),
          executiveId: getSession()?.id || null
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Unable to save payment.");
      if (DB_ONLINE) await refreshWalletBalances();
      toast(isEdit ? "Payment updated" : "Payment saved");
      close();
      if (window.__returnToDashboardAfterPayment) {
        window.__returnToDashboardAfterPayment = false;
        render("dashboard");
      } else render("addloan");
    } catch (error) {
      console.error(error);
      toast(error.message || "Unable to save payment.");
    }
  };

  const closeLoanBtn = $("#closeLoanBtn");
  if (closeLoanBtn) {
    closeLoanBtn.onclick = async () => {
      let confirmOutstanding = false;
      if (Number(loan.remainingAmount || 0) > 0) {
        confirmOutstanding = confirm(`Warning: this loan still has ${money(loan.remainingAmount)} remaining.

If you close it now, the loan will move to Close & Inactive and no more EMI will be generated. Continue?`);
      } else {
        confirmOutstanding = confirm("Close this loan/payment schedule? No new payment entries will be generated after closing.");
      }
      if (!confirmOutstanding) return;
      try {
        const response = await apiFetch(`/api/payments/close/${encodeURIComponent(loan.id)}`, {
          method: "POST", headers: {"Content-Type":"application/json"},
          body: JSON.stringify({executiveId: getSession()?.id || null, confirmOutstanding:true})
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Unable to close loan.");
        const rows=get(K.loans).map(x=>String(x.id)===String(loan.id)?{...x,status:"Closed"}:x);
        put(K.loans,rows); toast("Loan closed and moved to Close & Inactive"); close(); render("addloan");
      } catch (error) { console.error(error); toast(error.message || "Unable to close loan."); }
    };
  }
}

function mergeForm(id) {
  let x = id ? get(K.m).find(v => v.id === id) : {};
  let exs = get(K.e).filter(e => String(e.status || 'Active').toLowerCase() === 'active' && !['NRE', 'FAMILY'].includes(String(e.role || '').trim().toUpperCase())).map(e => `<option ${e.name === x.executive ? "selected" : ""}>${esc(e.name)}</option>`).join("");
  modal(`<div class="mhead"><h2>${id ? "Edit" : "Add"} Merged Loan</h2><button class="close">×</button></div><form class="form" id="mf"><div class="grid">${field("Old Loan ID", "oldLoanId", x.oldLoanId || "")} ${field("Customer Name", "customer", x.customer || "")} ${num("Given Amount", "loanAmount", x.loanAmount)} ${num("Balance", "balance", x.balance)} ${num("New Given Amount", "newLoanAmount", x.newLoanAmount)}<div class="field"><label>Assigned Executive</label><select name="executive">${exs}</select></div></div><p class="form-help">Enter an existing Loan ID.</p><div class="formfoot"><button type="button" class="btn secondary close">Cancel</button><button class="btn primary">Save</button></div></form>`);
  let f = $("#mf"), old = f.querySelector('[name="oldLoanId"]'), customer = f.querySelector('[name="customer"]'), amount = f.querySelector('[name="loanAmount"]');
  function lookup() { let c = get(K.c).find(v => String(v.loanId).toLowerCase() === old.value.trim().toLowerCase()); if (c) { customer.value = c.name; amount.value = c.amount; customer.readOnly = true; amount.readOnly = true; toast("Customer name & amount auto-filled"); } }
  old.addEventListener("change", lookup);
  lookup();
  f.onsubmit = e => {
    e.preventDefault();
    let fd = new FormData(f), d = get(K.m), c = get(K.c), oldId = fd.get("oldLoanId"), linked = c.find(v => v.loanId === oldId), o = { ...(id ? d.find(v => v.id === id) : {}), id: id || "M" + String(d.length + 1).padStart(3, "0"), oldLoanId: oldId, customer: fd.get("customer"), loanAmount: +fd.get("loanAmount"), balance: +fd.get("balance"), newLoanAmount: +fd.get("newLoanAmount"), executive: fd.get("executive") };
    put(K.m, id ? d.map(v => v.id === id ? o : v) : [...d, o]);
    if (linked) put(K.c, c.map(v => v.loanId === oldId ? { ...v, status: "Merged" } : v));
    close();
    render("merged");
    toast("Merged loan saved");
  };
}

function viewMerged(id) { let x = get(K.m).find(v => v.id === id); if (!x) return; modal(`<div class="mhead"><h2>Merged Loan Details</h2><button class="close">×</button></div><div class="details">${[["Old Loan ID", x.oldLoanId], ["Customer Name", x.customer], ["Given Amount", money(x.loanAmount)], ["Balance", money(x.balance)], ["New Given Amount", money(x.newLoanAmount)], ["Assigned Executive", x.executive]].map(a => `<div class="detail"><label>${a[0]}</label><b>${esc(a[1])}</b></div>`).join("")}</div><div class="foot"><button class="btn secondary close">Close</button></div>`); }

async function del(k, id, p) { 
  if (!confirm("Delete this record?")) return;

  try {
    if (k === K.e && DB_ONLINE) {
      const response = await apiFetch(`/api/executives/${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Delete failed");
    }

    if (k === K.e) {
      put(k, get(k).map(x => String(x.id) === String(id) ? { ...x, status: "Inactive" } : x));
    } else {
      put(k, get(k).filter(x => x.id !== id));
    }
    render(p);
    toast(k === K.e ? "Executive marked Inactive" : "Deleted");
  } catch (error) {
    toast(error.message || "Delete failed");
    console.error(error);
  }
}

// Init Nav Handlers
const sidebar = document.getElementById("sidebar");
const menuButton = $("#menu");

function setSidebarOpen(open) {
  sidebar.classList.toggle("open", open);
  menuButton.setAttribute("aria-expanded", String(open));
  menuButton.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
}

document.querySelector("nav").addEventListener("click", event => {
  const link = event.target.closest("a[data-p]");
  if (!link) return;
  event.preventDefault();
  render(link.dataset.p);
  setSidebarOpen(false);
});

menuButton.addEventListener("click", () => {
  setSidebarOpen(!sidebar.classList.contains("open"));
});

document.addEventListener("click", event => {
  if (sidebar.classList.contains("open") && !sidebar.contains(event.target) && !menuButton.contains(event.target)) {
    setSidebarOpen(false);
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && sidebar.classList.contains("open")) {
    setSidebarOpen(false);
    menuButton.focus();
  }
});

function applyCurrentPageSearch() {
  const query = $("#search").value.trim().toLocaleLowerCase();
  const records = all("#app tbody tr, #app .dashboard-loan-row");
  for (const record of records) {
    const table = record.closest("table");
    const columnFilters = table ? [...table.querySelectorAll("thead th .column-filter")] : [];
    const matchesColumns = columnFilters.every((input, index) => !input.value.trim() || (record.cells[index]?.textContent || "").toLocaleLowerCase().includes(input.value.trim().toLocaleLowerCase()));
    const localSearch = table?.id ? document.querySelector(`.find[data-table="${table.id}"]`)?.value.trim().toLocaleLowerCase() || "" : "";
    record.hidden = (query !== "" && !record.textContent.toLocaleLowerCase().includes(query)) || (localSearch !== "" && !record.textContent.toLocaleLowerCase().includes(localSearch)) || !matchesColumns;
  }
}

$("#search").addEventListener("input", applyCurrentPageSearch);
$("#modal").addEventListener("click", e => {
  // Do not dismiss a popup by clicking the backdrop. Form popups are cancelled
  // with their Cancel button; view-only dialogs may still use an explicit Close button.
  const closeButton = e.target.closest(".close");
  if (closeButton) {
    close();
    return;
  }
  if (e.target.closest("[data-drawer-close]")) return;
});
// Escape must not dismiss forms/popups; use the visible Cancel/Close control instead.
document.addEventListener("keydown", e => { if (e.key === "Escape" && $("#modal")?.classList.contains("open")) e.preventDefault(); });

window.addEventListener("popstate", event => {
  if (!getSession()) {
    showLoginScreen();
    return;
  }

  const page = event.state?.loanPortalPage;
  if (page) {
    render(page, true);
    return;
  }

  if (/\/login(?:\.html)?\/?$/i.test(location.pathname)) {
    history.forward();
    return;
  }

  render("dashboard", true);
});

// App Init

async function initApp() {
  const session = getSession();
  if (!session) {
    showLoginScreen();
    return;
  }

  applyRolePermissions();
  showDatabaseLoadingState();
  const loaded = await bootstrapDatabase();
  if (!loaded) return showDatabaseUnavailableState();
  render(history.state?.loanPortalPage || "dashboard", true);
}

const logoutLink = document.querySelector(".logout");
if (logoutLink) {
  logoutLink.addEventListener("click", (event) => {
    event.preventDefault();
    clearSession();
    window.location.href = "/login";
  });
}

initApp();
