require("dotenv").config();

const path = require("path");
const express = require("express");
const { calculateScheduledPaymentDue } = require("./paymentScheduleUtils");

const dbAuth = String(process.env.DB_AUTH || "").trim().toLowerCase();
const trustedConnection = String(process.env.DB_TRUSTED_CONNECTION || "true").toLowerCase() === "true";
const useSqlAuthentication = dbAuth === "sql" || (!trustedConnection && dbAuth !== "windows");
const sql = useSqlAuthentication ? require("mssql") : require("mssql/msnodesqlv8");

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(express.json({ limit: "8mb" }));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "login.html"));
});

app.get("/login", (req, res) => {
  res.sendFile(path.join(__dirname, "login.html"));
});

app.use(express.static(__dirname));

function parseDatabaseServer(value) {
  const server = String(value || "").trim();
  const hostAndPort = server.match(/^(.+),(\d+)$/);

  if (!hostAndPort) return { server };
  return { server: hostAndPort[1].trim(), port: Number(hostAndPort[2]) };
}

const databaseServer = parseDatabaseServer(
  process.env.DB_SERVER || "DESKTOP-JAFDM43\\SQLEXPRESS"
);

const config = {
  server: databaseServer.server,
  database: process.env.DB_DATABASE || "GreenFinanceDB",
  options: {
    trustedConnection: !useSqlAuthentication,
    encrypt: String(process.env.DB_ENCRYPT || "false").toLowerCase() === "true",
    trustServerCertificate: String(process.env.DB_TRUST_SERVER_CERTIFICATE || "true").toLowerCase() === "true"
  },
  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 30000
  }
};

if (databaseServer.port) config.port = databaseServer.port;

if (useSqlAuthentication) {
  config.user = process.env.DB_USER || "";
  config.password = process.env.DB_PASSWORD || "";
}

function databaseAuthenticationLabel() {
  return useSqlAuthentication ? "SQL Server Authentication" : "Windows Authentication";
}

let poolPromise;
function getPool() {
  if (useSqlAuthentication && (!config.user || !config.password)) {
    throw new Error("DB_USER and DB_PASSWORD are required when DB_AUTH=sql.");
  }

  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(config)
      .connect()
      .catch(err => {
        poolPromise = null;
        throw err;
      });
  }
  return poolPromise;
}

function safeJsonParse(value) {
  if (value === null || value === undefined || value === "") return null;
  if (Buffer.isBuffer(value)) {
    try {
      const text = value.toString("utf8");
      if (!text || text.trim() === "") return null;
      return JSON.parse(text);
    } catch (e) {
      return value.toString("utf8");
    }
  }
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch (e) {
    return value;
  }
}

function parseProfileValue(value) {
  let parsed = value;
  for (let i = 0; i < 2 && typeof parsed === "string"; i += 1) {
    const next = safeJsonParse(parsed);
    if (next === parsed) break;
    parsed = next;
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

function normalizeProfileRow(row = {}) {
  const aadhaarProof = parseProfileValue(row.aadhaar_proof);
  const panProof = parseProfileValue(row.pan_proof);
  const selfImage = parseProfileValue(row.self_image);
  const otherContacts = normalizeProfileContacts(row.other_contacts);

  return {
    id: String(row.profile_id ?? row.id ?? ""),
    name: row.name ?? "",
    dateOfBirth: row.date_of_birth ?? row.dob ?? "",
    age: row.age ?? "",
    phone: row.phone ?? "",
    email: row.email ?? "",
    address: row.address ?? "",
    routeName: row.route_name ?? row.routeName ?? "",
    work: row.work ?? "",
    workPlace: row.work_place ?? "",
    officePhone: row.office_phone ?? "",
    aadhaar: row.aadhaar ?? "",
    pan: row.pan ?? "",
    aadhaarProof,
    panProof,
    otherDocument: parseProfileValue(row.other_document),
    payerLocation: row.payer_location ?? "",
    selfImage,
    otherContacts
  };
}

async function getNextProfileId() {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT profile_id
    FROM dbo.profiles
    ORDER BY profile_id;
  `);

  let maxNo = 0;
  for (const row of result.recordset || []) {
    const numericId = Number(row.profile_id ?? 0);
    if (Number.isFinite(numericId) && numericId > maxNo) maxNo = numericId;
  }

  return `PF${String(maxNo + 1).padStart(3, "0")}`;
}

function toDatabaseProfileId(profileId) {
  const match = String(profileId || "").match(/(\d+)$/);
  const raw = match ? match[1] : String(profileId || "");
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

function normalizeProfileFileType(fileType) {
  const normalized = String(fileType || "").trim();
  const mapping = {
    aadhaar_proof: "aadhaarProof",
    aadhaarProof: "aadhaarProof",
    pan_proof: "panProof",
    panProof: "panProof",
    other_document: "otherDocument",
    otherDocument: "otherDocument",
    self_image: "selfImage",
    selfImage: "selfImage"
  };
  return mapping[normalized] || normalized;
}

async function saveProfileFileRecord(profileId, fileType, fileData) {
  // Profile documents are stored directly in the profiles table columns.
  // This legacy helper is intentionally kept as a no-op to avoid writing
  // to the legacy profile_files table, which has a stricter file_type CHECK
  // constraint than the current profile schema.
  return;
}

function normalizeLoanReference(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "object") {
    const raw = value.id ?? value.profile_id ?? value.profileId ?? value.profileID ?? null;
    if (raw === null || raw === undefined || raw === "") return null;
    const numeric = Number(String(raw).trim());
    return Number.isFinite(numeric) ? numeric : String(raw).trim();
  }
  const text = String(value).trim();
  if (!text) return null;
  const numeric = Number(text);
  return Number.isFinite(numeric) ? numeric : text;
}

function buildNextLoanId(existingIds = []) {
  const ids = Array.isArray(existingIds) ? existingIds : [];
  const serialNumbers = ids
    .map(value => String(value ?? "").trim())
    .map(value => {
      const match = value.match(/(\d+)$/);
      return match ? Number(match[1]) : null;
    })
    .filter(value => Number.isInteger(value) && value >= 0);

  const nextNumber = serialNumbers.length ? Math.max(...serialNumbers) + 1 : 1;
  return String(nextNumber);
}

function normalizeAddedLoanRow(row = {}) {
  return {
    id: row.loan_id ?? row.id ?? "",
    applicant: normalizeLoanReference(safeJsonParse(row.applicant)),
    guarantor1: normalizeLoanReference(safeJsonParse(row.guarantor1)),
    guarantor2: normalizeLoanReference(safeJsonParse(row.guarantor2)),
    prefixLoanId: row.prefix_loan_id ?? row.prefixLoanId ?? "",
    loanType: row.loan_type ?? row.loanType ?? "",
    loanAmount: Number(row.loan_amount ?? row.loanAmount ?? 0),
    fileCharge: Number(row.file_charge ?? row.fileCharge ?? 0),
    disbursementMode: row.disbursement_mode ?? row.disbursementMode ?? "",
    disbursementAccountId: row.disbursement_account_id ?? row.disbursementAccountId ?? null,
    remarks: row.remarks ?? "",
    repayAmount: Number(row.repay_amount ?? row.repayAmount ?? 0),
    penaltyFee: Number(row.penalty_fee ?? row.penaltyFee ?? 0),
    tenure: Number(row.tenure ?? 0),
    emi: Number(row.emi ?? 0),
    startDate: row.start_date ?? row.startDate ?? "",
    endDate: row.end_date ?? row.endDate ?? "",
    executive: row.executive ?? "",
    assignedExecutiveId: row.assigned_executive_id ?? null,
    executive2Id: row.executive2_id ?? null,
    executive3Id: row.executive3_id ?? null,
    status: row.loan_status ?? row.status ?? "Active",
    savedAt: row.saved_at ?? row.savedAt ?? null
  };
}

async function ensureExecutiveColumns(pool) {
  // IMPORTANT: Never alter the user's existing executives table automatically.
  // If Role/Status is missing, the server reports the exact migration needed.
  const result = await pool.request().query(`
    SELECT
      CASE WHEN COL_LENGTH(N'dbo.executives', N'role') IS NULL THEN 0 ELSE 1 END AS hasRole,
      CASE WHEN COL_LENGTH(N'dbo.executives', N'status') IS NULL THEN 0 ELSE 1 END AS hasStatus;
  `);
  const row = result.recordset[0] || {};
  if (!row.hasRole || !row.hasStatus) {
    throw new Error("Executive table requires Role and Status columns. Run the provided Role_Family_NRE_Migration.sql script in GreenFinanceDB; the application will not modify your database automatically.");
  }
}

function requestIpAddress(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return (forwarded || req.socket?.remoteAddress || "unknown").slice(0, 64);
}

async function getAuthenticatedUser(req, pool) {
  const rawId = req.headers['x-executive-id'];
  const username = String(req.headers['x-executive-username'] || '').trim();
  if (!rawId && !username) return null;
  const request = pool.request();
  let where = '';
  if (rawId) {
    request.input('executive_id', sql.Int, Number(rawId));
    where = 'executive_id = @executive_id';
  } else {
    request.input('username', sql.NVarChar(80), username);
    where = 'LOWER(LTRIM(RTRIM(username))) = LOWER(LTRIM(RTRIM(@username)))';
  }
  const result = await request.query(`SELECT TOP 1 executive_id, executive_code, full_name, username, status, role FROM dbo.executives WHERE ${where};`);
  const row = result.recordset[0];
  if (!row || String(row.status || 'Active').toLowerCase() !== 'active') return null;
  return { id: Number(row.executive_id), code: row.executive_code, name: row.full_name, username: row.username, status: row.status, role: String(row.role || 'Executive') };
}

function isSuperAdmin(user) { return String(user?.role || '').trim().toLowerCase() === 'superadmin'; }
function isAdmin(user) { return ['admin', 'superadmin'].includes(String(user?.role || '').trim().toLowerCase()); }

async function getWalletBalance(db, executiveId) {
  const request = db instanceof sql.Transaction ? new sql.Request(db) : db.request();
  const result = await request.input("executive_id", sql.Int, Number(executiveId)).query(`
    SELECT
      ISNULL((SELECT SUM(amount) FROM dbo.admin_wallet_credit WHERE executive_id=@executive_id), 0)
      + ISNULL((SELECT SUM(amount) FROM dbo.transaction_tb WHERE to_ac=@executive_id AND from_loan IS NULL AND to_loan IS NULL), 0)
      - ISNULL((SELECT SUM(amount) FROM dbo.transaction_tb WHERE from_ac=@executive_id AND from_loan IS NULL AND to_loan IS NULL), 0)
      + ISNULL((SELECT SUM(amount) FROM dbo.transaction_tb WHERE to_ac=@executive_id AND from_loan IS NOT NULL), 0)
      - ISNULL((SELECT SUM(amount) FROM dbo.transaction_tb WHERE from_ac=@executive_id AND to_loan IS NOT NULL), 0)
      AS wallet_balance;
  `);
  return Number(result.recordset[0]?.wallet_balance || 0);
}

function normalizeWalletMode(value) {
  const mode = String(value || "").trim().toLowerCase();
  if (mode === "cash") return "Cash";
  if (["online", "bank", "upi", "upi / bank transfer"].includes(mode)) return "Online";
  return null;
}

async function getWalletModeBalances(db, executiveId) {
  const request = db instanceof sql.Transaction ? new sql.Request(db) : db.request();
  const result = await request.input("executive_id", sql.Int, Number(executiveId)).query(`
    SELECT
      ISNULL(SUM(CASE WHEN wallet_mode=N'Cash' AND direction=N'Credit' AND source_type<>N'AdminCredit' THEN amount
                      WHEN wallet_mode=N'Cash' AND direction=N'Debit' THEN -amount ELSE 0 END), 0)
        + ISNULL((SELECT SUM(amount) FROM dbo.admin_wallet_credit WHERE executive_id=@executive_id AND payment_mode=N'Cash'), 0) AS cash_balance,
      ISNULL(SUM(CASE WHEN wallet_mode=N'Online' AND direction=N'Credit' AND source_type<>N'AdminCredit' THEN amount
                      WHEN wallet_mode=N'Online' AND direction=N'Debit' THEN -amount ELSE 0 END), 0)
        + ISNULL((SELECT SUM(amount) FROM dbo.admin_wallet_credit WHERE executive_id=@executive_id AND payment_mode=N'Online'), 0) AS online_balance
    FROM dbo.executive_wallet_mode_ledger
    WHERE executive_id=@executive_id;
  `);
  return {
    cash: Number(result.recordset[0]?.cash_balance || 0),
    online: Number(result.recordset[0]?.online_balance || 0)
  };
}

async function recordWalletModeEntry(db, { executiveId, amount, mode, direction, sourceType, referenceId = null, createdBy = null }) {
  const request = db instanceof sql.Transaction ? new sql.Request(db) : db.request();
  await request
    .input("executive_id", sql.Int, Number(executiveId))
    .input("amount", sql.Decimal(18, 2), Math.abs(Number(amount) || 0))
    .input("wallet_mode", sql.NVarChar(10), normalizeWalletMode(mode) || "Cash")
    .input("direction", sql.NVarChar(10), direction === "Debit" ? "Debit" : "Credit")
    .input("source_type", sql.NVarChar(30), String(sourceType || "Wallet"))
    .input("reference_id", sql.NVarChar(100), referenceId == null ? null : String(referenceId))
    .input("created_by", sql.Int, createdBy == null ? null : Number(createdBy))
    .query(`
      INSERT INTO dbo.executive_wallet_mode_ledger
        (executive_id, wallet_mode, direction, amount, source_type, reference_id, created_by)
      VALUES (@executive_id, @wallet_mode, @direction, @amount, @source_type, @reference_id, @created_by);
    `);
}

async function requireUser(req, res, pool) {
  const user = await getAuthenticatedUser(req, pool);
  if (!user) { res.status(401).json({ ok: false, error: "Authentication required or account is inactive." }); return null; }
  return user;
}


let databaseSchemaPromise;

function ensureDatabaseSchema() {
  if (!databaseSchemaPromise) {
    databaseSchemaPromise = initializeDatabaseSchema();
  }
  return databaseSchemaPromise;
}

async function initializeDatabaseSchema() {
  // IMPORTANT: Existing GreenFinanceDB tables are owned by the user.
  // Never create/alter/drop/rebuild existing business tables here.
  // The payment workflow and append-only login audit are module-owned tables.
  try {
    const pool = await getPool();
    await ensureExecutiveColumns(pool);
    await pool.request().query(`
      IF OBJECT_ID(N'dbo.executive_login_audit', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.executive_login_audit (
          login_id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_executive_login_audit PRIMARY KEY,
          executive_id INT NOT NULL,
          username NVARCHAR(80) NOT NULL,
          login_time DATETIME2 NOT NULL CONSTRAINT DF_executive_login_audit_login_time DEFAULT SYSDATETIME(),
          ip_address NVARCHAR(64) NOT NULL,
          device NVARCHAR(500) NOT NULL
        );
        CREATE INDEX IX_executive_login_audit_executive_login_time
          ON dbo.executive_login_audit(executive_id, login_time DESC, login_id DESC);
      END;

      IF OBJECT_ID(N'dbo.admin_wallet_credit', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.admin_wallet_credit (
          credit_id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_admin_wallet_credit PRIMARY KEY,
          executive_id INT NOT NULL,
          amount DECIMAL(18,2) NOT NULL,
          payment_mode NVARCHAR(10) NOT NULL CONSTRAINT DF_admin_wallet_credit_mode DEFAULT N'Cash',
          created_by INT NOT NULL,
          created_at DATETIME2 NOT NULL CONSTRAINT DF_admin_wallet_credit_created DEFAULT SYSDATETIME()
        );
        CREATE INDEX IX_admin_wallet_credit_executive ON dbo.admin_wallet_credit(executive_id, created_at);
      END;

      IF COL_LENGTH(N'dbo.admin_wallet_credit', N'payment_mode') IS NULL
        ALTER TABLE dbo.admin_wallet_credit ADD payment_mode NVARCHAR(10) NOT NULL
          CONSTRAINT DF_admin_wallet_credit_mode_migration DEFAULT N'Cash' WITH VALUES;

      IF OBJECT_ID(N'dbo.wallet_transfer_request', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.wallet_transfer_request (
          transfer_id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_wallet_transfer_request PRIMARY KEY,
          from_executive_id INT NOT NULL,
          to_executive_id INT NOT NULL,
          amount DECIMAL(18,2) NOT NULL,
          payment_mode NVARCHAR(10) NOT NULL CONSTRAINT DF_wallet_transfer_request_mode DEFAULT N'Cash',
          remark NVARCHAR(1000) NULL,
          status NVARCHAR(20) NOT NULL CONSTRAINT DF_wallet_transfer_request_status DEFAULT N'Pending',
          requested_at DATETIME2 NOT NULL CONSTRAINT DF_wallet_transfer_request_requested DEFAULT SYSDATETIME(),
          decided_by INT NULL,
          decided_at DATETIME2 NULL
        );
        CREATE INDEX IX_wallet_transfer_request_recipient_status
          ON dbo.wallet_transfer_request(to_executive_id, status, requested_at DESC);
      END;

      IF COL_LENGTH(N'dbo.wallet_transfer_request', N'payment_mode') IS NULL
        ALTER TABLE dbo.wallet_transfer_request ADD payment_mode NVARCHAR(10) NOT NULL
          CONSTRAINT DF_wallet_transfer_request_mode_migration DEFAULT N'Cash' WITH VALUES;

      IF OBJECT_ID(N'dbo.executive_wallet_mode_ledger', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.executive_wallet_mode_ledger (
          entry_id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_executive_wallet_mode_ledger PRIMARY KEY,
          executive_id INT NOT NULL,
          wallet_mode NVARCHAR(10) NOT NULL,
          direction NVARCHAR(10) NOT NULL,
          amount DECIMAL(18,2) NOT NULL,
          source_type NVARCHAR(30) NOT NULL,
          reference_id NVARCHAR(100) NULL,
          created_by INT NULL,
          created_at DATETIME2 NOT NULL CONSTRAINT DF_executive_wallet_mode_ledger_created DEFAULT SYSDATETIME()
        );
        CREATE INDEX IX_executive_wallet_mode_ledger_account_mode
          ON dbo.executive_wallet_mode_ledger(executive_id, wallet_mode, entry_id);
      END;

      IF OBJECT_ID(N'dbo.tb_loan_payment', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.tb_loan_payment (
          payment_id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_tb_loan_payment PRIMARY KEY,
          loan_id NVARCHAR(50) NOT NULL,
          payment_date DATE NOT NULL,
          day_number INT NOT NULL,
          emi_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_tb_loan_payment_emi DEFAULT (0),
          paying_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_tb_loan_payment_paying DEFAULT (0),
          receiving_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_tb_loan_payment_receiving DEFAULT (0),
          remaining_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_tb_loan_payment_remaining DEFAULT (0),
          penalty_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_tb_loan_payment_penalty DEFAULT (0),
          penalty_paid BIT NOT NULL CONSTRAINT DF_tb_loan_payment_penalty_paid DEFAULT (0),
          discount_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_tb_loan_payment_discount DEFAULT (0),
          reference_id NVARCHAR(50) NULL,
          reference_remark NVARCHAR(1000) NULL,
          remark NVARCHAR(1000) NULL,
          status NVARCHAR(20) NOT NULL CONSTRAINT DF_tb_loan_payment_status DEFAULT N'Pending',
          created_by INT NULL,
          created_date DATETIME2 NOT NULL CONSTRAINT DF_tb_loan_payment_created DEFAULT SYSDATETIME(),
          modified_by INT NULL,
          modified_date DATETIME2 NULL
        );
      END;

      IF OBJECT_ID(N'dbo.tb_loan_payment_receipt', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.tb_loan_payment_receipt (
          receipt_id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_tb_loan_payment_receipt PRIMARY KEY,
          payment_id BIGINT NOT NULL,
          loan_id NVARCHAR(50) NOT NULL,
          receipt_date DATE NOT NULL,
          emi_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_tb_loan_payment_receipt_emi DEFAULT (0),
          penalty_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_tb_loan_payment_receipt_penalty DEFAULT (0),
          discount_amount DECIMAL(18,2) NOT NULL CONSTRAINT DF_tb_loan_payment_receipt_discount DEFAULT (0),
          payment_mode NVARCHAR(10) NOT NULL CONSTRAINT DF_tb_loan_payment_receipt_mode DEFAULT N'Cash',
          received_by INT NOT NULL,
          created_at DATETIME2 NOT NULL CONSTRAINT DF_tb_loan_payment_receipt_created DEFAULT SYSDATETIME()
        );
        CREATE INDEX IX_tb_loan_payment_receipt_date_user
          ON dbo.tb_loan_payment_receipt(receipt_date, received_by);
      END;

      IF COL_LENGTH(N'dbo.tb_loan_payment_receipt', N'payment_mode') IS NULL
        ALTER TABLE dbo.tb_loan_payment_receipt ADD payment_mode NVARCHAR(10) NOT NULL
          CONSTRAINT DF_tb_loan_payment_receipt_mode_migration DEFAULT N'Cash' WITH VALUES;

      IF OBJECT_ID(N'dbo.tb_loan_payment', N'U') IS NOT NULL
      BEGIN
        IF COL_LENGTH(N'dbo.tb_loan_payment', N'reference_id') IS NULL
          ALTER TABLE dbo.tb_loan_payment ADD reference_id NVARCHAR(50) NULL;
        IF COL_LENGTH(N'dbo.tb_loan_payment', N'reference_remark') IS NULL
          ALTER TABLE dbo.tb_loan_payment ADD reference_remark NVARCHAR(1000) NULL;
      END;

      IF OBJECT_ID(N'dbo.tb_loan_payment', N'U') IS NOT NULL
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM sys.indexes
          WHERE name = N'UX_tb_loan_payment_loan_day'
            AND object_id = OBJECT_ID(N'dbo.tb_loan_payment')
        )
        BEGIN
          CREATE UNIQUE INDEX UX_tb_loan_payment_loan_day
            ON dbo.tb_loan_payment(loan_id, day_number);
        END;

        IF NOT EXISTS (
          SELECT 1 FROM sys.indexes
          WHERE name = N'IX_tb_loan_payment_loan_date'
            AND object_id = OBJECT_ID(N'dbo.tb_loan_payment')
        )
        BEGIN
          CREATE INDEX IX_tb_loan_payment_loan_date
            ON dbo.tb_loan_payment(loan_id, payment_date);
        END;
      END;
    `);

    const accountRows = await pool.request().query(`SELECT executive_id FROM dbo.executives;`);
    for (const account of accountRows.recordset) {
      const existingModeEntries = await pool.request()
        .input("executive_id", sql.Int, Number(account.executive_id))
        .query(`SELECT TOP 1 entry_id FROM dbo.executive_wallet_mode_ledger WHERE executive_id=@executive_id;`);
      if (existingModeEntries.recordset.length) continue;
      const openingBalance = await getWalletBalance(pool, Number(account.executive_id));
      await recordWalletModeEntry(pool, {
        executiveId: Number(account.executive_id),
        amount: Math.abs(openingBalance),
        mode: "Cash",
        direction: openingBalance < 0 ? "Debit" : "Credit",
        sourceType: "Opening"
      });
    }
  } catch (error) {
    console.error("Payment schema init failed:", error);
    databaseSchemaPromise = null;
    throw error;
  }
}
async function getProfileColumnMap() {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT COLUMN_NAME
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'profiles';
  `);
  const names = new Set((result.recordset || []).map(r => String(r.COLUMN_NAME || "").toLowerCase()));

  return {
    nameColumn: names.has("name") ? "name" : (names.has("full_name") ? "full_name" : "name"),
    dateOfBirthColumn: names.has("date_of_birth") ? "date_of_birth" : null,
    phoneColumn: names.has("phone") ? "phone" : (names.has("phone_number") ? "phone_number" : "phone"),
    emailColumn: names.has("email") ? "email" : (names.has("email_address") ? "email_address" : "email"),
    workColumn: names.has("work") ? "work" : (names.has("work_title") ? "work_title" : "work"),
    workPlaceColumn: names.has("work_place") ? "work_place" : "work_place",
    officePhoneColumn: names.has("office_phone") ? "office_phone" : "office_phone",
    aadhaarColumn: names.has("aadhaar") ? "aadhaar" : (names.has("aadhaar_number") ? "aadhaar_number" : "aadhaar"),
    panColumn: names.has("pan") ? "pan" : (names.has("pan_number") ? "pan_number" : "pan"),
    aadhaarProofColumn: names.has("aadhaar_proof") ? "aadhaar_proof" : "aadhaar_proof",
    panProofColumn: names.has("pan_proof") ? "pan_proof" : "pan_proof",
    selfImageColumn: names.has("self_image") ? "self_image" : "self_image",
    otherContactsColumn: names.has("other_contacts") ? "other_contacts" : "other_contacts"
  };
}

function normalizeExecutiveRow(row = {}) {
  const id = row.executive_code ?? row.id ?? row.executive_id ?? "";
  const status = row.status === "Acitve" ? "Active" : (row.status || "Active");
  return {
    executive_id: row.executive_id ?? null,
    executive_code: String(row.executive_code ?? id ?? ""),
    id: String(id ?? ""),
    name: row.full_name ?? row.name ?? "",
    phone: row.phone_number ?? row.phone ?? "",
    email: row.email_address ?? row.email ?? "",
    username: row.username ?? "",
    password: row.password_value ?? row.password ?? "",
    joining: row.joining_date ? new Date(row.joining_date).toISOString().slice(0, 10) : (row.joining || ""),
    status,
    role: String(row.role || row.Role || "Executive").trim() || "Executive",
    last_login_time: row.last_login_time ?? null,
    last_login_device: row.last_login_device ?? null,
    last_login_ip: row.last_login_ip ?? null,
    photo: safeJsonParse(row.photo) || safeJsonParse(row.self_image) || null
  };
}

function normalizeExecutiveUsername(value) {
  return String(value ?? "").trim();
}

async function isExecutiveUsernameTaken(pool, username, excludeExecutiveId = null) {
  const normalized = normalizeExecutiveUsername(username);
  if (!normalized) return false;

  const request = pool.request().input("username", sql.NVarChar(80), normalized);
  if (excludeExecutiveId !== null && excludeExecutiveId !== undefined && excludeExecutiveId !== "") {
    request.input("exclude_executive_id", sql.Int, Number(excludeExecutiveId));
  }

  const excludeClause = excludeExecutiveId !== null && excludeExecutiveId !== undefined && excludeExecutiveId !== ""
    ? " AND executive_id <> @exclude_executive_id"
    : "";

  const query = `
    SELECT TOP 1 executive_id
    FROM dbo.executives
    WHERE username IS NOT NULL
      AND LOWER(LTRIM(RTRIM(username))) = LOWER(LTRIM(RTRIM(@username)))
      ${excludeClause};
  `;

  const result = await request.query(query);
  return result.recordset.length > 0;
}

function isExecutiveUsernameDuplicateError(error) {
  const message = String(error && error.message ? error.message : "");
  return /UQ_executives_username|UX_executives_username_not_null/i.test(message);
}

app.get("/api/health", async (req, res) => {
  try {
    const pool = await getPool();
    await ensureExecutiveColumns(pool);
    const result = await pool.request().query("SELECT DB_NAME() AS databaseName, @@SERVERNAME AS serverName;");
    res.json({
      ok: true,
      server: result.recordset[0].serverName,
      database: result.recordset[0].databaseName,
      authentication: databaseAuthenticationLabel(),
      username: useSqlAuthentication ? config.user : null
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/login", async (req, res) => {
  const rawUsername = (req.body && req.body.username) ?? "";
  const rawPassword = (req.body && req.body.password) ?? "";
  const username = String(rawUsername).trim();
  const password = String(rawPassword).trim();

  if (!username || !password) {
    return res.status(400).json({ ok: false, error: "Username and password are required." });
  }

  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const result = await pool.request()
      .input("username", sql.NVarChar(80), username)
      .input("password", sql.NVarChar(255), password)
      .query(`
        SELECT
          executive_id,
          executive_code,
          full_name,
          username,
          phone_number,
          email_address,
          joining_date,
          status,
          role
        FROM dbo.executives
        WHERE LOWER(LTRIM(RTRIM(username))) = LOWER(LTRIM(RTRIM(@username)))
          AND LOWER(LTRIM(RTRIM(password_value))) = LOWER(LTRIM(RTRIM(@password)))
          AND LOWER(LTRIM(RTRIM(ISNULL(status, N'Active')))) = N'active';
      `);

    if (!result.recordset.length) {
      return res.status(401).json({ ok: false, error: "Invalid username or password." });
    }

    const user = result.recordset[0];
    await pool.request()
      .input("executive_id", sql.Int, Number(user.executive_id))
      .input("username", sql.NVarChar(80), String(user.username || username))
      .input("ip_address", sql.NVarChar(64), requestIpAddress(req))
      .input("device", sql.NVarChar(500), String(req.headers["user-agent"] || "Unknown device").slice(0, 500))
      .query(`
        INSERT INTO dbo.executive_login_audit (executive_id, username, login_time, ip_address, device)
        VALUES (@executive_id, @username, SYSDATETIME(), @ip_address, @device);
      `);
    return res.json({
      ok: true,
      user: {
        id: user.executive_id,
        code: user.executive_code,
        name: user.full_name,
        username: user.username,
        phone: user.phone_number,
        email: user.email_address,
        joiningDate: user.joining_date,
        status: user.status,
        role: String(user.role || "Executive")
      }
    });
  } catch (error) {
    console.error("Login failed:", error);
    return res.status(500).json({ ok: false, error: error.message });
  }
});

function normalizePrefixLoanRow(row = {}) {
  return {
    id: Number(row.id ?? 0),
    planName: String(row.plan_name ?? row.planName ?? row.loan_type ?? row.type ?? "").trim(),
    frequency: String(row.frequency ?? "Daily").trim(),
    customDays: row.custom_days == null ? null : Number(row.custom_days),
    type: row.loan_type ?? row.type ?? "",
    amount: Number(row.loan_amount ?? row.amount ?? 0),
    repay: Number(row.repay_amount ?? row.repay ?? 0),
    emi: Number(row.emi ?? 0),
    tenure: Number(row.tenure ?? 0),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null
  };
}

app.get("/api/prefix-loans", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can access Prefix Loans."}); return; }
    const result = await pool.request().query(`
      SELECT id, plan_name, frequency, custom_days, loan_type, loan_amount, repay_amount, emi, tenure, created_at, updated_at
      FROM dbo.prefix_loans
      ORDER BY id;
    `);
    res.json({ ok: true, data: result.recordset.map(normalizePrefixLoanRow) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/prefix-loans", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const authPool = await getPool();
    const user = await requireUser(req, res, authPool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can manage Prefix Loans."}); return; }
    const payload = req.body || {};
    const planName = String(payload.planName ?? payload.plan_name ?? "").trim();
    const frequency = String(payload.frequency ?? "Daily").trim().toLowerCase();
    const customDays = Number(payload.customDays ?? payload.custom_days ?? 0);
    const type = String(payload.type ?? payload.loan_type ?? "").trim();
    const amount = Number(payload.amount ?? payload.loan_amount ?? 0);
    const repay = Number(payload.repay ?? payload.repay_amount ?? 0);
    const emi = Number(payload.emi ?? 0);
    const tenure = Number(payload.tenure ?? 0);
    if (!planName) return res.status(400).json({ ok: false, error: "Loan Plan Name is required." });
    if (!type) return res.status(400).json({ ok: false, error: "Loan Type is required." });
    if (!["daily", "weekly", "monthly", "custom days"].includes(frequency)) return res.status(400).json({ ok: false, error: "Select a valid repayment frequency." });
    if (frequency === "custom days" && (!Number.isInteger(customDays) || customDays < 1 || customDays > 365)) return res.status(400).json({ ok: false, error: "Custom frequency must be between 1 and 365 days." });
    if (amount < 0 || repay < 0 || emi < 0 || tenure < 0) return res.status(400).json({ ok: false, error: "Loan values cannot be negative." });

    const pool = await getPool();
    const result = await pool.request()
      .input("loan_type", sql.NVarChar(200), type)
      .input("plan_name", sql.NVarChar(150), planName)
      .input("frequency", sql.NVarChar(20), frequency)
      .input("custom_days", sql.Int, frequency === "custom days" ? customDays : null)
      .input("loan_amount", sql.Decimal(18, 2), amount)
      .input("repay_amount", sql.Decimal(18, 2), repay)
      .input("emi", sql.Decimal(18, 2), emi)
      .input("tenure", sql.Int, tenure)
      .query(`
        INSERT INTO dbo.prefix_loans (plan_name, frequency, custom_days, loan_type, loan_amount, repay_amount, emi, tenure)
        OUTPUT INSERTED.id, INSERTED.plan_name, INSERTED.frequency, INSERTED.custom_days, INSERTED.loan_type, INSERTED.loan_amount, INSERTED.repay_amount, INSERTED.emi, INSERTED.tenure, INSERTED.created_at, INSERTED.updated_at
        VALUES (@plan_name, @frequency, @custom_days, @loan_type, @loan_amount, @repay_amount, @emi, @tenure);
      `);

    const row = result.recordset[0];
    const legacyId = String(payload.legacyId || "").trim();
    if (legacyId && /^PL\d+$/i.test(legacyId)) {
      await pool.request()
        .input("legacy_id", sql.NVarChar(50), legacyId)
        .input("new_id", sql.NVarChar(50), String(row.id))
        .query(`UPDATE dbo.added_loans SET prefix_loan_id = @new_id WHERE prefix_loan_id = @legacy_id;`)
        .catch(() => {});
    }

    res.json({ ok: true, prefixLoan: normalizePrefixLoanRow(row) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.put("/api/prefix-loans/:id", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const authPool = await getPool();
    const user = await requireUser(req, res, authPool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can manage Prefix Loans."}); return; }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ ok: false, error: "Invalid Prefix Loan ID." });
    const payload = req.body || {};
    const planName = String(payload.planName ?? payload.plan_name ?? "").trim();
    const frequency = String(payload.frequency ?? "Daily").trim().toLowerCase();
    const customDays = Number(payload.customDays ?? payload.custom_days ?? 0);
    const type = String(payload.type ?? payload.loan_type ?? "").trim();
    const amount = Number(payload.amount ?? payload.loan_amount ?? 0);
    const repay = Number(payload.repay ?? payload.repay_amount ?? 0);
    const emi = Number(payload.emi ?? 0);
    const tenure = Number(payload.tenure ?? 0);
    if (!planName) return res.status(400).json({ ok: false, error: "Loan Plan Name is required." });
    if (!type) return res.status(400).json({ ok: false, error: "Loan Type is required." });
    if (!["daily", "weekly", "monthly", "custom days"].includes(frequency)) return res.status(400).json({ ok: false, error: "Select a valid repayment frequency." });
    if (frequency === "custom days" && (!Number.isInteger(customDays) || customDays < 1 || customDays > 365)) return res.status(400).json({ ok: false, error: "Custom frequency must be between 1 and 365 days." });

    const pool = await getPool();
    const result = await pool.request()
      .input("id", sql.BigInt, id)
      .input("loan_type", sql.NVarChar(200), type)
      .input("plan_name", sql.NVarChar(150), planName)
      .input("frequency", sql.NVarChar(20), frequency)
      .input("custom_days", sql.Int, frequency === "custom days" ? customDays : null)
      .input("loan_amount", sql.Decimal(18, 2), amount)
      .input("repay_amount", sql.Decimal(18, 2), repay)
      .input("emi", sql.Decimal(18, 2), emi)
      .input("tenure", sql.Int, tenure)
      .query(`
        UPDATE dbo.prefix_loans
        SET plan_name=@plan_name, frequency=@frequency, custom_days=@custom_days, loan_type=@loan_type, loan_amount=@loan_amount, repay_amount=@repay_amount, emi=@emi, tenure=@tenure, updated_at=SYSDATETIME()
        OUTPUT INSERTED.id, INSERTED.plan_name, INSERTED.frequency, INSERTED.custom_days, INSERTED.loan_type, INSERTED.loan_amount, INSERTED.repay_amount, INSERTED.emi, INSERTED.tenure, INSERTED.created_at, INSERTED.updated_at
        WHERE id=@id;
      `);
    if (!result.recordset.length) return res.status(404).json({ ok: false, error: "Prefix Loan not found." });
    res.json({ ok: true, prefixLoan: normalizePrefixLoanRow(result.recordset[0]) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.delete("/api/prefix-loans/:id", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const authPool = await getPool();
    const user = await requireUser(req, res, authPool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can manage Prefix Loans."}); return; }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ ok: false, error: "Invalid Prefix Loan ID." });
    const pool = await getPool();
    const result = await pool.request().input("id", sql.BigInt, id).query(`DELETE FROM dbo.prefix_loans WHERE id=@id;`);
    res.json({ ok: true, deleted: result.rowsAffected[0] > 0 });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/bootstrap", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    const tables = [
      { key: "la_prefix", table: "prefix_loans", shape: "array" },
      { key: "la_exec", table: "executives", shape: "array" },
      { key: "la_customers", table: "customers", shape: "array" },
      { key: "la_apps", table: "loan_applications", shape: "array" },
      { key: "la_reject", table: "rejected_loans", shape: "array" },
      { key: "la_merged", table: "merged_loans", shape: "array" },
      { key: "la_wallet", table: "executive_wallet", shape: "object" },
      { key: "la_history", table: "payment_history", shape: "array" },
      { key: "gf_profiles", table: "profiles", shape: "array" },
      { key: "la_add_loans", table: "added_loans", shape: "array" }
    ];

    const out = {};

    await Promise.all(tables.map(async meta => {
      try {
        const request = pool.request();
        const query = meta.key === "la_exec"
          ? `SELECT e.*,
                    last_login.login_time AS last_login_time,
                    last_login.device AS last_login_device,
                    last_login.ip_address AS last_login_ip
             FROM dbo.executives AS e
             OUTER APPLY (
               SELECT TOP 1 a.login_time, a.device, a.ip_address
               FROM dbo.executive_login_audit AS a
               WHERE a.executive_id = e.executive_id
               ORDER BY a.login_time DESC, a.login_id DESC
             ) AS last_login;`
          : (meta.key === "gf_profiles" && !isAdmin(user))
          ? `SELECT p.* FROM dbo.profiles AS p
             WHERE EXISTS (
               SELECT 1 FROM dbo.added_loans AS l
               WHERE TRY_CONVERT(INT, l.applicant) = p.profile_id
                 AND (l.assigned_executive_id = @executive_id OR l.executive2_id = @executive_id
                      OR l.executive3_id = @executive_id
                      OR LOWER(LTRIM(RTRIM(ISNULL(l.executive, N'')))) = LOWER(LTRIM(RTRIM(@executive_name))))
             );`
          : (meta.key === "la_add_loans" && !isAdmin(user))
          ? `SELECT * FROM dbo.${meta.table}
             WHERE assigned_executive_id = @executive_id
                OR executive2_id = @executive_id
                OR executive3_id = @executive_id
                OR LOWER(LTRIM(RTRIM(ISNULL(executive, N'')))) = LOWER(LTRIM(RTRIM(@executive_name)));`
          : `SELECT * FROM dbo.${meta.table};`;
        if ((meta.key === "la_add_loans" || meta.key === "gf_profiles") && !isAdmin(user)) {
          request.input("executive_id", sql.Int, user.id);
          request.input("executive_name", sql.NVarChar(200), user.name);
        }
        const result = await request.query(query);
        if (meta.key === "la_exec" && !isAdmin(user)) {
          out[meta.key] = [];
        } else if (result.recordset.length || meta.key !== "la_prefix") {
          out[meta.key] = meta.key === "la_exec"
            ? result.recordset.map(normalizeExecutiveRow)
            : meta.key === "la_add_loans"
              ? result.recordset.map(normalizeAddedLoanRow)
              : result.recordset.map(row => row);
        }
      } catch (tableError) {
        console.warn(`Bootstrap skipped table dbo.${meta.table}:`, tableError.message);
        if (meta.key === "la_wallet") {
          try {
            const request = pool.request()
              .input("is_admin", sql.Bit, isAdmin(user) ? 1 : 0)
              .input("executive_id", sql.Int, Number(user.id));
            const result = await request.query(`
              ;WITH Collected AS (
                SELECT received_by AS executive_id,
                       SUM(ISNULL(emi_amount, 0) + ISNULL(penalty_amount, 0) - ISNULL(discount_amount, 0)) AS collected
                FROM dbo.tb_loan_payment_receipt
                GROUP BY received_by
              ), Submitted AS (
                SELECT t.from_ac AS executive_id, SUM(t.amount) AS submitted
                FROM dbo.transaction_tb AS t
                INNER JOIN dbo.executives AS target ON target.executive_id = t.to_ac
                WHERE t.from_loan IS NULL
                  AND LOWER(LTRIM(RTRIM(ISNULL(target.role, N'')))) IN (N'admin', N'superadmin')
                GROUP BY t.from_ac
              )
              SELECT e.full_name AS name,
                     ISNULL(c.collected, 0) AS collected,
                     ISNULL(s.submitted, 0) AS submitted
              FROM dbo.executives AS e
              LEFT JOIN Collected AS c ON c.executive_id = e.executive_id
              LEFT JOIN Submitted AS s ON s.executive_id = e.executive_id
              WHERE @is_admin = 1 OR e.executive_id = @executive_id;
            `);
            out[meta.key] = Object.fromEntries(result.recordset.map(row => [row.name, {
              collected: Number(row.collected || 0),
              submitted: Number(row.submitted || 0)
            }]));
          } catch (walletError) {
            console.warn("Dashboard wallet fallback could not be built:", walletError.message);
          }
        }
      }
    }));

    const wallets = await pool.request()
      .input("is_admin", sql.Bit, isAdmin(user) ? 1 : 0)
      .input("executive_id", sql.Int, Number(user.id))
      .query(`
        SELECT e.executive_id, e.full_name AS name,
          ISNULL(collected.amount, 0) AS collected,
          ISNULL(submitted.amount, 0) AS submitted,
          ISNULL(received.amount, 0) AS transfers_received,
          ISNULL(sent.amount, 0) AS transfers_sent,
          ISNULL(disbursed.amount, 0) AS loans_disbursed,
          ISNULL(credits.amount, 0) AS wallet_credits,
          ISNULL(modes.cash_balance, 0) AS cash_balance,
          ISNULL(modes.online_balance, 0) AS online_balance
        FROM dbo.executives e
        OUTER APPLY (SELECT SUM(t.amount) AS amount FROM dbo.transaction_tb t WHERE t.to_ac=e.executive_id AND t.from_loan IS NOT NULL) collected
        OUTER APPLY (SELECT SUM(t.amount) AS amount FROM dbo.transaction_tb t JOIN dbo.executives target ON target.executive_id=t.to_ac WHERE t.from_ac=e.executive_id AND t.from_loan IS NULL AND t.to_loan IS NULL AND LOWER(LTRIM(RTRIM(ISNULL(target.role,N'')))) IN (N'admin',N'superadmin')) submitted
        OUTER APPLY (SELECT SUM(t.amount) AS amount FROM dbo.transaction_tb t WHERE t.to_ac=e.executive_id AND t.from_loan IS NULL AND t.to_loan IS NULL) received
        OUTER APPLY (SELECT SUM(t.amount) AS amount FROM dbo.transaction_tb t WHERE t.from_ac=e.executive_id AND t.from_loan IS NULL AND t.to_loan IS NULL) sent
        OUTER APPLY (SELECT SUM(t.amount) AS amount FROM dbo.transaction_tb t WHERE t.from_ac=e.executive_id AND t.to_loan IS NOT NULL) disbursed
        OUTER APPLY (SELECT SUM(c.amount) AS amount FROM dbo.admin_wallet_credit c WHERE c.executive_id=e.executive_id) credits
        OUTER APPLY (
          SELECT
            SUM(CASE WHEN wallet_mode=N'Cash' AND direction=N'Credit' AND source_type<>N'AdminCredit' THEN amount WHEN wallet_mode=N'Cash' AND direction=N'Debit' THEN -amount ELSE 0 END)
              + ISNULL((SELECT SUM(c.amount) FROM dbo.admin_wallet_credit c WHERE c.executive_id=e.executive_id AND c.payment_mode=N'Cash'), 0) AS cash_balance,
            SUM(CASE WHEN wallet_mode=N'Online' AND direction=N'Credit' AND source_type<>N'AdminCredit' THEN amount WHEN wallet_mode=N'Online' AND direction=N'Debit' THEN -amount ELSE 0 END)
              + ISNULL((SELECT SUM(c.amount) FROM dbo.admin_wallet_credit c WHERE c.executive_id=e.executive_id AND c.payment_mode=N'Online'), 0) AS online_balance
          FROM dbo.executive_wallet_mode_ledger
          WHERE executive_id=e.executive_id
        ) modes
        WHERE @is_admin=1 OR e.executive_id=@executive_id;
      `);
    out.la_wallet = Object.fromEntries(wallets.recordset.map(row => {
      const collected = Number(row.collected || 0);
      const submitted = Number(row.submitted || 0);
      const walletBalance = Number(row.wallet_credits || 0) + Number(row.transfers_received || 0)
        + collected - Number(row.transfers_sent || 0) - Number(row.loans_disbursed || 0);
      return [row.name, {
        collected, submitted, walletBalance, adminBalance: walletBalance,
        cashBalance: Number(row.cash_balance || 0), onlineBalance: Number(row.online_balance || 0)
      }];
    }));

    res.json(out);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/admin-wallet/credit", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    if (!isAdmin(user)) return res.status(403).json({ ok: false, error: "Only Admin or Super Admin can add wallet amount." });
    const amount = Number(req.body?.amount);
    const paymentMode = normalizeWalletMode(req.body?.mode);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 9999999999999999) {
      return res.status(400).json({ ok: false, error: "Enter a valid amount greater than zero." });
    }
    if (!paymentMode) return res.status(400).json({ ok:false, error:"Select Cash or Online mode." });
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await new sql.Request(tx)
        .input("executive_id", sql.Int, Number(user.id))
        .query(`SELECT executive_id FROM dbo.executives WITH (UPDLOCK, HOLDLOCK) WHERE executive_id=@executive_id;`);
      const inserted = await new sql.Request(tx)
        .input("executive_id", sql.Int, Number(user.id))
        .input("amount", sql.Decimal(18, 2), amount)
        .input("payment_mode", sql.NVarChar(10), paymentMode)
        .input("created_by", sql.Int, Number(user.id))
        .query(`
          INSERT INTO dbo.admin_wallet_credit(executive_id, amount, payment_mode, created_by)
          OUTPUT INSERTED.credit_id
          VALUES(@executive_id, @amount, @payment_mode, @created_by);
        `);
      await recordWalletModeEntry(tx, {
        executiveId: Number(user.id), amount, mode: paymentMode, direction: "Credit",
        sourceType: "AdminCredit", referenceId: inserted.recordset[0]?.credit_id, createdBy: Number(user.id)
      });
      await tx.commit();
    } catch (error) {
      try { await tx.rollback(); } catch (_) {}
      throw error;
    }
    const modeBalances = await getWalletModeBalances(pool, user.id);
    res.json({ ok: true, adminBalance: await getWalletBalance(pool, user.id), cashBalance: modeBalances.cash, onlineBalance: modeBalances.online });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/profiles", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    const columnMap = await getProfileColumnMap();
    const profileRequest = pool.request()
      .input("is_admin", sql.Bit, isAdmin(user) ? 1 : 0)
      .input("executive_id", sql.Int, Number(user.id))
      .input("executive_name", sql.NVarChar(200), user.name || "");
    const result = await profileRequest.query(`
      SELECT p.profile_id,
             p.${columnMap.nameColumn} AS name,
             ${columnMap.dateOfBirthColumn ? `p.${columnMap.dateOfBirthColumn}` : "CAST(NULL AS DATE)"} AS date_of_birth,
             p.age,
             p.${columnMap.phoneColumn} AS phone,
             p.${columnMap.emailColumn} AS email,
             p.address,
             p.route_name,
             p.${columnMap.workColumn} AS work,
             p.${columnMap.workPlaceColumn} AS work_place,
             p.${columnMap.officePhoneColumn} AS office_phone,
             p.${columnMap.aadhaarColumn} AS aadhaar,
             p.${columnMap.panColumn} AS pan,
             p.${columnMap.aadhaarProofColumn} AS aadhaar_proof,
             p.${columnMap.panProofColumn} AS pan_proof,
             p.${columnMap.selfImageColumn} AS self_image,
             p.${columnMap.otherContactsColumn} AS other_contacts, p.payer_location, p.other_document
      FROM dbo.profiles AS p
      WHERE @is_admin = 1 OR EXISTS (
        SELECT 1 FROM dbo.added_loans AS l
        WHERE TRY_CONVERT(INT, l.applicant) = p.profile_id
          AND (l.assigned_executive_id = @executive_id OR l.executive2_id = @executive_id
               OR l.executive3_id = @executive_id
               OR LOWER(LTRIM(RTRIM(ISNULL(l.executive, N'')))) = LOWER(LTRIM(RTRIM(@executive_name))))
      )
      ORDER BY p.profile_id;
    `);

    const rows = result.recordset.map(normalizeProfileRow);
    const ids = rows.map(p => p.id).filter(Boolean);
    if (ids.length) {
      const safeIds = ids.map(id => `'${String(id).replace(/'/g, "''")}'`).join(", ");
      const fileResult = await pool.request().query(`
        SELECT profile_id, file_type, file_data
        FROM dbo.profile_files
        WHERE profile_id IN (${safeIds});
      `);

      const fileMap = {};
      for (const row of fileResult.recordset) {
        const value = parseProfileValue(row.file_data);
        const field = normalizeProfileFileType(row.file_type);
        if (field && value) {
          fileMap[row.profile_id] ||= {};
          fileMap[row.profile_id][field] = value;
        }
      }

      for (const profile of rows) {
        const files = fileMap[profile.id] || {};
        if (files.aadhaarProof) profile.aadhaarProof = files.aadhaarProof;
        if (files.panProof) profile.panProof = files.panProof;
        if (files.selfImage) profile.selfImage = files.selfImage;
      }
    }

    res.json({ ok: true, data: rows });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/profiles", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const authPool = await getPool();
    const user = await requireUser(req, res, authPool);
    if (!user) return;
    const payload = req.body || {};
    const profileId = String(payload.id || await getNextProfileId()).trim();
    const profile = {
      id: profileId,
      name: String(payload.name || "").trim(),
      dateOfBirth: String(payload.dateOfBirth || "").trim(),
      age: Number(payload.age || 0),
      phone: String(payload.phone || "").trim(),
      email: String(payload.email || "").trim(),
      address: String(payload.address || "").trim(),
      routeName: String(payload.routeName || "").trim(),
      work: String(payload.work || "").trim(),
      workPlace: String(payload.workPlace || "").trim(),
      officePhone: String(payload.officePhone || "").trim(),
      aadhaar: String(payload.aadhaar || "").trim(),
      pan: String(payload.pan || "").trim(),
      aadhaarProof: payload.aadhaarProof || null,
      panProof: payload.panProof || null,
      selfImage: payload.selfImage || null,
      otherContacts: Array.isArray(payload.otherContacts) ? payload.otherContacts : [],
      payerLocation: String(payload.payerLocation || ""),
      otherDocument: payload.otherDocument || null
    };

    const pool = await getPool();

    const duplicateCheck = await pool.request()
      .input("phone", sql.NVarChar(30), profile.phone || "")
      .input("aadhaar", sql.NVarChar(50), profile.aadhaar || "")
      .input("pan", sql.NVarChar(50), profile.pan || "")
      .input("profile_id", sql.Int, 0)
      .query(`
        SELECT TOP 1 profile_id
        FROM dbo.profiles
        WHERE profile_id <> @profile_id
          AND ((LEN(@phone) > 0 AND phone = @phone)
            OR (LEN(@aadhaar) > 0 AND aadhaar = @aadhaar)
            OR (LEN(@pan) > 0 AND pan = @pan));
      `);

    if (duplicateCheck.recordset.length) {
      return res.status(409).json({ ok: false, error: "A profile already exists with this mobile number, Aadhaar number, or PAN number." });
    }

    const columnMap = await getProfileColumnMap();
    const request = pool.request()
      .input("age", sql.Int, Number.isFinite(profile.age) ? profile.age : 0)
      .input("address", sql.NVarChar(500), profile.address)
      .input("route_name", sql.NVarChar(150), profile.routeName)
      .input("aadhaar_proof", sql.NVarChar(sql.MAX), JSON.stringify(profile.aadhaarProof))
      .input("pan_proof", sql.NVarChar(sql.MAX), JSON.stringify(profile.panProof))
      .input("self_image", sql.NVarChar(sql.MAX), JSON.stringify(profile.selfImage))
      .input("other_contacts", sql.NVarChar(sql.MAX), JSON.stringify(profile.otherContacts))
      .input("payer_location", sql.NVarChar(20), profile.payerLocation)
      .input("other_document", sql.NVarChar(sql.MAX), JSON.stringify(profile.otherDocument));
    if (columnMap.dateOfBirthColumn) {
      request.input("date_of_birth", sql.Date, profile.dateOfBirth ? new Date(`${profile.dateOfBirth}T00:00:00.000Z`) : null);
    }

    if (columnMap.nameColumn === "name") {
      request.input("name", sql.NVarChar(200), profile.name);
    } else {
      request.input("full_name", sql.NVarChar(200), profile.name);
    }

    if (columnMap.phoneColumn === "phone") {
      request.input("phone", sql.NVarChar(30), profile.phone);
    } else {
      request.input("phone_number", sql.NVarChar(30), profile.phone);
    }

    if (columnMap.emailColumn === "email") {
      request.input("email", sql.NVarChar(200), profile.email);
    } else {
      request.input("email_address", sql.NVarChar(200), profile.email);
    }

    if (columnMap.workColumn === "work") {
      request.input("work", sql.NVarChar(200), profile.work);
    } else {
      request.input("work_title", sql.NVarChar(200), profile.work);
    }

    request.input("work_place", sql.NVarChar(200), profile.workPlace)
      .input("office_phone", sql.NVarChar(30), profile.officePhone);

    if (columnMap.aadhaarColumn === "aadhaar") {
      request.input("aadhaar", sql.NVarChar(50), profile.aadhaar);
    } else {
      request.input("aadhaar_number", sql.NVarChar(50), profile.aadhaar);
    }

    if (columnMap.panColumn === "pan") {
      request.input("pan", sql.NVarChar(50), profile.pan);
    } else {
      request.input("pan_number", sql.NVarChar(50), profile.pan);
    }

    const insertColumns = [
      "profile_id",
      columnMap.nameColumn,
      "age",
      columnMap.phoneColumn,
      columnMap.emailColumn,
      "address",
      "route_name",
      columnMap.workColumn,
      "work_place",
      "office_phone",
      columnMap.aadhaarColumn,
      columnMap.panColumn,
      "aadhaar_proof",
      "pan_proof",
      "self_image",
      "other_contacts",
      "payer_location",
      "other_document",
      "created_at",
      "updated_at"
    ];
    if (columnMap.dateOfBirthColumn) insertColumns.splice(3, 0, columnMap.dateOfBirthColumn);
    const insertValues = [
      `@${columnMap.nameColumn === "name" ? "name" : "full_name"}`,
      "@age",
      `@${columnMap.phoneColumn === "phone" ? "phone" : "phone_number"}`,
      `@${columnMap.emailColumn === "email" ? "email" : "email_address"}`,
      "@address",
      "@route_name",
      `@${columnMap.workColumn === "work" ? "work" : "work_title"}`,
      "@work_place", "@office_phone",
      `@${columnMap.aadhaarColumn === "aadhaar" ? "aadhaar" : "aadhaar_number"}`,
      `@${columnMap.panColumn === "pan" ? "pan" : "pan_number"}`,
      "@aadhaar_proof", "@pan_proof", "@self_image", "@other_contacts", "@payer_location", "@other_document",
      "SYSDATETIME()", "SYSDATETIME()"
    ];
    if (columnMap.dateOfBirthColumn) insertValues.splice(2, 0, "@date_of_birth");

    await request.query(`
      INSERT INTO dbo.profiles (${insertColumns.filter(col => col !== "profile_id").join(", ")})
      VALUES (${insertValues.join(", ")});
    `);

    res.json({ ok: true, profile: profile });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.put("/api/profiles/:id", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const poolAuth = await getPool();
    const user = await requireUser(req, res, poolAuth);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can edit profiles."}); return; }
    const payload = req.body || {};
    const profileId = String(req.params.id || payload.id || "").trim();
    if (!profileId) {
      return res.status(400).json({ ok: false, error: "Profile id is required." });
    }

    const profile = {
      id: profileId,
      name: String(payload.name || "").trim(),
      dateOfBirth: String(payload.dateOfBirth || "").trim(),
      age: Number(payload.age || 0),
      phone: String(payload.phone || "").trim(),
      email: String(payload.email || "").trim(),
      address: String(payload.address || "").trim(),
      routeName: String(payload.routeName || "").trim(),
      work: String(payload.work || "").trim(),
      workPlace: String(payload.workPlace || "").trim(),
      officePhone: String(payload.officePhone || "").trim(),
      aadhaar: String(payload.aadhaar || "").trim(),
      pan: String(payload.pan || "").trim(),
      aadhaarProof: payload.aadhaarProof || null,
      panProof: payload.panProof || null,
      selfImage: payload.selfImage || null,
      otherContacts: Array.isArray(payload.otherContacts) ? payload.otherContacts : [],
      payerLocation: String(payload.payerLocation || ""),
      otherDocument: payload.otherDocument || null
    };

    const pool = await getPool();

    const duplicateCheck = await pool.request()
      .input("phone", sql.NVarChar(30), profile.phone || "")
      .input("aadhaar", sql.NVarChar(50), profile.aadhaar || "")
      .input("pan", sql.NVarChar(50), profile.pan || "")
      .input("profile_id", sql.Int, toDatabaseProfileId(profileId))
      .query(`
        SELECT TOP 1 profile_id
        FROM dbo.profiles
        WHERE profile_id <> @profile_id
          AND ((LEN(@phone) > 0 AND phone = @phone)
            OR (LEN(@aadhaar) > 0 AND aadhaar = @aadhaar)
            OR (LEN(@pan) > 0 AND pan = @pan));
      `);

    if (duplicateCheck.recordset.length) {
      return res.status(409).json({ ok: false, error: "A profile already exists with this mobile number, Aadhaar number, or PAN number." });
    }

    const columnMap = await getProfileColumnMap();
    const request = pool.request()
      .input("age", sql.Int, Number.isFinite(profile.age) ? profile.age : 0)
      .input("address", sql.NVarChar(500), profile.address)
      .input("route_name", sql.NVarChar(150), profile.routeName)
      .input("aadhaar_proof", sql.NVarChar(sql.MAX), JSON.stringify(profile.aadhaarProof))
      .input("pan_proof", sql.NVarChar(sql.MAX), JSON.stringify(profile.panProof))
      .input("self_image", sql.NVarChar(sql.MAX), JSON.stringify(profile.selfImage))
      .input("other_contacts", sql.NVarChar(sql.MAX), JSON.stringify(profile.otherContacts))
      .input("payer_location", sql.NVarChar(20), profile.payerLocation)
      .input("other_document", sql.NVarChar(sql.MAX), JSON.stringify(profile.otherDocument));
    if (columnMap.dateOfBirthColumn) {
      request.input("date_of_birth", sql.Date, profile.dateOfBirth ? new Date(`${profile.dateOfBirth}T00:00:00.000Z`) : null);
    }

    if (columnMap.nameColumn === "name") {
      request.input("name", sql.NVarChar(200), profile.name);
    } else {
      request.input("full_name", sql.NVarChar(200), profile.name);
    }

    if (columnMap.phoneColumn === "phone") {
      request.input("phone", sql.NVarChar(30), profile.phone);
    } else {
      request.input("phone_number", sql.NVarChar(30), profile.phone);
    }

    if (columnMap.emailColumn === "email") {
      request.input("email", sql.NVarChar(200), profile.email);
    } else {
      request.input("email_address", sql.NVarChar(200), profile.email);
    }

    if (columnMap.workColumn === "work") {
      request.input("work", sql.NVarChar(200), profile.work);
    } else {
      request.input("work_title", sql.NVarChar(200), profile.work);
    }

    request.input("work_place", sql.NVarChar(200), profile.workPlace)
      .input("office_phone", sql.NVarChar(30), profile.officePhone);

    if (columnMap.aadhaarColumn === "aadhaar") {
      request.input("aadhaar", sql.NVarChar(50), profile.aadhaar);
    } else {
      request.input("aadhaar_number", sql.NVarChar(50), profile.aadhaar);
    }

    if (columnMap.panColumn === "pan") {
      request.input("pan", sql.NVarChar(50), profile.pan);
    } else {
      request.input("pan_number", sql.NVarChar(50), profile.pan);
    }

    const setClauses = [
      `${columnMap.nameColumn} = @${columnMap.nameColumn === "name" ? "name" : "full_name"}`,
      `age = @age`,
      `${columnMap.phoneColumn} = @${columnMap.phoneColumn === "phone" ? "phone" : "phone_number"}`,
      `${columnMap.emailColumn} = @${columnMap.emailColumn === "email" ? "email" : "email_address"}`,
      `address = @address`,
      `route_name = @route_name`,
      `${columnMap.workColumn} = @${columnMap.workColumn === "work" ? "work" : "work_title"}`,
      `work_place = @work_place`,
      `office_phone = @office_phone`,
      `${columnMap.aadhaarColumn} = @${columnMap.aadhaarColumn === "aadhaar" ? "aadhaar" : "aadhaar_number"}`,
      `${columnMap.panColumn} = @${columnMap.panColumn === "pan" ? "pan" : "pan_number"}`,
      `aadhaar_proof = @aadhaar_proof`,
      `pan_proof = @pan_proof`,
      `self_image = @self_image`,
      `other_contacts = @other_contacts`,
      `payer_location = @payer_location`,
      `other_document = @other_document`,
      `updated_at = SYSDATETIME()`
    ];
    if (columnMap.dateOfBirthColumn) setClauses.push(`${columnMap.dateOfBirthColumn} = @date_of_birth`);

    request.input("profile_id", sql.Int, toDatabaseProfileId(profileId));

    await request.query(`
      UPDATE dbo.profiles
      SET ${setClauses.join(", ")}
      WHERE profile_id = @profile_id;
    `);

    res.json({ ok: true, profile });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.delete("/api/profiles/:id", async (req, res) => {
  try {
    const poolAuth = await getPool();
    const user = await requireUser(req, res, poolAuth);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can delete profiles."}); return; }
    await ensureDatabaseSchema();
    const pool = await getPool();
    const id = String(req.params.id || "").trim();
    const result = await pool.request()
      .input("profile_id", sql.Int, toDatabaseProfileId(id))
      .query(`DELETE FROM dbo.profiles WHERE profile_id = @profile_id;`);
    res.json({ ok: true, deleted: result.rowsAffected[0] > 0 });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/loans", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    const request = pool.request();
    let filter = "";
    if (!isAdmin(user)) {
      request.input("assigned_executive_id", sql.Int, Number(user.id));
      request.input("assigned_executive", sql.NVarChar(200), user.name);
      filter = "WHERE assigned_executive_id = @assigned_executive_id OR executive2_id = @assigned_executive_id OR executive3_id = @assigned_executive_id OR LOWER(LTRIM(RTRIM(executive))) = LOWER(LTRIM(RTRIM(@assigned_executive)))";
    }
    const result = await request.query(`
      SELECT loan_id, applicant, guarantor1, guarantor2, prefix_loan_id, loan_type, loan_amount, file_charge, disbursement_mode, disbursement_account_id, repay_amount, penalty_fee, tenure, emi, remarks,
             start_date, end_date, executive, assigned_executive_id, executive2_id, executive3_id, loan_status, saved_at
      FROM dbo.added_loans
      ${filter}
      ORDER BY loan_id;
    `);
    res.json({ ok: true, data: result.recordset.map(normalizeAddedLoanRow) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/loans", async (req, res) => {
  const payload = req.body || {};
  try {
    await ensureDatabaseSchema();
    const authPool = await getPool();
    const user = await requireUser(req, res, authPool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin or Super Admin can create new loans."}); return; }
    const pool = await getPool();

    const existingLoanIds = (await pool.request().query(`SELECT loan_id FROM dbo.added_loans;`)).recordset
      .map(row => row.loan_id)
      .filter(Boolean);

    let loanId = String(payload.id || "").trim();
    if (!loanId) {
      loanId = buildNextLoanId(existingLoanIds);
      let attempts = 0;
      while ((await pool.request().input("loan_id", sql.NVarChar(50), loanId).query(`SELECT TOP 1 loan_id FROM dbo.added_loans WHERE loan_id = @loan_id;`)).recordset.length) {
        loanId = buildNextLoanId([...existingLoanIds, loanId]);
        attempts += 1;
        if (attempts > 1000) throw new Error("Unable to generate a unique Loan ID.");
      }
    }

    const loan = {
      id: loanId,
      applicant: normalizeLoanReference(payload.applicant),
      guarantor1: normalizeLoanReference(payload.guarantor1),
      guarantor2: normalizeLoanReference(payload.guarantor2),
      prefixLoanId: payload.prefixLoanId || "",
      loanType: payload.loanType || "",
      remarks: String(payload.remarks || "").trim(),
      loanAmount: Number(payload.loanAmount || 0),
      disbursementMode: String(payload.disbursementMode || "").trim(),
      disbursementAccountId: Number(payload.disbursementAccountId || 0),
      fileCharge: Math.max(0, Number(payload.fileCharge ?? 0)),
      repayAmount: Number(payload.repayAmount || 0),
      penaltyFee: Math.max(0, Number(payload.penaltyFee ?? 0)),
      tenure: Math.max(0, Number(payload.tenure || 0)),
      emi: Number(payload.emi || 0),
      startDate: payload.startDate || "",
      endDate: payload.endDate || "",
      executive: payload.executive || "",
      status: "Pending",
      savedAt: payload.savedAt || new Date().toISOString()
    };

    if (!Number.isFinite(loan.fileCharge) || loan.fileCharge < 0 || loan.fileCharge > loan.loanAmount) {
      return res.status(400).json({ ok: false, error: "File Charge must be between 0 and Given Amount." });
    }

    if (loan.repayAmount < loan.loanAmount) {
      return res.status(400).json({ ok: false, error: "Repay Amount must be equal to or greater than Loan Amount." });
    }
    if (!loan.startDate || loan.tenure <= 0 || loan.emi <= 0) {
      return res.status(400).json({ ok: false, error: "Start date, tenure and EMI are required for the payment schedule." });
    }

    const referenceLoanId = String(payload.referenceLoanId || "").trim();
    const referenceRemark = String(payload.referenceRemark || "").trim();
    const forceNewLoan = payload.forceNewLoan === true;

    if (loan.applicant !== null && loan.applicant !== undefined) {
      const activeCheck = await pool.request()
        .input("applicant", sql.Int, Number(loan.applicant))
        .query(`SELECT TOP 1 loan_id, loan_status FROM dbo.added_loans WHERE applicant = @applicant AND loan_status IN (N'Active',N'Pending') ORDER BY loan_id DESC;`);
      if (activeCheck.recordset.length) {
        const pending = String(activeCheck.recordset[0].loan_status) === "Pending";
        return res.status(409).json({ ok: false, code: pending ? "PENDING_LOAN_EXISTS" : "ACTIVE_LOAN_EXISTS", error: pending ? "This customer already has a loan awaiting approval." : "This customer already has an active loan. Close or inactivate the existing loan before issuing another loan.", activeLoanId: activeCheck.recordset[0].loan_id });
      }
    }

    if (referenceLoanId) {
      const ref = await pool.request()
        .input("reference_loan_id", sql.NVarChar(50), referenceLoanId)
        .query(`SELECT TOP 1 loan_id, applicant, loan_status FROM dbo.added_loans WHERE loan_id = @reference_loan_id;`);
      const source = ref.recordset[0];
      if (!source) return res.status(400).json({ ok: false, error: "Reference loan was not found." });
      if (String(source.loan_status || "Active") === "Active") return res.status(400).json({ ok: false, error: "A new loan can use a reference only from Close & Inactive." });
      if (source.applicant !== null && loan.applicant !== null && Number(source.applicant) !== Number(loan.applicant)) {
        return res.status(400).json({ ok: false, error: "Reference loan customer does not match the new loan customer." });
      }
      if (!referenceRemark) return res.status(400).json({ ok: false, error: "Reference Remark is required for a new loan from Close & Inactive." });
    }

    // The loan transaction must point to the active account selected for the loan.
    // The frontend sends the exact executive_id; the name fallback keeps older clients compatible.
    let assignedExecutiveId = Number(payload.assignedExecutiveId);
    if (!Number.isInteger(assignedExecutiveId) || assignedExecutiveId <= 0) assignedExecutiveId = 0;
    if (!assignedExecutiveId) {
      const assigned = await pool.request()
        .input("executive_name", sql.NVarChar(150), loan.executive)
        .query(`SELECT TOP 1 executive_id FROM dbo.executives WHERE LOWER(LTRIM(RTRIM(full_name))) = LOWER(LTRIM(RTRIM(@executive_name))) AND LOWER(LTRIM(RTRIM(ISNULL(status,N'Active')))) = N'active' ORDER BY executive_id;`);
      assignedExecutiveId = Number(assigned.recordset[0]?.executive_id || 0);
    }
    if (!assignedExecutiveId) {
      return res.status(400).json({ ok: false, error: "A valid active account is required for the assigned executive." });
    }
    if (!["Cash", "Bank", "UPI"].includes(loan.disbursementMode)) {
      return res.status(400).json({ ok: false, error: "Select Cash, Bank or UPI as the disbursement mode." });
    }
    if (!Number.isInteger(loan.disbursementAccountId) || loan.disbursementAccountId <= 0) {
      return res.status(400).json({ ok: false, error: "Select the account from which the loan will be disbursed." });
    }
    const disbursementAccount = await pool.request()
      .input("account_id", sql.Int, loan.disbursementAccountId)
      .query(`SELECT TOP 1 executive_id FROM dbo.executives WHERE executive_id=@account_id AND LOWER(LTRIM(RTRIM(ISNULL(status,N'Active'))))=N'active';`);
    if (!disbursementAccount.recordset.length) {
      return res.status(400).json({ ok: false, error: "The selected disbursement account is not active." });
    }
    const optionalExecutiveIds = [payload.executive2Id, payload.executive3Id].map(v => v === null || v === undefined || v === "" ? null : Number(v));
    if (optionalExecutiveIds.some(v => v !== null && (!Number.isInteger(v) || v <= 0)) || optionalExecutiveIds.filter(v => v !== null).includes(assignedExecutiveId) || (optionalExecutiveIds[0] && optionalExecutiveIds[0] === optionalExecutiveIds[1])) {
      return res.status(400).json({ ok: false, error: "Select different executives for Executive 1, 2 and 3." });
    }
    const idsToValidate = [assignedExecutiveId, ...optionalExecutiveIds].filter(v => v !== null);
    const idParams = idsToValidate.map((_, i) => `@ex${i}`).join(",");
    const activeRequest = pool.request();
    idsToValidate.forEach((value, i) => activeRequest.input(`ex${i}`, sql.Int, value));
    const activeResult = await activeRequest.query(`SELECT executive_id FROM dbo.executives WHERE executive_id IN (${idParams}) AND LOWER(LTRIM(RTRIM(ISNULL(status,N'Active'))))=N'active' AND UPPER(LTRIM(RTRIM(ISNULL(role,N'Executive')))) = N'EXECUTIVE';`);
    if (activeResult.recordset.length !== idsToValidate.length) return res.status(400).json({ ok: false, error: "All selected executives must be active and eligible." });

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await new sql.Request(tx)
        .input("loan_id", sql.NVarChar(50), loanId)
        .input("applicant", sql.Int, loan.applicant ?? null)
        .input("guarantor1", sql.Int, loan.guarantor1 ?? null)
        .input("guarantor2", sql.Int, loan.guarantor2 ?? null)
        .input("prefix_loan_id", sql.NVarChar(50), loan.prefixLoanId)
        .input("loan_type", sql.NVarChar(200), loan.loanType)
        .input("remarks", sql.NVarChar(2000), loan.remarks)
        .input("loan_amount", sql.Decimal(18, 2), loan.loanAmount)
        .input("file_charge", sql.Decimal(18, 2), loan.fileCharge)
        .input("disbursement_mode", sql.NVarChar(10), loan.disbursementMode)
        .input("disbursement_account_id", sql.Int, loan.disbursementAccountId)
        .input("repay_amount", sql.Decimal(18, 2), loan.repayAmount)
        .input("penalty_fee", sql.Decimal(18, 2), loan.penaltyFee)
        .input("tenure", sql.Int, loan.tenure)
        .input("emi", sql.Decimal(18, 2), loan.emi)
        .input("start_date", sql.Date, loan.startDate)
        .input("end_date", sql.Date, loan.endDate || null)
        .input("executive", sql.NVarChar(200), loan.executive)
        .input("assigned_executive_id", sql.Int, assignedExecutiveId)
        .input("executive2_id", sql.Int, optionalExecutiveIds[0])
        .input("executive3_id", sql.Int, optionalExecutiveIds[1])
        .input("status", sql.NVarChar(20), "Pending")
        .input("saved_at", sql.DateTime2, loan.savedAt || new Date())
        .query(`
          INSERT INTO dbo.added_loans
            (loan_id, applicant, guarantor1, guarantor2, prefix_loan_id, loan_type, loan_amount, file_charge, disbursement_mode, disbursement_account_id, repay_amount, penalty_fee, tenure, emi, start_date, end_date, executive, assigned_executive_id, executive2_id, executive3_id, loan_status, saved_at, remarks, created_at, updated_at)
          VALUES
            (@loan_id, @applicant, @guarantor1, @guarantor2, @prefix_loan_id, @loan_type, @loan_amount, @file_charge, @disbursement_mode, @disbursement_account_id, @repay_amount, @penalty_fee, @tenure, @emi, @start_date, @end_date, @executive, @assigned_executive_id, @executive2_id, @executive3_id, @status, @saved_at, @remarks, SYSDATETIME(), SYSDATETIME());
        `);

      await tx.commit();
    } catch (err) {
      try { await tx.rollback(); } catch (_) {}
      throw err;
    }

    res.json({ ok: true, loan });
  } catch (e) {
    console.error("Create loan failed:", e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Loan creation only queues a request. Ledger disbursement and repayment schedule
// are created together after an authorized approval.
app.post("/api/loans/:id/approve", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ ok: false, error: "Only Admin or Super Admin can approve loans." }); return; }
    const loanId = String(req.params.id || "").trim();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const result = await new sql.Request(tx)
        .input("loan_id", sql.NVarChar(50), loanId)
        .query(`SELECT TOP 1 loan_id, loan_amount, file_charge, repay_amount, tenure, emi, start_date, disbursement_mode, disbursement_account_id, assigned_executive_id FROM dbo.added_loans WITH (UPDLOCK, HOLDLOCK) WHERE loan_id=@loan_id AND loan_status=N'Pending';`);
      const loan = result.recordset[0];
      if (!loan) { await tx.rollback(); return res.status(404).json({ ok: false, error: "Pending loan not found." }); }
      if (!isSuperAdmin(user) && Number(loan.loan_amount) > 30000) {
        await tx.rollback();
        return res.status(403).json({ ok: false, error: "Loans over ₹30,000 require Super Admin approval." });
      }
      const disbursementAccountId = Number(loan.disbursement_account_id || loan.assigned_executive_id || 0);
      if (!disbursementAccountId || !["Cash", "Bank", "UPI"].includes(String(loan.disbursement_mode || "Cash"))) {
        await tx.rollback();
        return res.status(400).json({ ok: false, error: "Loan disbursement mode or source account is missing. Edit the loan and select both before approval." });
      }
      const activeDisbursementAccount = await new sql.Request(tx)
        .input("account_id", sql.Int, disbursementAccountId)
        .query(`SELECT TOP 1 executive_id FROM dbo.executives WITH (UPDLOCK, HOLDLOCK) WHERE executive_id=@account_id AND LOWER(LTRIM(RTRIM(ISNULL(status,N'Active'))))=N'active';`);
      if (!activeDisbursementAccount.recordset.length) {
        await tx.rollback();
        return res.status(400).json({ ok: false, error: "Selected disbursement account is no longer active." });
      }
      const disbursedAmount = Math.max(0, Number(loan.loan_amount) - Number(loan.file_charge || 0));
      const availableBalance = await getWalletBalance(tx, disbursementAccountId);
      if (disbursedAmount > availableBalance) {
        await tx.rollback();
        return res.status(400).json({ ok: false, error: `Insufficient wallet balance. Available: ₹${availableBalance.toFixed(2)}.` });
      }
      const modeBalances = await getWalletModeBalances(tx, disbursementAccountId);
      const disbursementWalletMode = normalizeWalletMode(loan.disbursement_mode) || "Cash";
      const availableModeBalance = disbursementWalletMode === "Cash" ? modeBalances.cash : modeBalances.online;
      if (disbursedAmount > availableModeBalance) {
        await tx.rollback();
        return res.status(400).json({ ok:false, error:`Insufficient ${disbursementWalletMode} balance. Available: ₹${availableModeBalance.toFixed(2)}.` });
      }
      await new sql.Request(tx)
        .input("from_ac", sql.Int, disbursementAccountId)
        .input("to_loan", sql.NVarChar(50), loanId)
        .input("amount", sql.Decimal(18, 2), disbursedAmount)
        .input("loan_credit_amount", sql.Decimal(18, 2), Number(loan.loan_amount))
        .input("disbursement_mode", sql.NVarChar(10), String(loan.disbursement_mode || "Cash"))
        .query(`INSERT INTO dbo.transaction_tb ([date], from_ac, to_ac, from_loan, to_loan, amount, loan_credit_amount, remark) VALUES (CAST(SYSDATETIME() AS date), @from_ac, NULL, NULL, @to_loan, @amount, @loan_credit_amount, N'Loan disbursed via ' + @disbursement_mode);`);
      await recordWalletModeEntry(tx, {
        executiveId: disbursementAccountId,
        amount: disbursedAmount,
        mode: disbursementWalletMode,
        direction: "Debit",
        sourceType: "LoanDisbursement",
        referenceId: loanId,
        createdBy: Number(user.id)
      });
      await new sql.Request(tx)
        .input("loan_id", sql.NVarChar(50), loanId)
        .input("start_date", sql.Date, loan.start_date)
        .input("tenure", sql.Int, Number(loan.tenure))
        .input("emi", sql.Decimal(18, 2), Number(loan.emi))
        .input("created_by", sql.Int, Number(user.id))
        .query(`;WITH Days AS (SELECT 1 AS day_number UNION ALL SELECT day_number+1 FROM Days WHERE day_number < @tenure)
          INSERT INTO dbo.tb_loan_payment (loan_id,payment_date,day_number,emi_amount,paying_amount,receiving_amount,remaining_amount,penalty_amount,penalty_paid,discount_amount,remark,status,created_by,created_date)
          SELECT @loan_id, DATEADD(day,day_number-1,@start_date),day_number,@emi,@emi,0,0,0,0,0,NULL,N'Pending',@created_by,SYSDATETIME() FROM Days OPTION (MAXRECURSION 0);`);
      await new sql.Request(tx).input("loan_id", sql.NVarChar(50), loanId)
        .query(`UPDATE dbo.added_loans SET loan_status=N'Active', updated_at=SYSDATETIME() WHERE loan_id=@loan_id AND loan_status=N'Pending';`);
      await tx.commit();
      return res.json({ ok: true, status: "Active" });
    } catch (error) { try { await tx.rollback(); } catch (_) {} throw error; }
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.put("/api/loans/:id", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const authPool = await getPool();
    const user = await requireUser(req, res, authPool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can edit loans."}); return; }
    const payload = req.body || {};
    const loanId = String(req.params.id || payload.id || "").trim();
    if (!loanId) {
      return res.status(400).json({ ok: false, error: "Loan id is required." });
    }

    const loan = {
      id: loanId,
      applicant: normalizeLoanReference(payload.applicant),
      guarantor1: normalizeLoanReference(payload.guarantor1),
      guarantor2: normalizeLoanReference(payload.guarantor2),
      prefixLoanId: payload.prefixLoanId || "",
      loanType: payload.loanType || "",
      remarks: String(payload.remarks || "").trim(),
      loanAmount: Number(payload.loanAmount || 0),
      disbursementMode: String(payload.disbursementMode || "").trim(),
      disbursementAccountId: Number(payload.disbursementAccountId || 0),
      fileCharge: Math.max(0, Number(payload.fileCharge ?? 0)),
      repayAmount: Number(payload.repayAmount || 0),
      penaltyFee: Math.max(0, Number(payload.penaltyFee ?? 0)),
      tenure: Number(payload.tenure || 0),
      emi: Number(payload.emi || 0),
      startDate: payload.startDate || "",
      endDate: payload.endDate || "",
      executive: payload.executive || "",
      status: payload.status || "Active",
      savedAt: payload.savedAt || new Date().toISOString()
    };

    if (!["Cash", "Bank", "UPI"].includes(loan.disbursementMode)) {
      return res.status(400).json({ ok: false, error: "Select Cash, Bank or UPI as the disbursement mode." });
    }
    if (!Number.isInteger(loan.disbursementAccountId) || loan.disbursementAccountId <= 0) {
      return res.status(400).json({ ok: false, error: "Select the account from which the loan will be disbursed." });
    }

    const pool = await getPool();
    const disbursementAccount = await pool.request()
      .input("account_id", sql.Int, loan.disbursementAccountId)
      .query(`SELECT TOP 1 executive_id FROM dbo.executives WHERE executive_id=@account_id AND LOWER(LTRIM(RTRIM(ISNULL(status,N'Active'))))=N'active';`);
    if (!disbursementAccount.recordset.length) {
      return res.status(400).json({ ok: false, error: "The selected disbursement account is not active." });
    }
    await pool.request()
      .input("loan_id", sql.NVarChar(50), loanId)
      .input("applicant", sql.Int, loan.applicant ?? null)
      .input("guarantor1", sql.Int, loan.guarantor1 ?? null)
      .input("guarantor2", sql.Int, loan.guarantor2 ?? null)
      .input("prefix_loan_id", sql.NVarChar(50), loan.prefixLoanId)
      .input("loan_type", sql.NVarChar(200), loan.loanType)
      .input("remarks", sql.NVarChar(2000), loan.remarks)
      .input("loan_amount", sql.Decimal(18, 2), loan.loanAmount)
      .input("file_charge", sql.Decimal(18, 2), loan.fileCharge)
      .input("disbursement_mode", sql.NVarChar(10), loan.disbursementMode)
      .input("disbursement_account_id", sql.Int, loan.disbursementAccountId)
      .input("repay_amount", sql.Decimal(18, 2), loan.repayAmount)
      .input("penalty_fee", sql.Decimal(18, 2), loan.penaltyFee)
      .input("tenure", sql.Int, loan.tenure)
      .input("emi", sql.Decimal(18, 2), loan.emi)
      .input("start_date", sql.Date, loan.startDate || null)
      .input("end_date", sql.Date, loan.endDate || null)
      .input("executive", sql.NVarChar(200), loan.executive)
      .input("assigned_executive_id", sql.Int, Number(payload.assignedExecutiveId) || null)
      .input("executive2_id", sql.Int, payload.executive2Id ? Number(payload.executive2Id) : null)
      .input("executive3_id", sql.Int, payload.executive3Id ? Number(payload.executive3Id) : null)
      .input("saved_at", sql.DateTime2, loan.savedAt || new Date())
      .query(`
        UPDATE dbo.added_loans
        SET applicant = @applicant,
            guarantor1 = @guarantor1,
            guarantor2 = @guarantor2,
            prefix_loan_id = @prefix_loan_id,
            loan_type = @loan_type,
            remarks = @remarks,
            loan_amount = @loan_amount,
            file_charge = @file_charge,
            disbursement_mode = @disbursement_mode,
            disbursement_account_id = @disbursement_account_id,
            repay_amount = @repay_amount,
            penalty_fee = @penalty_fee,
            tenure = @tenure,
            emi = @emi,
            start_date = @start_date,
            end_date = @end_date,
            executive = @executive,
            assigned_executive_id = @assigned_executive_id,
            executive2_id = @executive2_id,
            executive3_id = @executive3_id,
            saved_at = @saved_at,
            updated_at = SYSDATETIME()
        WHERE loan_id = @loan_id;
      `);

    res.json({ ok: true, loan });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.delete("/api/loans/:id", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const authPool = await getPool();
    const user = await requireUser(req, res, authPool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can delete loans."}); return; }
    const pool = await getPool();
    const id = String(req.params.id || "").trim();
    if (!id) return res.status(400).json({ ok: false, error: "Loan id is required." });

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const result = await new sql.Request(tx)
        .input("loan_id", sql.NVarChar(50), id)
        .query(`
          UPDATE dbo.added_loans
          SET loan_status = N'Inactive', updated_at = SYSDATETIME()
          WHERE loan_id = @loan_id;
        `);

      await new sql.Request(tx)
        .input("loan_id", sql.NVarChar(50), id)
        .query(`
          UPDATE dbo.tb_loan_payment
          SET status = N'Inactive', modified_date = SYSDATETIME()
          WHERE loan_id = @loan_id AND status <> N'Inactive';
        `);

      await tx.commit();
      res.json({ ok: true, deleted: result.rowsAffected[0] > 0, status: "Inactive" });
    } catch (e) {
      try { await tx.rollback(); } catch (_) {}
      throw e;
    }
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});


async function validateExecutiveId(pool, value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) return null;
  const result = await pool.request()
    .input("executive_id", sql.Int, id)
    .query(`SELECT TOP 1 executive_id FROM dbo.executives WHERE executive_id = @executive_id;`);
  return result.recordset.length ? id : null;
}

async function ensurePaymentScheduleForLoan(pool, loanId, createdBy) {
  const loanResult = await pool.request()
    .input("loan_id", sql.NVarChar(50), loanId)
    .query(`
      SELECT TOP 1 loan_id, applicant, repay_amount, start_date, end_date, tenure, emi, loan_status
      FROM dbo.added_loans
      WHERE loan_id = @loan_id;
    `);
  const loan = loanResult.recordset[0];
  if (!loan) throw new Error("Loan not found.");
  if (String(loan.loan_status || "Active") !== "Active") return loan;

  const existing = await pool.request()
    .input("loan_id", sql.NVarChar(50), loanId)
    .query(`
      SELECT MAX(day_number) AS max_day, COUNT(*) AS total
      FROM dbo.tb_loan_payment
      WHERE loan_id = @loan_id;
    `);
  const maxDay = Number(existing.recordset[0]?.max_day || 0);
  const tenure = Math.max(0, Number(loan.tenure || 0));
  if (tenure <= 0 || !loan.start_date) return loan;

  if (maxDay === 0) {
    await pool.request()
      .input("loan_id", sql.NVarChar(50), loanId)
      .input("start_date", sql.Date, loan.start_date)
      .input("tenure", sql.Int, tenure)
      .input("emi", sql.Decimal(18, 2), Number(loan.emi || 0))
      .input("created_by", sql.Int, createdBy)
      .query(`
        ;WITH Days AS (
          SELECT 1 AS day_number
          UNION ALL
          SELECT day_number + 1 FROM Days WHERE day_number < @tenure
        )
        INSERT INTO dbo.tb_loan_payment
          (loan_id, payment_date, day_number, emi_amount, paying_amount, receiving_amount,
           remaining_amount, penalty_amount, penalty_paid, discount_amount, status,
           created_by, created_date)
        SELECT @loan_id, DATEADD(day, day_number - 1, @start_date), day_number,
               @emi, @emi, 0, 0, 0, 0, 0, N'Pending', @created_by, SYSDATETIME()
        FROM Days
        OPTION (MAXRECURSION 0);
      `);
  } else if (maxDay < tenure) {
    await pool.request()
      .input("loan_id", sql.NVarChar(50), loanId)
      .input("start_date", sql.Date, loan.start_date)
      .input("from_day", sql.Int, maxDay + 1)
      .input("to_day", sql.Int, tenure)
      .input("emi", sql.Decimal(18, 2), Number(loan.emi || 0))
      .input("created_by", sql.Int, createdBy)
      .query(`
        ;WITH Days AS (
          SELECT @from_day AS day_number
          UNION ALL
          SELECT day_number + 1 FROM Days WHERE day_number < @to_day
        )
        INSERT INTO dbo.tb_loan_payment
          (loan_id, payment_date, day_number, emi_amount, paying_amount, receiving_amount,
           remaining_amount, penalty_amount, penalty_paid, discount_amount, status,
           created_by, created_date)
        SELECT @loan_id, DATEADD(day, day_number - 1, @start_date), day_number,
               @emi, @emi, 0, 0, 0, 0, 0, N'Pending', @created_by, SYSDATETIME()
        FROM Days
        OPTION (MAXRECURSION 0);
      `);
  }
  return loan;
}

async function normalizePendingPaymentAmounts(poolOrTransaction, loanId, loan, afterDay = 0) {
  await new sql.Request(poolOrTransaction)
    .input("loan_id", sql.NVarChar(50), loanId)
    .input("total_repay", sql.Decimal(18, 2), Math.max(0, Number(loan.repay_amount || 0)))
    .input("emi", sql.Decimal(18, 2), Math.max(0, Number(loan.emi || 0)))
    .input("tenure", sql.Int, Math.max(0, Number(loan.tenure || 0)))
    .input("after_day", sql.Int, afterDay)
    .query(`
      ;WITH PriorPaid AS (
        SELECT payment_id,
               SUM(CASE WHEN receiving_amount > 0 THEN receiving_amount ELSE 0 END)
                 OVER (PARTITION BY loan_id ORDER BY day_number ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS total_paid_before
        FROM dbo.tb_loan_payment
        WHERE loan_id = @loan_id
      ),
      ScheduledDue AS (
        SELECT p.payment_id,
               CASE
                 WHEN p.day_number <= @tenure THEN
                   CASE WHEN targets.current_target > ISNULL(paid.total_paid_before, 0)
                        THEN targets.current_target - ISNULL(paid.total_paid_before, 0) ELSE 0 END
                 WHEN p.day_number = @tenure + 1 THEN
                   CASE WHEN @total_repay - ISNULL(paid.total_paid_before, 0) > 0
                           THEN @total_repay - ISNULL(paid.total_paid_before, 0) ELSE 0 END
                 ELSE 0
               END AS paying_amount
        FROM dbo.tb_loan_payment AS p
        LEFT JOIN PriorPaid AS paid ON paid.payment_id = p.payment_id
        CROSS APPLY (VALUES (
          CASE WHEN @emi * p.day_number < @total_repay THEN @emi * p.day_number ELSE @total_repay END
        )) AS targets(current_target)
        WHERE p.loan_id = @loan_id
          AND p.day_number > @after_day
          AND p.status = N'Pending'
          AND p.receiving_amount = 0
      )
      UPDATE p
      SET paying_amount = due.paying_amount,
          remaining_amount = 0
      FROM dbo.tb_loan_payment AS p
      INNER JOIN ScheduledDue AS due ON due.payment_id = p.payment_id;
    `);
}

async function getLoanPaymentContext(pool, loanId, createdBy) {
  const loan = await ensurePaymentScheduleForLoan(pool, loanId, createdBy);
  await normalizePendingPaymentAmounts(pool, loanId, loan);
  const serverNowResult = await pool.request().query(`
    SELECT SYSDATETIME() AS server_now,
           CONVERT(char(10), CAST(SYSDATETIME() AS date), 23) AS server_date;
  `);
  const serverNow = serverNowResult.recordset[0].server_now;
  const serverDate = serverNowResult.recordset[0].server_date;

  const rows = await pool.request()
    .input("loan_id", sql.NVarChar(50), loanId)
    .query(`
      SELECT payment_id, loan_id, CONVERT(char(10), payment_date, 23) AS payment_date, day_number, emi_amount, paying_amount,
             receiving_amount, remaining_amount, penalty_amount, penalty_paid,
             discount_amount, reference_id, reference_remark, remark, status, created_by, created_date,
             modified_by, modified_date
      FROM dbo.tb_loan_payment
      WHERE loan_id = @loan_id
      ORDER BY day_number;
    `);

  let current = null;
  if (String(loan.loan_status || "Active") === "Active") {
    const isOutstanding = r =>
      ["Pending", "Partial"].includes(String(r.status || "")) &&
      (Number(r.paying_amount || 0) > Number(r.receiving_amount || 0) || Number(r.penalty_amount || 0) > 0);
    current = rows.recordset.find(r => r.payment_date === serverDate && isOutstanding(r))
      || rows.recordset.find(r => r.payment_date < serverDate && isOutstanding(r))
      || null;
  }

  return { loan, serverNow, serverDate, rows: rows.recordset, current };
}

app.get("/api/reports/accounts", async (req, res) => {
  try {
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ ok: false, error: "Only Admin can access reports." }); return; }
    const result = await pool.request().query(`
      SELECT executive_id AS id, full_name AS name, role, status
      FROM dbo.executives
      ORDER BY full_name, executive_id;
    `);
    res.json({ ok: true, data: result.recordset });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/reports/accounts/:id/statement", async (req, res) => {
  try {
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ ok: false, error: "Only Admin can access reports." }); return; }
    const accountId = Number(req.params.id);
    if (!Number.isInteger(accountId) || accountId <= 0) return res.status(400).json({ ok: false, error: "Invalid account ID." });

    const accountResult = await pool.request().input("account_id", sql.Int, accountId).query(`
      SELECT executive_id AS id, full_name AS name, role, status
      FROM dbo.executives WHERE executive_id = @account_id;
    `);
    const account = accountResult.recordset[0];
    if (!account) return res.status(404).json({ ok: false, error: "Account not found." });

    // The opening-balance table is existing user data; this endpoint only reads it.
    const openingResult = await pool.request().input("account_id", sql.Int, accountId).query(`
      IF OBJECT_ID(N'dbo.account_opening_balance_tb', N'U') IS NULL
        THROW 51001, 'dbo.account_opening_balance_tb was not found. Report requires the existing opening balance table.', 1;
      SELECT TOP 1 account_id, opening_date, opening_amount
      FROM dbo.account_opening_balance_tb
      WHERE account_id = @account_id
      ORDER BY opening_date, created_at;
    `);
    const opening = openingResult.recordset[0] || null;

    const profileColumns = await getProfileColumnMap();
    const txResult = await pool.request().input("account_id", sql.Int, accountId).query(`
      SELECT t.id AS transaction_id, t.[date] AS [date], CAST(N'DR' AS NVARCHAR(2)) AS entry_type,
             CAST(t.amount AS DECIMAL(18,2)) AS amount,
             CASE WHEN t.to_loan IS NOT NULL THEN N'Loan Disbursement' ELSE N'Payment' END AS entry,
             COALESCE(t.to_loan, t.from_loan) AS loan_id,
             p.${profileColumns.nameColumn} AS applicant_name,
             fa.full_name AS from_name, ta.full_name AS to_name
      FROM dbo.transaction_tb t
      LEFT JOIN dbo.executives fa ON fa.executive_id = t.from_ac
      LEFT JOIN dbo.executives ta ON ta.executive_id = t.to_ac
      LEFT JOIN dbo.added_loans l ON l.loan_id = COALESCE(t.to_loan, t.from_loan)
      LEFT JOIN dbo.profiles p ON p.profile_id = l.applicant
      WHERE t.from_ac = @account_id
      UNION ALL
      SELECT t.id AS transaction_id, t.[date] AS [date], CAST(N'CR' AS NVARCHAR(2)) AS entry_type,
             CAST(t.amount AS DECIMAL(18,2)) AS amount,
             CASE WHEN t.from_loan IS NOT NULL THEN N'Loan Payment' ELSE N'Payment' END AS entry,
             COALESCE(t.from_loan, t.to_loan) AS loan_id,
             p.${profileColumns.nameColumn} AS applicant_name,
             fa.full_name AS from_name, ta.full_name AS to_name
      FROM dbo.transaction_tb t
      LEFT JOIN dbo.executives fa ON fa.executive_id = t.from_ac
      LEFT JOIN dbo.executives ta ON ta.executive_id = t.to_ac
      LEFT JOIN dbo.added_loans l ON l.loan_id = COALESCE(t.to_loan, t.from_loan)
      LEFT JOIN dbo.profiles p ON p.profile_id = l.applicant
      WHERE t.to_ac = @account_id
      ORDER BY [date], transaction_id, entry_type;
    `);

    let balance = Number(opening?.opening_amount || 0);
    const entries = txResult.recordset.map(row => {
      const amount = Number(row.amount || 0);
      const dr = row.entry_type === "DR" ? amount : 0;
      const cr = row.entry_type === "CR" ? amount : 0;
      balance += cr - dr;
      const name = row.applicant_name || (row.entry_type === "DR" ? row.to_name : row.from_name);
      return { date: row.date, transactionId: row.transaction_id, name: name || (row.loan_id ? "Loan" : ""),
        entry: row.entry, dr, cr, balance, loanId: row.loan_id || "" };
    });
    res.json({ ok: true, account, openingBalance: Number(opening?.opening_amount || 0), openingDate: opening?.opening_date || null, entries, closingBalance: balance });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});


app.get("/api/transaction-accounts", async (req, res) => {
  try {
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;

    // Fetch the rows first and normalize/filter in JavaScript. This avoids
    // empty dropdowns caused by SQL collation, whitespace, or NULL variations.
    const result = await pool.request().query(`
      SELECT executive_id AS id, full_name AS name, role, status
      FROM dbo.executives
      ORDER BY full_name, executive_id;
    `);
    const data = result.recordset.filter(account => {
      const status = String(account.status ?? "Active").trim().toLowerCase();
      const role = String(account.role ?? "Executive").trim().toUpperCase();
      return status === "active";
    });
    const dbResult = await pool.request().query("SELECT DB_NAME() AS databaseName;");
    res.json({ ok: true, data, databaseName: dbResult.recordset[0]?.databaseName || null });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/transactions", async (req, res) => {
  try {
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    const request = pool.request().input("user_id", sql.Int, Number(user.id));
    const filter = isAdmin(user) ? "" : "WHERE t.from_ac = @user_id OR t.to_ac = @user_id";
    const result = await request.query(`
      SELECT
        t.id,
        t.[date],
        t.from_ac AS fromAc,
        t.to_ac AS toAc,
        t.from_loan AS fromLoan,
        t.to_loan AS toLoan,
        t.amount,
        t.loan_credit_amount AS loanCreditAmount,
        t.remark,
        fa.full_name AS fromName,
        ta.full_name AS toName
      FROM dbo.transaction_tb t
      LEFT JOIN dbo.executives fa ON fa.executive_id = t.from_ac
      LEFT JOIN dbo.executives ta ON ta.executive_id = t.to_ac
      LEFT JOIN dbo.added_loans l ON l.loan_id = COALESCE(t.to_loan, t.from_loan)
      LEFT JOIN dbo.profiles p ON p.profile_id = l.applicant
      ${filter}
      ORDER BY t.id DESC;
    `);
    res.json({ ok: true, data: result.recordset });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/transactions", async (req, res) => {
  const payload = req.body || {};
  try {
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;

    const toAc = Number(payload.toAc);
    const requestedFromAc = Number(payload.fromAc);
    const fromAc = isAdmin(user) ? requestedFromAc : Number(user.id);
    const amount = Number(payload.amount);
    const paymentMode = normalizeWalletMode(payload.mode) || "Cash";
    const date = String(payload.date || "").trim();
    const remark = String(payload.remark || "").trim();

    if (!Number.isInteger(fromAc) || fromAc <= 0) return res.status(400).json({ ok:false, error:"Valid From A/C is required." });
    if (!Number.isInteger(toAc) || toAc <= 0) return res.status(400).json({ ok:false, error:"Valid To A/C is required." });
    if (!(amount > 0)) return res.status(400).json({ ok:false, error:"Amount must be greater than zero." });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ ok:false, error:"Valid transaction date is required." });

    const accounts = await pool.request()
      .input("from_ac", sql.Int, fromAc)
      .input("to_ac", sql.Int, toAc)
      .query(`
        SELECT executive_id, full_name, status, role
        FROM dbo.executives
        WHERE executive_id IN (@from_ac, @to_ac)
          AND LOWER(LTRIM(RTRIM(ISNULL(status, N'Active')))) = N'active';
      `);
    const activeIds = new Set(accounts.recordset.map(row => Number(row.executive_id)));
    if (!activeIds.has(fromAc)) return res.status(400).json({ ok:false, error:"From A/C is not an active account." });
    if (!activeIds.has(toAc)) return res.status(400).json({ ok:false, error:"To A/C is not an active account." });
    const targetAccount = accounts.recordset.find(row => Number(row.executive_id) === toAc);
    if (!isAdmin(user) && ["admin", "superadmin"].includes(String(targetAccount?.role || "").trim().toLowerCase())) {
      return res.status(409).json({ ok:false, error:"Transfers to Admin or Super Admin require receiver approval. Send a wallet transfer request instead." });
    }

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await new sql.Request(tx)
        .input("from_ac", sql.Int, fromAc)
        .query(`SELECT executive_id FROM dbo.executives WITH (UPDLOCK, HOLDLOCK) WHERE executive_id=@from_ac;`);
      const availableBalance = await getWalletBalance(tx, fromAc);
      if (amount > availableBalance) {
        await tx.rollback();
        return res.status(400).json({ ok:false, error:`Insufficient wallet balance. Available: ₹${availableBalance.toFixed(2)}.` });
      }
      const modeBalances = await getWalletModeBalances(tx, fromAc);
      const availableModeBalance = paymentMode === "Cash" ? modeBalances.cash : modeBalances.online;
      if (amount > availableModeBalance) {
        await tx.rollback();
        return res.status(400).json({ ok:false, error:`Insufficient ${paymentMode} balance. Available: ₹${availableModeBalance.toFixed(2)}.` });
      }
      const result = await new sql.Request(tx)
        .input("date", sql.Date, date)
        .input("from_ac", sql.Int, fromAc)
        .input("to_ac", sql.Int, toAc)
        .input("amount", sql.Decimal(18,2), amount)
        .input("remark", sql.NVarChar(1000), remark || null)
        .query(`
          DECLARE @inserted TABLE (
            id BIGINT, [date] DATE, fromAc INT, toAc INT,
            fromLoan NVARCHAR(50), toLoan NVARCHAR(50), amount DECIMAL(18,2), remark NVARCHAR(1000)
          );
          INSERT INTO dbo.transaction_tb ([date], from_ac, to_ac, from_loan, to_loan, amount, remark)
          OUTPUT INSERTED.id, INSERTED.[date], INSERTED.from_ac, INSERTED.to_ac,
                 INSERTED.from_loan, INSERTED.to_loan, INSERTED.amount, INSERTED.remark
          INTO @inserted (id, [date], fromAc, toAc, fromLoan, toLoan, amount, remark)
          VALUES (@date, @from_ac, @to_ac, NULL, NULL, @amount, @remark);
          SELECT id, [date], fromAc, toAc, amount, remark FROM @inserted;
        `);
      const transactionId = result.recordset[0]?.id;
      await recordWalletModeEntry(tx, {
        executiveId: fromAc, amount, mode: paymentMode, direction: "Debit",
        sourceType: "Transfer", referenceId: transactionId, createdBy: Number(user.id)
      });
      await recordWalletModeEntry(tx, {
        executiveId: toAc, amount, mode: paymentMode, direction: "Credit",
        sourceType: "Transfer", referenceId: transactionId, createdBy: Number(user.id)
      });
      await tx.commit();
      res.json({ ok:true, transaction: result.recordset[0] });
    } catch (error) {
      try { await tx.rollback(); } catch (_) {}
      throw error;
    }
  } catch (e) {
    res.status(500).json({ ok:false, error:e.message });
  }
});

app.post("/api/wallet-transfers", async (req, res) => {
  const payload = req.body || {};
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    if (isAdmin(user)) return res.status(403).json({ ok:false, error:"Only an Executive can request a wallet transfer to Admin." });

    const toAc = Number(payload.toAc);
    const amount = Number(payload.amount);
    const paymentMode = normalizeWalletMode(payload.mode);
    const remark = String(payload.remark || "").trim().slice(0, 1000);
    if (!Number.isInteger(toAc) || toAc <= 0 || toAc === Number(user.id)) {
      return res.status(400).json({ ok:false, error:"Select a valid Admin or Super Admin receiver." });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ ok:false, error:"Amount must be greater than zero." });
    }
    if (!paymentMode) return res.status(400).json({ ok:false, error:"Select Cash or Online mode for the transfer." });

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const accounts = await new sql.Request(tx)
        .input("from_ac", sql.Int, Number(user.id))
        .input("to_ac", sql.Int, toAc)
        .query(`
          SELECT executive_id, full_name, role, status
          FROM dbo.executives WITH (UPDLOCK, HOLDLOCK)
          WHERE executive_id IN (@from_ac, @to_ac)
          ORDER BY executive_id;
        `);
      const sender = accounts.recordset.find(row => Number(row.executive_id) === Number(user.id));
      const receiver = accounts.recordset.find(row => Number(row.executive_id) === toAc);
      if (!sender || String(sender.status || "Active").trim().toLowerCase() !== "active") {
        await tx.rollback();
        return res.status(400).json({ ok:false, error:"Sender account is not active." });
      }
      if (!receiver || String(receiver.status || "Active").trim().toLowerCase() !== "active" ||
          !["admin", "superadmin"].includes(String(receiver.role || "").trim().toLowerCase())) {
        await tx.rollback();
        return res.status(400).json({ ok:false, error:"Receiver must be an active Admin or Super Admin." });
      }
      const availableBalance = await getWalletBalance(tx, Number(user.id));
      if (amount > availableBalance) {
        await tx.rollback();
        return res.status(400).json({ ok:false, error:`Insufficient wallet balance. Available: ₹${availableBalance.toFixed(2)}.` });
      }
      const modeBalances = await getWalletModeBalances(tx, Number(user.id));
      const availableModeBalance = paymentMode === "Cash" ? modeBalances.cash : modeBalances.online;
      if (amount > availableModeBalance) {
        await tx.rollback();
        return res.status(400).json({ ok:false, error:`Insufficient ${paymentMode} balance. Available: ₹${availableModeBalance.toFixed(2)}.` });
      }

      const result = await new sql.Request(tx)
        .input("from_ac", sql.Int, Number(user.id))
        .input("to_ac", sql.Int, toAc)
        .input("amount", sql.Decimal(18, 2), amount)
        .input("payment_mode", sql.NVarChar(10), paymentMode)
        .input("remark", sql.NVarChar(1000), remark || null)
        .query(`
          INSERT INTO dbo.wallet_transfer_request (from_executive_id, to_executive_id, amount, payment_mode, remark)
          OUTPUT INSERTED.transfer_id AS transferId, INSERTED.status, INSERTED.amount, INSERTED.payment_mode AS mode
          VALUES (@from_ac, @to_ac, @amount, @payment_mode, @remark);
        `);
      await tx.commit();
      return res.status(201).json({ ok:true, transfer: result.recordset[0] });
    } catch (error) {
      try { await tx.rollback(); } catch (_) {}
      throw error;
    }
  } catch (error) {
    res.status(500).json({ ok:false, error:error.message });
  }
});

app.get("/api/wallet-transfers/pending", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    if (!isAdmin(user)) return res.status(403).json({ ok:false, error:"Only the receiving Admin or Super Admin can review wallet transfers." });
    const result = await pool.request()
      .input("to_ac", sql.Int, Number(user.id))
      .query(`
        SELECT t.transfer_id AS transferId, t.amount, t.payment_mode AS mode, t.remark,
               CONVERT(char(19), t.requested_at, 120) AS requestedAt,
               t.from_executive_id AS fromExecutiveId, sender.full_name AS fromName,
               t.to_executive_id AS toExecutiveId, receiver.full_name AS toName
        FROM dbo.wallet_transfer_request t
        INNER JOIN dbo.executives sender ON sender.executive_id=t.from_executive_id
        INNER JOIN dbo.executives receiver ON receiver.executive_id=t.to_executive_id
        WHERE t.to_executive_id=@to_ac AND t.status=N'Pending'
        ORDER BY t.requested_at, t.transfer_id;
      `);
    res.json({ ok:true, data:result.recordset });
  } catch (error) {
    res.status(500).json({ ok:false, error:error.message });
  }
});

app.post("/api/wallet-transfers/:id/decision", async (req, res) => {
  const transferId = Number(req.params.id);
  const action = String(req.body?.action || "").trim().toLowerCase();
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    if (!isAdmin(user)) return res.status(403).json({ ok:false, error:"Only the receiving Admin or Super Admin can approve this transfer." });
    if (!Number.isSafeInteger(transferId) || transferId <= 0 || !["approve", "reject"].includes(action)) {
      return res.status(400).json({ ok:false, error:"A valid transfer and decision are required." });
    }

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const result = await new sql.Request(tx)
        .input("transfer_id", sql.BigInt, transferId)
        .query(`SELECT TOP 1 * FROM dbo.wallet_transfer_request WITH (UPDLOCK, HOLDLOCK) WHERE transfer_id=@transfer_id;`);
      const transfer = result.recordset[0];
      if (!transfer) {
        await tx.rollback();
        return res.status(404).json({ ok:false, error:"Wallet transfer request was not found." });
      }
      if (Number(transfer.to_executive_id) !== Number(user.id)) {
        await tx.rollback();
        return res.status(403).json({ ok:false, error:"Only the selected receiver can decide this transfer." });
      }
      if (String(transfer.status || "") !== "Pending") {
        await tx.rollback();
        return res.status(409).json({ ok:false, error:"This transfer request has already been decided." });
      }

      if (action === "approve") {
        await new sql.Request(tx)
          .input("from_ac", sql.Int, Number(transfer.from_executive_id))
          .input("to_ac", sql.Int, Number(transfer.to_executive_id))
          .query(`
            SELECT executive_id FROM dbo.executives WITH (UPDLOCK, HOLDLOCK)
            WHERE executive_id IN (@from_ac, @to_ac)
            ORDER BY executive_id;
          `);
        const availableBalance = await getWalletBalance(tx, Number(transfer.from_executive_id));
        if (Number(transfer.amount) > availableBalance) {
          await tx.rollback();
          return res.status(409).json({ ok:false, error:`Sender wallet now has only ₹${availableBalance.toFixed(2)}. This request remains pending.` });
        }
        const senderModeBalances = await getWalletModeBalances(tx, Number(transfer.from_executive_id));
        const transferMode = normalizeWalletMode(transfer.payment_mode) || "Cash";
        const availableTransferMode = transferMode === "Cash" ? senderModeBalances.cash : senderModeBalances.online;
        if (Number(transfer.amount) > availableTransferMode) {
          await tx.rollback();
          return res.status(409).json({ ok:false, error:`Sender wallet now has only ₹${availableTransferMode.toFixed(2)} in ${transferMode}. This request remains pending.` });
        }
        const ledgerRemark = [`Wallet transfer #${transferId}`, String(transfer.remark || "").trim()].filter(Boolean).join(" — ").slice(0, 1000);
        await new sql.Request(tx)
          .input("from_ac", sql.Int, Number(transfer.from_executive_id))
          .input("to_ac", sql.Int, Number(transfer.to_executive_id))
          .input("amount", sql.Decimal(18, 2), Number(transfer.amount))
          .input("remark", sql.NVarChar(1000), ledgerRemark)
          .query(`
            INSERT INTO dbo.transaction_tb ([date], from_ac, to_ac, from_loan, to_loan, amount, remark)
            VALUES (CAST(SYSDATETIME() AS date), @from_ac, @to_ac, NULL, NULL, @amount, @remark);
          `);
        await recordWalletModeEntry(tx, {
          executiveId: Number(transfer.from_executive_id), amount: Number(transfer.amount),
          mode: transferMode, direction: "Debit",
          sourceType: "ApprovedTransfer", referenceId: transferId, createdBy: Number(user.id)
        });
        await recordWalletModeEntry(tx, {
          executiveId: Number(transfer.to_executive_id), amount: Number(transfer.amount),
          mode: transferMode, direction: "Credit",
          sourceType: "ApprovedTransfer", referenceId: transferId, createdBy: Number(user.id)
        });
      }

      const status = action === "approve" ? "Approved" : "Rejected";
      await new sql.Request(tx)
        .input("transfer_id", sql.BigInt, transferId)
        .input("status", sql.NVarChar(20), status)
        .input("decided_by", sql.Int, Number(user.id))
        .query(`
          UPDATE dbo.wallet_transfer_request
          SET status=@status, decided_by=@decided_by, decided_at=SYSDATETIME()
          WHERE transfer_id=@transfer_id AND status=N'Pending';
        `);
      await tx.commit();
      res.json({ ok:true, transferId, status, amount:Number(transfer.amount), mode:normalizeWalletMode(transfer.payment_mode) || "Cash" });
    } catch (error) {
      try { await tx.rollback(); } catch (_) {}
      throw error;
    }
  } catch (error) {
    res.status(500).json({ ok:false, error:error.message });
  }
});

app.post("/api/wallet-conversions", async (req, res) => {
  const payload = req.body || {};
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    const fromMode = normalizeWalletMode(payload.fromMode);
    const toMode = normalizeWalletMode(payload.toMode);
    const amount = Number(payload.amount);
    if (!fromMode || !toMode || fromMode === toMode) {
      return res.status(400).json({ ok:false, error:"Choose Cash and Online as different conversion modes." });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ ok:false, error:"Amount must be greater than zero." });
    }

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await new sql.Request(tx)
        .input("executive_id", sql.Int, Number(user.id))
        .query(`SELECT executive_id FROM dbo.executives WITH (UPDLOCK, HOLDLOCK) WHERE executive_id=@executive_id;`);
      const balances = await getWalletModeBalances(tx, Number(user.id));
      const available = fromMode === "Cash" ? balances.cash : balances.online;
      if (amount > available) {
        await tx.rollback();
        return res.status(400).json({ ok:false, error:`Insufficient ${fromMode} balance. Available: ₹${available.toFixed(2)}.` });
      }
      await recordWalletModeEntry(tx, {
        executiveId: Number(user.id), amount, mode: fromMode, direction: "Debit",
        sourceType: "Conversion", createdBy: Number(user.id)
      });
      await recordWalletModeEntry(tx, {
        executiveId: Number(user.id), amount, mode: toMode, direction: "Credit",
        sourceType: "Conversion", createdBy: Number(user.id)
      });
      const updatedBalances = await getWalletModeBalances(tx, Number(user.id));
      await tx.commit();
      return res.json({ ok:true, cashBalance: updatedBalances.cash, onlineBalance: updatedBalances.online });
    } catch (error) {
      try { await tx.rollback(); } catch (_) {}
      throw error;
    }
  } catch (error) {
    res.status(500).json({ ok:false, error:error.message });
  }
});

app.get("/api/payments/today", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const result = await pool.request().query(`SELECT SYSDATETIME() AS server_now;`);
    res.json({ ok: true, serverNow: result.recordset[0].server_now });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/payments/due-today", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    const loansResult = await pool.request()
      .input("is_admin", sql.Bit, isAdmin(user) ? 1 : 0)
      .input("executive_id", sql.Int, Number(user.id))
      .input("executive_name", sql.NVarChar(200), user.name || "")
      .query(`
        SELECT l.loan_id, l.applicant, l.assigned_executive_id
        FROM dbo.added_loans l
        WHERE l.loan_status = N'Active'
          AND (@is_admin = 1 OR l.assigned_executive_id = @executive_id OR l.executive2_id = @executive_id
               OR l.executive3_id = @executive_id OR LOWER(LTRIM(RTRIM(l.executive))) = LOWER(LTRIM(RTRIM(@executive_name))))
        ORDER BY l.loan_id;
      `);
    const due = [];
    let todayDue = 0;
    let todayDueCount = 0;
    let serverDate = null;
    const profileColumns = await getProfileColumnMap();
    for (const item of loansResult.recordset) {
      const executiveId = Number(item.assigned_executive_id || user.id);
      const context = await getLoanPaymentContext(pool, item.loan_id, executiveId);
      serverDate = serverDate || context.serverDate;
      const scheduledToday = context.rows.find(row => row.payment_date === context.serverDate);
      if (scheduledToday && !["Cancelled", "Closed"].includes(String(scheduledToday.status || ""))) {
        const scheduledUnpaid = Math.max(0,
          Number(scheduledToday.paying_amount || 0) - Number(scheduledToday.receiving_amount || 0)
        );
        const scheduledPenalty = Math.max(0, Number(scheduledToday.penalty_amount || 0));
        const scheduledOutstanding = scheduledUnpaid + scheduledPenalty;
        todayDue += scheduledOutstanding;
        if (scheduledOutstanding > 0) todayDueCount += 1;
      }
      const payment = context.current;
      if (!payment) continue;
      const unpaid = Math.max(0, Number(payment.paying_amount || 0) - Number(payment.receiving_amount || 0));
      const penalty = Math.max(0, Number(payment.penalty_amount || 0));
      const amountDue = unpaid + penalty;
      if (amountDue <= 0) continue;
      const profile = await pool.request().input("profile_id", sql.Int, Number(item.applicant)).query(`
        SELECT TOP 1 ${profileColumns.nameColumn} AS customer_name FROM dbo.profiles WHERE profile_id = @profile_id;
      `);
      due.push({
        loanId: item.loan_id,
        customerName: profile.recordset[0]?.customer_name || "Customer",
        dueDate: payment.payment_date,
        amountDue,
        installmentDue: unpaid,
        penaltyDue: penalty,
        paymentId: Number(payment.payment_id)
      });
    }
    const today = await pool.request().query(`SELECT CONVERT(char(10), CAST(SYSDATETIME() AS date), 23) AS server_date;`);
    serverDate = today.recordset[0].server_date;
    const collectedResult = await pool.request()
      .input("is_admin", sql.Bit, isAdmin(user) ? 1 : 0)
      .input("executive_id", sql.Int, Number(user.id))
      .query(`
        SELECT COUNT_BIG(*) AS collection_count,
               ISNULL(SUM(t.amount), 0) AS amount_collected
        FROM dbo.transaction_tb t
        LEFT JOIN dbo.added_loans l ON l.loan_id = t.from_loan
        WHERE t.[date] = CAST(SYSDATETIME() AS date)
          AND t.from_loan IS NOT NULL
          AND (@is_admin = 1 OR l.assigned_executive_id = @executive_id
               OR l.executive2_id = @executive_id OR l.executive3_id = @executive_id
               OR t.to_ac = @executive_id);
      `);
    const breakdownResult = await pool.request()
      .input("is_admin", sql.Bit, isAdmin(user) ? 1 : 0)
      .input("executive_id", sql.Int, Number(user.id))
      .query(`
        SELECT ISNULL(SUM(r.emi_amount), 0) AS emi_collected,
               ISNULL(SUM(r.penalty_amount), 0) AS penalty_collected
        FROM dbo.tb_loan_payment_receipt r
        LEFT JOIN dbo.added_loans l ON l.loan_id = r.loan_id
        WHERE r.receipt_date = CAST(SYSDATETIME() AS date)
          AND (@is_admin = 1 OR l.assigned_executive_id = @executive_id
               OR l.executive2_id = @executive_id OR l.executive3_id = @executive_id
               OR r.received_by = @executive_id);
      `);
    const receiptDetailsResult = await pool.request()
      .input("is_admin", sql.Bit, isAdmin(user) ? 1 : 0)
      .input("executive_id", sql.Int, Number(user.id))
      .query(`
        SELECT r.receipt_id, r.loan_id, p.${profileColumns.nameColumn} AS customer_name,
               r.emi_amount, r.penalty_amount, r.discount_amount, r.payment_mode,
               r.receipt_date, r.created_at, r.received_by, e.full_name AS received_by_name
        FROM dbo.tb_loan_payment_receipt r
        LEFT JOIN dbo.added_loans l ON l.loan_id = r.loan_id
        LEFT JOIN dbo.profiles p ON p.profile_id = l.applicant
        LEFT JOIN dbo.executives e ON e.executive_id = r.received_by
        WHERE r.receipt_date = CAST(SYSDATETIME() AS date)
          AND (@is_admin = 1 OR l.assigned_executive_id = @executive_id
               OR l.executive2_id = @executive_id OR l.executive3_id = @executive_id
               OR r.received_by = @executive_id)
        ORDER BY r.receipt_id DESC;
      `);
    const todayPending = due.reduce((total, item) => total + Number(item.amountDue || 0), 0);
    const penaltyDue = due.reduce((total, item) => total + Number(item.penaltyDue || 0), 0);
    res.json({
      ok: true,
      date: serverDate,
      data: due,
      summary: {
        todayDue,
        todayDueCount,
        todayCollected: Number(breakdownResult.recordset[0]?.emi_collected || 0) + Number(breakdownResult.recordset[0]?.penalty_collected || 0) || Number(collectedResult.recordset[0]?.amount_collected || 0),
        todayCollectedCount: receiptDetailsResult.recordset.length || Number(collectedResult.recordset[0]?.collection_count || 0),
        emiCollected: Number(breakdownResult.recordset[0]?.emi_collected || 0),
        penaltyCollected: Number(breakdownResult.recordset[0]?.penalty_collected || 0),
        penaltyDue,
        receipts: receiptDetailsResult.recordset,
        todayPending,
        todayPendingCount: due.length
      }
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/payments/loan/:id", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    const loanId = String(req.params.id || "").trim();
    const createdBy = await validateExecutiveId(pool, req.query.executiveId);
    if (!createdBy) return res.status(400).json({ok:false,error:"Valid logged-in Executive ID is required."});
    if (!isAdmin(user) && Number(user.id) !== Number(createdBy)) return res.status(403).json({ok:false,error:"This payment account is not assigned to you."});
    if (!isAdmin(user)) {
      const assigned = await pool.request()
        .input("loan_id", sql.NVarChar(50), loanId)
        .input("executive_id", sql.Int, Number(user.id))
        .input("executive_name", sql.NVarChar(200), user.name || "")
        .query(`SELECT TOP 1 loan_id FROM dbo.added_loans WHERE loan_id=@loan_id AND (assigned_executive_id=@executive_id OR executive2_id=@executive_id OR executive3_id=@executive_id OR LOWER(LTRIM(RTRIM(ISNULL(executive, N''))))=LOWER(LTRIM(RTRIM(@executive_name))));`);
      if (!assigned.recordset.length) return res.status(403).json({ok:false,error:"This loan is not assigned to you."});
    }
    const context = await getLoanPaymentContext(pool, loanId, createdBy);
    const profileId = context.loan.applicant;

    let customerName = "";
    if (profileId !== null && profileId !== undefined && String(profileId) !== "") {
      const p = await pool.request()
        .input("profile_id", sql.Int, Number(profileId))
        .query(`SELECT TOP 1 name FROM dbo.profiles WHERE profile_id = @profile_id;`);
      customerName = p.recordset[0]?.name || "";
    }

    const totalPaid = context.rows.reduce((sum, r) => sum + Math.max(0, Number(r.receiving_amount || 0)), 0);
    const totalRepay = Math.max(0, Number(context.loan.repay_amount || 0));
    const remainingAmount = Math.max(0, totalRepay - totalPaid);
    const installmentAmount = Math.max(0, Number(context.loan.emi || 0));
    const originalTenure = Math.max(0, Number(context.loan.tenure || 0));
    const remainingDays = remainingAmount <= 0 ? 0
      : installmentAmount > 0 ? Math.ceil(remainingAmount / installmentAmount)
      : totalRepay > 0 && originalTenure > 0
        ? Math.ceil((remainingAmount / totalRepay) * originalTenure)
        : originalTenure;
    const totalPenalty = context.rows.reduce((sum, r) => sum + Math.max(0, Number(r.penalty_amount || 0)), 0);

    res.json({
      ok: true,
      serverNow: context.serverNow,
      serverDate: context.serverDate,
      loan: {
        id: context.loan.loan_id,
        customerName,
        repayAmount: totalRepay,
        payAmount: totalPaid,
        remainingAmount,
        remainingDays,
        tenure: originalTenure,
        totalPenalty,
        emi: Number(context.loan.emi || 0),
        startDate: context.loan.start_date,
        endDate: context.loan.end_date,
        status: context.loan.loan_status || "Active"
      },
      current: context.current,
      history: context.rows
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/payments", async (req, res) => {
  const payload = req.body || {};
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    const loanId = String(payload.loanId || "").trim();
    if (!loanId) return res.status(400).json({ ok: false, error: "Loan ID is required." });

    const executiveId = await validateExecutiveId(pool, payload.executiveId);
    if (!executiveId) return res.status(400).json({ ok: false, error: "Valid logged-in Executive ID is required." });
    const paymentMode = normalizeWalletMode(payload.paymentMode) || "Cash";
    if (!isAdmin(user) && Number(user.id) !== Number(executiveId)) return res.status(403).json({ ok:false, error:"You can only make payments for your own account." });
    if (!isAdmin(user)) {
      const assigned = await pool.request()
        .input("loan_id", sql.NVarChar(50), loanId)
        .input("executive_id", sql.Int, Number(user.id))
        .query(`SELECT TOP 1 loan_id FROM dbo.added_loans WHERE loan_id=@loan_id AND (assigned_executive_id=@executive_id OR executive2_id=@executive_id OR executive3_id=@executive_id);`);
      if (!assigned.recordset.length) return res.status(403).json({ok:false,error:"This loan is not assigned to you."});
    }

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const loanResult = await new sql.Request(tx)
        .input("loan_id", sql.NVarChar(50), loanId)
        .query(`
          SELECT TOP 1 loan_id, emi, repay_amount, penalty_fee, tenure, loan_status
          FROM dbo.added_loans WITH (UPDLOCK, HOLDLOCK)
          WHERE loan_id = @loan_id;
        `);
      const loan = loanResult.recordset[0];
      if (!loan) throw new Error("Loan not found.");
      if (String(loan.loan_status || "Active") !== "Active") throw new Error("This loan is already closed or inactive.");

      let paymentId = Number(payload.paymentId || 0);
      let row;
      if (paymentId > 0) {
        const result = await new sql.Request(tx)
          .input("payment_id", sql.BigInt, paymentId)
          .input("loan_id", sql.NVarChar(50), loanId)
          .query(`
            SELECT TOP 1 * FROM dbo.tb_loan_payment WITH (UPDLOCK, HOLDLOCK)
            WHERE payment_id = @payment_id AND loan_id = @loan_id;
          `);
        row = result.recordset[0];
      } else {
        const result = await new sql.Request(tx)
          .input("loan_id", sql.NVarChar(50), loanId)
          .query(`
            SELECT TOP 1 * FROM dbo.tb_loan_payment WITH (UPDLOCK, HOLDLOCK)
            WHERE loan_id = @loan_id AND status IN (N'Pending', N'Partial')
              AND payment_date <= CAST(SYSDATETIME() AS date)
            ORDER BY CASE WHEN payment_date = CAST(SYSDATETIME() AS date) THEN 0 ELSE 1 END, day_number;
          `);
        row = result.recordset[0];
      }

      if (!row) throw new Error("No applicable payment entry was found.");

      const receivingNow = Math.max(0, Number(payload.receivingAmount || 0));
      const previousReceiving = Math.max(0, Number(row.receiving_amount || 0));
      // Multiple collections on the same payment day are accumulated in one row.
      const receiving = previousReceiving + receivingNow;
      const penaltyPayment = Math.max(0, Number(payload.penaltyAmount || 0));
      const discount = Math.max(0, Number(payload.discountAmount || 0));
      const paying = Math.max(0, Number(row.paying_amount || 0));
      const currentPenalty = Math.max(0, Number(row.penalty_amount || 0));
      const totalRepay = Math.max(0, Number(loan.repay_amount || 0));
      const totalEmi = Math.max(0, Number(loan.emi || 0));

      if (penaltyPayment > currentPenalty) throw new Error(`Penalty payment cannot exceed current penalty of ₹${currentPenalty.toFixed(2)}.`);
      if (discount > Math.max(0, currentPenalty - penaltyPayment)) throw new Error(`Discount cannot exceed the unpaid penalty after penalty payment (₹${Math.max(0, currentPenalty - penaltyPayment).toFixed(2)}).`);

      // Paying Amount is EMI + previous unpaid amount. Penalty is tracked separately.
      const unpaidAfterPayment = Math.max(0, paying - receiving);
      const configuredPenalty = Math.max(0, Number(loan.penalty_fee ?? 0));
      // A short payment creates the configured penalty on the following day's row.
      // If the customer completes the same day's payment later, that next-row penalty is cleared below.
      const nextPenaltyAdded = receiving < paying ? configuredPenalty : 0;
      const penaltyAfterSettlement = Math.max(0, currentPenalty - penaltyPayment - discount);
      const nextPenalty = penaltyAfterSettlement + nextPenaltyAdded;
      // Submitting a collection processes this scheduled day even when the customer pays 0.
      // Keep partial/zero receipts from leaving the same day as the first Pending entry forever.
      const status = receiving >= paying ? "Paid" : "Partial";
      const remark = payload.remark == null ? (row.remark || null) : String(payload.remark);

      const update = await new sql.Request(tx)
        .input("payment_id", sql.BigInt, Number(row.payment_id))
        .input("receiving_amount", sql.Decimal(18, 2), receiving)
        .input("remaining_amount", sql.Decimal(18, 2), unpaidAfterPayment)
        .input("penalty_amount", sql.Decimal(18, 2), penaltyAfterSettlement)
        .input("penalty_paid", sql.Bit, penaltyAfterSettlement <= 0 ? 1 : 0)
        .input("discount_amount", sql.Decimal(18, 2), discount)
        .input("remark", sql.NVarChar(1000), remark)
        .input("status", sql.NVarChar(20), status)
        .input("modified_by", sql.Int, executiveId)
        .query(`
          UPDATE dbo.tb_loan_payment
          SET receiving_amount = @receiving_amount,
              remaining_amount = @remaining_amount,
              penalty_amount = @penalty_amount,
              penalty_paid = @penalty_paid,
              discount_amount = @discount_amount,
              remark = @remark,
              status = @status,
              modified_by = @modified_by,
              modified_date = SYSDATETIME()
          WHERE payment_id = @payment_id;
        `);
      if (!update.rowsAffected[0]) throw new Error("Payment entry was not updated.");

      // Loan collection + penalty claim are saved as one grand-total transaction row.
      // Discount is not cash received, so it is not part of the transaction amount.
      const transactionGrandTotal = receivingNow + penaltyPayment;
      if (transactionGrandTotal > 0) {
        await new sql.Request(tx)
          .input("to_ac", sql.Int, executiveId)
          .input("from_loan", sql.NVarChar(50), loanId)
          .input("amount", sql.Decimal(18, 2), transactionGrandTotal)
          .input("remark", sql.NVarChar(1000), remark)
          .query(`
            INSERT INTO dbo.transaction_tb ([date], from_ac, to_ac, from_loan, to_loan, amount, remark)
            VALUES (CAST(SYSDATETIME() AS date), NULL, @to_ac, @from_loan, NULL, @amount, @remark);
          `);
        await new sql.Request(tx)
          .input("payment_id", sql.BigInt, Number(row.payment_id))
          .input("loan_id", sql.NVarChar(50), loanId)
          .input("emi_amount", sql.Decimal(18, 2), receivingNow)
          .input("penalty_amount", sql.Decimal(18, 2), penaltyPayment)
          .input("discount_amount", sql.Decimal(18, 2), discount)
          .input("payment_mode", sql.NVarChar(10), paymentMode)
          .input("received_by", sql.Int, executiveId)
          .query(`
            INSERT INTO dbo.tb_loan_payment_receipt
              (payment_id, loan_id, receipt_date, emi_amount, penalty_amount, discount_amount, payment_mode, received_by)
            VALUES
              (@payment_id, @loan_id, CAST(SYSDATETIME() AS date), @emi_amount, @penalty_amount, @discount_amount, @payment_mode, @received_by);
          `);
        await recordWalletModeEntry(tx, {
          executiveId, amount: transactionGrandTotal, mode: paymentMode, direction: "Credit",
          sourceType: "Collection", referenceId: Number(row.payment_id), createdBy: executiveId
        });
      }

      // Recalculate total paid after this payment. Penalties/discounts do not reduce loan principal/repayment balance.
      const totals = await new sql.Request(tx)
        .input("loan_id", sql.NVarChar(50), loanId)
        .input("day_number", sql.Int, Number(row.day_number))
        .query(`
          SELECT
            ISNULL(SUM(CASE WHEN receiving_amount > 0 THEN receiving_amount ELSE 0 END), 0) AS total_paid,
            ISNULL(SUM(CASE WHEN day_number <= @day_number AND receiving_amount > 0
                            THEN receiving_amount ELSE 0 END), 0) AS paid_through_current_day
          FROM dbo.tb_loan_payment
          WHERE loan_id = @loan_id;
        `);
      const totalPaid = Number(totals.recordset[0]?.total_paid || 0);
      const overallRemaining = Math.max(0, totalRepay - totalPaid);

      // Once the full repayment amount is received, close the loan and stop all future dues.
      if (overallRemaining <= 0) {
        await new sql.Request(tx)
          .input("loan_id", sql.NVarChar(50), loanId)
          .query(`UPDATE dbo.added_loans SET loan_status = N'Closed', updated_at = SYSDATETIME() WHERE loan_id = @loan_id;`);
        await new sql.Request(tx)
          .input("loan_id", sql.NVarChar(50), loanId)
          .input("executive_id", sql.Int, executiveId)
          .query(`
            UPDATE dbo.tb_loan_payment
            SET status = CASE WHEN status = N'Pending' THEN N'Closed' ELSE status END,
                modified_by = @executive_id,
                modified_date = SYSDATETIME()
            WHERE loan_id = @loan_id AND status = N'Pending';
          `);
        await tx.commit();
        return res.json({ ok: true, paymentId: Number(row.payment_id), status: "Closed", payAmount: totalPaid, remainingAmount: 0, nextPenalty: 0 });
      }

      // Carry earlier unpaid installments forward while applying any advance receipts.
      await normalizePendingPaymentAmounts(tx, loanId, loan, Number(row.day_number));

      // Include all unpaid scheduled installments through the next payment day.
      const nextDay = Number(row.day_number) + 1;
      const nextExists = await new sql.Request(tx)
        .input("loan_id", sql.NVarChar(50), loanId)
        .input("day_number", sql.Int, nextDay)
        .query(`
          SELECT TOP 1 payment_id, status, receiving_amount, paying_amount, penalty_amount
          FROM dbo.tb_loan_payment WITH (UPDLOCK, HOLDLOCK)
          WHERE loan_id = @loan_id AND day_number = @day_number;
        `);

      const originalTenure = Math.max(0, Number(loan.tenure || 0));
      const emiAmount = Math.max(0, Number(loan.emi || row.emi_amount || 0));
      const nextPaying = calculateScheduledPaymentDue({
        totalRepay,
        emi: emiAmount,
        tenure: originalTenure,
        dayNumber: nextDay,
        paidBeforeDay: Number(totals.recordset[0]?.paid_through_current_day || 0)
      });

      if (nextExists.recordset.length) {
          const next = nextExists.recordset[0];
          if (String(next.status) === "Pending" && Number(next.receiving_amount || 0) === 0) {
            await new sql.Request(tx)
              .input("payment_id", sql.BigInt, Number(next.payment_id))
              .input("paying_amount", sql.Decimal(18, 2), nextPaying)
              .input("penalty_amount", sql.Decimal(18, 2), nextPenalty)
              .query(`
                UPDATE dbo.tb_loan_payment
                SET paying_amount = @paying_amount,
                    penalty_amount = @penalty_amount,
                    penalty_paid = CASE WHEN @penalty_amount <= 0 THEN 1 ELSE 0 END
                WHERE payment_id = @payment_id;
              `);
          }
      } else if (nextPaying > 0) {
          const nextDate = new Date(row.payment_date);
          nextDate.setUTCDate(nextDate.getUTCDate() + 1);
          await new sql.Request(tx)
            .input("loan_id", sql.NVarChar(50), loanId)
            .input("payment_date", sql.Date, nextDate)
            .input("day_number", sql.Int, nextDay)
            .input("emi_amount", sql.Decimal(18, 2), Number(loan.emi || row.emi_amount || 0))
            .input("paying_amount", sql.Decimal(18, 2), nextPaying)
            .input("penalty_amount", sql.Decimal(18, 2), nextPenalty)
            .input("created_by", sql.Int, executiveId)
            .query(`
              INSERT INTO dbo.tb_loan_payment
                (loan_id, payment_date, day_number, emi_amount, paying_amount, receiving_amount,
                 remaining_amount, penalty_amount, penalty_paid, discount_amount, status,
                 created_by, created_date)
              VALUES
                (@loan_id, @payment_date, @day_number, @emi_amount, @paying_amount, 0,
                 0, @penalty_amount, CASE WHEN @penalty_amount <= 0 THEN 1 ELSE 0 END, 0, N'Pending', @created_by, SYSDATETIME());
            `);
        }

      await tx.commit();
      res.json({ ok: true, paymentId: Number(row.payment_id), status, payAmount: totalPaid, remainingAmount: overallRemaining, nextPenalty });
    } catch (e) {
      try { await tx.rollback(); } catch (_) {}
      throw e;
    }
  } catch (e) {
    console.error("Payment save failed:", e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/payments/close/:loanId", async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    const loanId = String(req.params.loanId || "").trim();
    const executiveId = await validateExecutiveId(pool, req.body?.executiveId);
    if (!executiveId) return res.status(400).json({ ok: false, error: "Valid logged-in Executive ID is required." });
    if (!isAdmin(user) && Number(user.id) !== Number(executiveId)) return res.status(403).json({ok:false,error:"You can only close payment accounts under your own Executive ID."});
    if (!isAdmin(user)) {
      const assigned = await pool.request()
        .input("loan_id", sql.NVarChar(50), loanId)
        .input("executive_id", sql.Int, Number(user.id))
        .query(`SELECT TOP 1 loan_id FROM dbo.added_loans WHERE loan_id=@loan_id AND (assigned_executive_id=@executive_id OR executive2_id=@executive_id OR executive3_id=@executive_id);`);
      if (!assigned.recordset.length) return res.status(403).json({ok:false,error:"This loan is not assigned to you."});
    }

    const loanCheck = await pool.request()
      .input("loan_id", sql.NVarChar(50), loanId)
      .query(`SELECT TOP 1 repay_amount FROM dbo.added_loans WHERE loan_id = @loan_id AND loan_status = N'Active';`);
    if (!loanCheck.recordset.length) return res.status(404).json({ ok: false, error: "Active loan not found." });
    const paymentTotals = await pool.request()
      .input("loan_id", sql.NVarChar(50), loanId)
      .query(`SELECT ISNULL(SUM(CASE WHEN receiving_amount > 0 THEN receiving_amount ELSE 0 END),0) AS total_paid FROM dbo.tb_loan_payment WHERE loan_id=@loan_id;`);
    const closeRemaining = Math.max(0, Number(loanCheck.recordset[0].repay_amount || 0) - Number(paymentTotals.recordset[0]?.total_paid || 0));
    if (closeRemaining > 0 && req.body?.confirmOutstanding !== true) {
      return res.status(409).json({ ok: false, code: "OUTSTANDING_WARNING", error: `This loan still has ₹${closeRemaining.toFixed(2)} remaining.`, remainingAmount: closeRemaining });
    }

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await new sql.Request(tx)
        .input("loan_id", sql.NVarChar(50), loanId)
        .query(`
          UPDATE dbo.added_loans
          SET loan_status = N'Closed', updated_at = SYSDATETIME()
          WHERE loan_id = @loan_id;
        `);
      await new sql.Request(tx)
        .input("loan_id", sql.NVarChar(50), loanId)
        .input("executive_id", sql.Int, executiveId)
        .query(`
          UPDATE dbo.tb_loan_payment
          SET status = N'Closed', modified_by = @executive_id, modified_date = SYSDATETIME()
          WHERE loan_id = @loan_id AND status = N'Pending';
        `);
      await tx.commit();
      res.json({ ok: true, status: "Closed" });
    } catch (e) {
      try { await tx.rollback(); } catch (_) {}
      throw e;
    }
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/executives", async (req, res) => {
  // Executive management is Admin-only.
  try {
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can manage executives."}); return; }
    const result = await pool.request().query(`
      SELECT e.executive_id, e.executive_code, e.full_name, e.phone_number, e.email_address, e.username, e.password_value, e.joining_date, e.status, e.role, e.photo,
             last_login.login_time AS last_login_time, last_login.device AS last_login_device, last_login.ip_address AS last_login_ip
      FROM dbo.executives e
      OUTER APPLY (
        SELECT TOP 1 login_time, device, ip_address
        FROM dbo.executive_login_audit a
        WHERE a.executive_id = e.executive_id
        ORDER BY a.login_time DESC, a.login_id DESC
      ) last_login
      ORDER BY e.executive_id;
    `);
    res.json({ ok: true, data: result.recordset.map(normalizeExecutiveRow) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/executives", async (req, res) => {
  const payload = req.body || {};
  const name = String(payload.name || "").trim();
  const phone = String(payload.phone || "").trim();
  const email = String(payload.email || "").trim();
  const family = payload.family === true || String(payload.family || "").toLowerCase() === "true";
  const username = family ? "" : normalizeExecutiveUsername(payload.username);
  const password = family ? "" : String(payload.password || "").trim();
  const joining = String(payload.joining || new Date().toISOString().slice(0, 10));
  const status = String(payload.status || "Active").trim();
  const requestedRole = String(payload.role || "Executive").trim();
  const normalizedRequestedRole = requestedRole.toLowerCase();
  const role = family ? "NRE" : (normalizedRequestedRole === "admin" ? "Admin" : normalizedRequestedRole === "superadmin" ? "SuperAdmin" : "Executive");
  const executiveCode = `EX${Date.now().toString().slice(-10)}`;
  const photo = payload.photo || null;

  if (!name || !phone) {
    return res.status(400).json({ ok: false, error: "Executive name and phone number are required." });
  }
  if (!family && (!username || !password)) {
    return res.status(400).json({ ok: false, error: "Username and password are required for a normal executive." });
  }

  try {
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can manage executives."}); return; }
    if (!family && await isExecutiveUsernameTaken(pool, username)) {
      return res.status(409).json({ ok: false, error: "This username is already taken. Please choose a different username." });
    }

    await pool.request()
      .input("executive_code", sql.NVarChar(20), executiveCode)
      .input("full_name", sql.NVarChar(150), name)
      .input("phone_number", sql.NVarChar(20), phone)
      .input("email_address", sql.NVarChar(150), email)
      .input("username", sql.NVarChar(80), username || null)
      .input("password_value", sql.NVarChar(255), password || null)
      .input("joining_date", sql.Date, joining)
      .input("status", sql.NVarChar(20), status)
      .input("role", sql.NVarChar(20), role)
      .input("photo", sql.NVarChar(sql.MAX), JSON.stringify(photo))
      .query(`
        INSERT INTO dbo.executives
          (executive_code, full_name, phone_number, email_address, username, password_value, joining_date, status, role, photo)
        VALUES
          (@executive_code, @full_name, @phone_number, @email_address, @username, @password_value, @joining_date, @status, @role, @photo);
      `);

    const saved = await pool.request()
      .input("executive_code", sql.NVarChar(20), executiveCode)
      .query(`
        SELECT TOP 1 executive_id, executive_code, full_name, phone_number, email_address, username, password_value, joining_date, status, role, photo
        FROM dbo.executives
        WHERE executive_code = @executive_code;
      `);

    const row = saved.recordset[0];
    return res.json({ ok: true, executive: normalizeExecutiveRow(row) });
  } catch (e) {
    const message = String(e && e.message ? e.message : "");
    if (isExecutiveUsernameDuplicateError(e)) {
      return res.status(409).json({ ok: false, error: "This username is already taken. Please choose a different username." });
    }
    return res.status(500).json({ ok: false, error: message || "Unable to save executive." });
  }
});

app.put("/api/executives/:id", async (req, res) => {
  const { id } = req.params;
  const payload = req.body || {};
  const executiveCode = String(payload.id || payload.executive_code || id || "").trim();

  try {
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can manage executives."}); return; }

    const currentResult = await pool.request()
      .input("id", sql.NVarChar(50), executiveCode)
      .query(`
        SELECT TOP 1 executive_id, executive_code, full_name, phone_number, email_address,
               username, password_value, joining_date, status, role, photo
        FROM dbo.executives
        WHERE executive_code = @id OR CAST(executive_id AS nvarchar(20)) = @id;
      `);
    const current = currentResult.recordset[0];
    if (!current) return res.status(404).json({ok:false,error:"Executive not found."});

    const currentRole = String(current.role || "Executive").trim();
    if (currentRole.toLowerCase() === "superadmin" && !isSuperAdmin(user)) {
      return res.status(403).json({ ok: false, error: "Only a Super Admin can edit a Super Admin account." });
    }
    if (Number(current.executive_id) === Number(user.id) && isSuperAdmin(user) && String(payload.status || current.status).trim().toLowerCase() !== "active") {
      return res.status(403).json({ ok: false, error: "A Super Admin cannot inactivate their own account." });
    }
    // NRE/Family is permanent after creation; Edit cannot convert a normal executive into Family.
    if (currentRole.toLowerCase() === "nre" && String(payload.role || "NRE").trim().toLowerCase() !== "nre") {
      return res.status(400).json({ok:false,error:"Family/NRE records cannot be converted to Executive or Admin."});
    }
    if (currentRole.toLowerCase() !== "nre" && String(payload.family || "").toLowerCase() === "true") {
      return res.status(400).json({ok:false,error:"An existing Executive/Admin cannot be converted to Family/NRE."});
    }

    const requestedRole = String(payload.role || "Executive").trim().toLowerCase();
    if (requestedRole === "superadmin" && !isSuperAdmin(user)) return res.status(403).json({ ok: false, error: "Only a Super Admin can assign the Super Admin role." });
    const role = currentRole.toLowerCase() === "nre"
      ? "NRE"
      : (requestedRole === "admin" ? "Admin" : requestedRole === "superadmin" ? "SuperAdmin" : "Executive");
    const isFamily = currentRole.toLowerCase() === "nre";
    const username = isFamily ? "" : normalizeExecutiveUsername(payload.username ?? current.username ?? "");
    const password = isFamily ? "" : String(payload.password ?? current.password_value ?? "").trim();

    if (!isFamily && (!username || !password)) {
      return res.status(400).json({ ok: false, error: "Username and password are required." });
    }
    if (!isFamily && await isExecutiveUsernameTaken(pool, username, Number(current.executive_id))) {
      return res.status(409).json({ ok: false, error: "This username is already taken. Please choose a different username." });
    }

    await pool.request()
      .input("executive_id", sql.Int, Number(current.executive_id))
      .input("full_name", sql.NVarChar(150), String(payload.name ?? current.full_name ?? "").trim())
      .input("phone_number", sql.NVarChar(20), String(payload.phone ?? current.phone_number ?? "").trim())
      .input("email_address", sql.NVarChar(150), String(payload.email ?? current.email_address ?? "").trim())
      .input("username", sql.NVarChar(80), username || null)
      .input("password_value", sql.NVarChar(255), password || null)
      .input("joining_date", sql.Date, String(payload.joining || current.joining_date || new Date().toISOString().slice(0, 10)))
      .input("status", sql.NVarChar(20), String(payload.status || current.status || "Active").trim())
      .input("role", sql.NVarChar(20), role)
      .input("photo", sql.NVarChar(sql.MAX), JSON.stringify(payload.photo ?? safeJsonParse(current.photo) ?? null))
      .query(`
        UPDATE dbo.executives
        SET full_name = @full_name,
            phone_number = @phone_number,
            email_address = @email_address,
            username = @username,
            password_value = @password_value,
            joining_date = @joining_date,
            status = @status,
            role = @role,
            photo = @photo,
            updated_at = SYSDATETIME()
        WHERE executive_id = @executive_id;
      `);

    const saved = await pool.request()
      .input("executive_id", sql.Int, Number(current.executive_id))
      .query(`
        SELECT executive_id, executive_code, full_name, phone_number, email_address, username, password_value, joining_date, status, role, photo
        FROM dbo.executives WHERE executive_id = @executive_id;
      `);
    return res.json({ ok: true, executive: normalizeExecutiveRow(saved.recordset[0]) });
  } catch (e) {
    const message = String(e && e.message ? e.message : "");
    if (isExecutiveUsernameDuplicateError(e)) {
      return res.status(409).json({ ok: false, error: "This username is already taken. Please choose a different username." });
    }
    return res.status(500).json({ ok: false, error: message || "Unable to update executive." });
  }
});

app.delete("/api/executives/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can manage executives."}); return; }
    const target = await pool.request()
      .input("executive_code", sql.NVarChar(20), String(id).trim())
      .query(`SELECT TOP 1 executive_id, role FROM dbo.executives WHERE executive_code = @executive_code OR CAST(executive_id AS nvarchar(20)) = @executive_code;`);
    const executive = target.recordset[0];
    if (!executive) return res.status(404).json({ ok: false, error: "Executive not found." });
    if (String(executive.role || "").trim().toLowerCase() === "superadmin" && !isSuperAdmin(user)) {
      return res.status(403).json({ ok: false, error: "An Admin cannot inactivate a Super Admin account." });
    }
    if (Number(executive.executive_id) === Number(user.id) && isSuperAdmin(user)) {
      return res.status(403).json({ ok: false, error: "A Super Admin cannot inactivate their own account." });
    }
    const result = await pool.request()
      .input("executive_code", sql.NVarChar(20), String(id).trim())
      .query(`
        UPDATE dbo.executives
        SET status = N'Inactive', updated_at = SYSDATETIME()
        WHERE executive_code = @executive_code OR CAST(executive_id AS nvarchar(20)) = @executive_code;
      `);

    return res.json({ ok: true, inactive: result.rowsAffected[0] > 0 });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
});

app.put("/api/data/:key", async (req, res) => {
  const allowed = new Set([
    "la_prefix","la_exec","la_customers","la_apps","la_reject",
    "la_merged","la_wallet","la_history","gf_profiles","la_add_loans"
  ]);

  if (!allowed.has(req.params.key)) {
    return res.status(400).json({ error: "Invalid dataset key" });
  }

  try {
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user || !isAdmin(user)) { if (user) res.status(403).json({ok:false,error:"Only Admin can modify portal data."}); return; }
    const value = req.body;

    if (req.params.key === "la_exec") {
      for (const item of Array.isArray(value) ? value : []) {
        await pool.request()
          .input("executive_code", sql.NVarChar(20), item.id || item.executive_code || "")
          .input("full_name", sql.NVarChar(150), item.name || "")
          .input("phone_number", sql.NVarChar(20), item.phone || "")
          .input("email_address", sql.NVarChar(150), item.email || "")
          .input("username", sql.NVarChar(80), item.username || "")
          .input("password_value", sql.NVarChar(255), item.password || "")
          .input("joining_date", sql.Date, item.joining || new Date().toISOString().slice(0, 10))
          .input("status", sql.NVarChar(20), item.status || "Active")
          .input("photo", sql.NVarChar(sql.MAX), JSON.stringify(item.photo || null))
          .query(`
            IF EXISTS (SELECT 1 FROM dbo.executives WHERE executive_code = @executive_code)
              UPDATE dbo.executives SET full_name=@full_name, phone_number=@phone_number, email_address=@email_address, username=@username, password_value=@password_value, joining_date=@joining_date, status=@status, photo=@photo, updated_at=SYSDATETIME()
              WHERE executive_code=@executive_code;
            ELSE
              INSERT INTO dbo.executives(executive_code, full_name, phone_number, email_address, username, password_value, joining_date, status, photo)
              VALUES(@executive_code, @full_name, @phone_number, @email_address, @username, @password_value, @joining_date, @status, @photo);
          `);
      }
    }

    res.json({ ok: true, key: req.params.key });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/profile-files", async (req, res) => {
  res.json({ ok: true, message: "Profile files are stored directly in dbo.profiles." });
});

// Serve a profile document that is stored inside SQL Server as a data URL.
app.get("/api/profile-file/:profileId/:field", async (req, res) => {
  try {
    const profileId = String(req.params.profileId || "").trim();
    const field = String(req.params.field || "").trim();
    const dbFileType = normalizeProfileFileType(field);
    const profileColumnMap = { selfImage: "self_image", aadhaarProof: "aadhaar_proof", panProof: "pan_proof", otherDocument: "other_document" };
    const profileColumn = profileColumnMap[field] || null;
    if (!profileId || !dbFileType || !profileColumn) {
      return res.status(400).json({ error: "Invalid profile file request." });
    }

    await ensureDatabaseSchema();
    const pool = await getPool();
    const user = await requireUser(req, res, pool);
    if (!user) return;
    if (!isAdmin(user)) {
      const access = await pool.request()
        .input("profile_id", sql.Int, toDatabaseProfileId(profileId))
        .input("executive_id", sql.Int, Number(user.id))
        .input("executive_name", sql.NVarChar(200), user.name || "")
        .query(`
          SELECT TOP 1 l.loan_id FROM dbo.added_loans AS l
          WHERE TRY_CONVERT(INT, l.applicant) = @profile_id
            AND (l.assigned_executive_id = @executive_id OR l.executive2_id = @executive_id
                 OR l.executive3_id = @executive_id
                 OR LOWER(LTRIM(RTRIM(ISNULL(l.executive, N'')))) = LOWER(LTRIM(RTRIM(@executive_name))));
        `);
      if (!access.recordset.length) return res.status(403).json({ error: "This customer is not assigned to you." });
    }

    let result = await pool.request()
      .input("profile_id", sql.Int, toDatabaseProfileId(profileId))
      .input("file_type", sql.NVarChar(30), dbFileType)
      .query(`SELECT CAST(file_data AS NVARCHAR(MAX)) AS file_data FROM dbo.profile_files WHERE profile_id = @profile_id AND file_type = @file_type;`);

    if (!result.recordset.length) {
      result = await pool.request()
        .input("profile_id", sql.Int, toDatabaseProfileId(profileId))
        .query(`SELECT CAST(${profileColumn} AS NVARCHAR(MAX)) AS ${profileColumn} FROM dbo.profiles WHERE profile_id = @profile_id;`);
    }

    const storedValue = result.recordset.length ? (result.recordset[0].file_data ?? result.recordset[0][profileColumn]) : null;
    if (!storedValue) {
      return res.status(404).json({ error: "Profile file not found." });
    }

    const value = parseProfileValue(storedValue);
    const dataUrl = typeof value === "string" ? value : (value && typeof value === "object" ? value.dataUrl : null);
    const match = typeof dataUrl === "string" ? dataUrl.match(/^data:([^;,]+);base64,([\s\S]+)$/i) : null;
    if (!match || !/^[\w.+-]+\/[\w.+-]+$/.test(match[1])) {
      return res.status(404).json({ error: "Profile file data not found." });
    }

    res.setHeader("Content-Type", match[1]);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(Buffer.from(match[2].replace(/\s/g, ""), "base64"));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.use((req, res) => res.sendFile(path.join(__dirname, "index.html")));

app.listen(PORT, () => {
  console.log("");
  console.log("Green Finance is running");
  console.log(`Website: http://localhost:${PORT}`);
  console.log(`SQL Server: ${config.server}`);
  console.log(`Database: ${config.database}`);
  console.log(`Authentication: ${databaseAuthenticationLabel()}`);
  if (useSqlAuthentication) console.log(`Username: ${config.user || "(missing DB_USER)"}`);
  console.log("");
});
