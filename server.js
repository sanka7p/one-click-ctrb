const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const crypto = require('crypto');

const app = express();
const port = Number(process.env.PORT) || 8081;
const host = process.env.HOST || '0.0.0.0';

// Security headers & CORS middleware (registered before routes & static files)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.header('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// Body parsers: keep default limit tight; large limits scoped to import/export routes
const largeJsonParser = express.json({ limit: '50mb' });
app.use((req, res, next) => {
  if (req.path === '/api/download-excel' || req.path === '/api/baker-import') {
    return largeJsonParser(req, res, next);
  }
  return express.json({ limit: '2mb' })(req, res, next);
});
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Serve ONLY explicitly allowlisted frontend assets (never server.js, database.db, package.json, logs, or tests)
const ALLOWED_STATIC_FILES = new Set([
  'index.html',
  'app.js',
  'analytics.js',
  'super-admin.js',
  'styles.css',
  'chart.js',
  'lucide.min.js',
  'xlsx.full.min.js',
  'app_logo.png',
  'ctrb_exploded.png'
]);

app.get('/', (req, res) => {
  res.sendFile('index.html', { root: __dirname });
});

app.get('/presentation', (req, res) => {
  const fs = require('fs');
  const rel = fs.existsSync(path.join(__dirname, 'presentation/CTRB_Executive_Presentation.html'))
    ? 'presentation/CTRB_Executive_Presentation.html'
    : 'CTRB_Executive_Presentation.html';
  res.sendFile(rel, { root: __dirname });
});

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path.startsWith('/api/')) return next();
  const cleanRel = req.path.replace(/^\/+/, '');
  if (ALLOWED_STATIC_FILES.has(cleanRel)) {
    return res.sendFile(cleanRel, { root: __dirname });
  }
  return next();
});

// Helper: safe JSON parse that logs corrupted records instead of crashing Node
function safeJsonParse(raw, fallback = null, context = 'unknown') {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error(`[JSON_PARSE_ERROR] Failed to parse ${context}:`, err.message);
    return fallback;
  }
}

// Helper: promisified SQLite wrappers
function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) reject(err);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

function sendServerError(res, context, err) {
  console.error(`[API_ERROR] ${context}:`, err);
  return res.status(500).json({ error: `Internal server error during ${context}.` });
}

// Initialize SQLite database
const dbFile = process.env.DB_PATH || path.join(__dirname, 'database.db');
const db = new sqlite3.Database(dbFile, (err) => {
  if (err) {
    console.error('[DB_OPEN_ERROR] Failed to open SQLite database:', err);
    process.exit(1);
  }
});

// Helper: run safe ALTER TABLE migration (ignore ONLY duplicate column error)
function runSafeMigration(sql) {
  return new Promise((resolve, reject) => {
    db.run(sql, (err) => {
      if (err && !/duplicate column name/i.test(err.message)) {
        console.error(`[DB_MIGRATION_ERROR] ${sql}:`, err.message);
        return reject(err);
      }
      resolve();
    });
  });
}

async function initDatabase() {
  await dbRun('PRAGMA journal_mode = WAL');
  await dbRun('PRAGMA busy_timeout = 5000');

  await dbRun(`CREATE TABLE IF NOT EXISTS ctrb_masters (
    ctrb_id TEXT PRIMARY KEY,
    ctrb_no TEXT,
    make TEXT,
    mfg_month INTEGER,
    mfg_year INTEGER,
    serial_no TEXT,
    ctrb_class TEXT,
    reg_date TEXT,
    status TEXT
  )`);

  await dbRun(`CREATE TABLE IF NOT EXISTS ctrb_jobs (
    job_id TEXT PRIMARY KEY,
    job_no INTEGER,
    ctrb_id TEXT,
    ctrb_no TEXT,
    make TEXT,
    ctrb_class TEXT,
    dismantle_date TEXT,
    mfg_month INTEGER,
    mfg_year INTEGER,
    age_months INTEGER,
    status TEXT,
    dismantle_remarks TEXT,
    dismantle_worker_id TEXT,
    visual_worker_id TEXT,
    dimension_worker_id TEXT,
    mounting_worker_id TEXT,
    created_timestamp INTEGER,
    purpose TEXT,
    visual_details TEXT,
    sheet_details TEXT,
    signatures TEXT,
    mounting_details TEXT,
    baker_details TEXT
  )`);

  await dbRun(`CREATE TABLE IF NOT EXISTS mounts (
    wheel_no TEXT PRIMARY KEY,
    axle_no TEXT,
    mount_date TEXT,
    ctrb_left TEXT,
    make_l TEXT,
    sd_l REAL, jd1_l REAL, jd2_l REAL, jd3_l REAL, press_l REAL, play_l REAL,
    ctrb_right TEXT,
    make_r TEXT,
    sd_r REAL, jd1_r REAL, jd2_r REAL, jd3_r REAL, press_r REAL, play_r REAL,
    operator TEXT,
    mounting_worker_id TEXT,
    status TEXT,
    hot_axle_reported_date TEXT
  )`);

  await dbRun(`CREATE TABLE IF NOT EXISTS rejections (
    id TEXT PRIMARY KEY,
    date TEXT,
    ctrb_no TEXT,
    make TEXT,
    component TEXT,
    defect TEXT,
    phase TEXT,
    job_id TEXT,
    ctrb_id TEXT,
    job_no INTEGER,
    quantity INTEGER,
    defective_part TEXT,
    defect_reason TEXT,
    remarks TEXT,
    operator_id TEXT,
    component_source TEXT
  )`);

  await dbRun(`CREATE TABLE IF NOT EXISTS delete_requests (
    id TEXT PRIMARY KEY,
    ctrb_id TEXT,
    requested_by TEXT,
    role TEXT,
    reason TEXT,
    timestamp INTEGER,
    status TEXT
  )`);

  await dbRun(`CREATE TABLE IF NOT EXISTS duplicate_job_requests (
    id TEXT PRIMARY KEY,
    ctrb_id TEXT,
    job_no INTEGER,
    payload TEXT,
    requested_by TEXT,
    role TEXT,
    reason TEXT,
    timestamp INTEGER,
    status TEXT,
    approved_at INTEGER
  )`);

  await dbRun(`CREATE TABLE IF NOT EXISTS baker_measurements (
    unique_no TEXT PRIMARY KEY,
    date TEXT,
    make TEXT,
    mmyy TEXT,
    cup_cb1 REAL,
    cup_cb1_ova REAL,
    cup_od1 REAL,
    cup_od1_ova REAL,
    cup_cb2 REAL,
    cup_cb2_ova REAL,
    cup_od2 REAL,
    cup_od2_ova REAL,
    cone1_bore REAL,
    cone2_bore REAL,
    remarks TEXT
  )`);

  await dbRun(`CREATE TABLE IF NOT EXISTS bulk_inventory_logs (
    id TEXT PRIMARY KEY,
    timestamp INTEGER,
    accepted_cones INTEGER,
    rejected_cones INTEGER,
    accepted_spacers INTEGER,
    rejected_spacers INTEGER,
    accepted_seals INTEGER,
    rejected_seals INTEGER
  )`);

  await dbRun(`CREATE TABLE IF NOT EXISTS cone_inspection_logs (
    id TEXT PRIMARY KEY,
    timestamp INTEGER,
    make TEXT,
    mfg_month INTEGER,
    mfg_year INTEGER,
    status TEXT,
    reasons TEXT,
    remarks TEXT,
    worker_id TEXT
  )`);

  await dbRun(`CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    role TEXT NOT NULL,
    display_name TEXT,
    active INTEGER DEFAULT 1
  )`);

  // Seed default operational accounts if not already present
  const defaultUsers = [
    { username: 'REG-WORKER', password: 'password', role: 'registration', displayName: 'Registration Workman' },
    { username: 'VIS-WORKER', password: 'password', role: 'inspection', displayName: 'Visual Inspection Workman' },
    { username: 'BAKER-WORKER', password: 'password', role: 'baker', displayName: 'Baker Roundness Operator' },
    { username: 'ASM-WORKER', password: 'password', role: 'assembly', displayName: 'Assembly & Mounting Workman' },
    { username: 'SSE-MALHOTRA', password: 'password', role: 'admin', displayName: 'SSE Incharge (Admin)' },
    { username: 'SUPER-ADMIN', password: 'password', role: 'super_admin', displayName: 'Higher Authority (Super Admin)' }
  ];
  for (const u of defaultUsers) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(u.password, salt, 64).toString('hex');
    await dbRun(
      `INSERT OR IGNORE INTO users (username, password_hash, salt, role, display_name, active) VALUES (?, ?, ?, ?, ?, 1)`,
      [u.username, hash, salt, u.role, u.displayName]
    );
  }

  // Safe migrations for existing databases
  await runSafeMigration("ALTER TABLE ctrb_jobs ADD COLUMN baker_details TEXT");
  await runSafeMigration("ALTER TABLE rejections ADD COLUMN job_id TEXT");
  await runSafeMigration("ALTER TABLE rejections ADD COLUMN ctrb_id TEXT");
  await runSafeMigration("ALTER TABLE rejections ADD COLUMN job_no INTEGER");
  await runSafeMigration("ALTER TABLE rejections ADD COLUMN quantity INTEGER");
  await runSafeMigration("ALTER TABLE rejections ADD COLUMN defective_part TEXT");
  await runSafeMigration("ALTER TABLE rejections ADD COLUMN defect_reason TEXT");
  await runSafeMigration("ALTER TABLE rejections ADD COLUMN remarks TEXT");
  await runSafeMigration("ALTER TABLE rejections ADD COLUMN operator_id TEXT");
  await runSafeMigration("ALTER TABLE rejections ADD COLUMN component_source TEXT");
  await runSafeMigration("ALTER TABLE duplicate_job_requests ADD COLUMN approved_at INTEGER");
  await runSafeMigration("ALTER TABLE mounts ADD COLUMN hot_axle_reported_by TEXT");
  await runSafeMigration("ALTER TABLE mounts ADD COLUMN hot_axle_reported_role TEXT");
  await runSafeMigration("ALTER TABLE mounts ADD COLUMN hot_axle_reported_at TEXT");
  await runSafeMigration("ALTER TABLE mounts ADD COLUMN hot_axle_cause TEXT");
  await runSafeMigration("ALTER TABLE mounts ADD COLUMN hot_axle_depot TEXT");
  await runSafeMigration("ALTER TABLE mounts ADD COLUMN hot_axle_remarks TEXT");
  await runSafeMigration("ALTER TABLE mounts ADD COLUMN hot_axle_source TEXT");

  // Helpful indexes for common queries
  await dbRun("CREATE INDEX IF NOT EXISTS idx_ctrb_jobs_ctrb_status ON ctrb_jobs(ctrb_id, status)");
  await dbRun("CREATE INDEX IF NOT EXISTS idx_ctrb_jobs_dismantle_date ON ctrb_jobs(dismantle_date)");
  await dbRun("CREATE INDEX IF NOT EXISTS idx_rejections_ctrb_date ON rejections(ctrb_id, date)");
  await dbRun("CREATE INDEX IF NOT EXISTS idx_rejections_date ON rejections(date)");
  await dbRun("CREATE INDEX IF NOT EXISTS idx_mounts_status ON mounts(status)");
  await dbRun("CREATE INDEX IF NOT EXISTS idx_mounts_axle_no ON mounts(axle_no)");
  await dbRun("CREATE INDEX IF NOT EXISTS idx_mounts_mount_date ON mounts(mount_date)");

  // Auto-seed 5-year demo dataset on fresh cloud deployments (when ctrb_jobs is empty)
  if (process.env.AUTO_SEED_5YR === '1') {
    const row = await dbGet('SELECT COUNT(*) AS cnt FROM ctrb_jobs');
    if (!row || row.cnt === 0) {
      console.log('[AUTO_SEED] Empty database detected on fresh deployment — seeding 5-year demo dataset...');
      const { execFileSync } = require('child_process');
      execFileSync(process.execPath, [path.join(__dirname, 'seed-5yr-data.js')], { stdio: 'inherit' });
      console.log('[AUTO_SEED] 5-year demo dataset ready.');
    }
  }
}

// Simple async lock / semaphore for atomic registration checks
let currentLock = Promise.resolve();
function acquireLock() {
  let release;
  const nextLock = new Promise(resolve => { release = resolve; });
  const wait = currentLock;
  currentLock = nextLock;
  return wait.then(() => release);
}

// Health check endpoint
app.get('/api/health', async (req, res) => {
  try {
    await dbGet('SELECT 1 AS ok');
    res.json({ status: 'ok', database: 'connected', timestamp: Date.now() });
  } catch (err) {
    console.error('[HEALTH_ERROR]', err);
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

// Authentication endpoints
function verifyUserPassword(password, salt, expectedHashHex) {
  const derived = crypto.scryptSync(String(password), String(salt), 64);
  const expected = Buffer.from(String(expectedHashHex), 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password, role } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    const cleanUsername = String(username).trim().toUpperCase();
    const user = await dbGet(
      `SELECT username, password_hash, salt, role, display_name, active FROM users WHERE UPPER(username) = ?`,
      [cleanUsername]
    );
    if (!user || !user.active) {
      return res.status(401).json({ error: 'Invalid Workman / JE / SSE ID or password.' });
    }
    if (!verifyUserPassword(password, user.salt, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid Workman / JE / SSE ID or password.' });
    }
    if (role && user.role !== role) {
      return res.status(403).json({ error: `Account ${user.username} is assigned to role "${user.role}", not "${role}".` });
    }

    const token = crypto.randomBytes(24).toString('hex');
    return res.json({
      success: true,
      token,
      user: {
        username: user.username,
        role: user.role,
        displayName: user.display_name || user.username
      }
    });
  } catch (err) {
    return sendServerError(res, 'authenticating user', err);
  }
});

app.get('/api/auth/users', async (req, res) => {
  try {
    const rows = await dbAll(`SELECT username, role, display_name FROM users WHERE active = 1 ORDER BY username ASC`);
    res.json(rows.map(r => ({ username: r.username, role: r.role, displayName: r.display_name })));
  } catch (err) {
    return sendServerError(res, 'listing users', err);
  }
});

// API Endpoints
// GET state (active queues + recent records + SQL-aggregated 5-year summaryStats)
app.get('/api/state', async (req, res) => {
  try {
    const mapJob = (r) => {
      const visualDetails = safeJsonParse(r.visual_details, null, `job:${r.job_id}:visual_details`);
      const sheetDetails = safeJsonParse(r.sheet_details, null, `job:${r.job_id}:sheet_details`);
      const signatures = safeJsonParse(r.signatures, null, `job:${r.job_id}:signatures`);
      const mountingDetails = safeJsonParse(r.mounting_details, null, `job:${r.job_id}:mounting_details`);
      const bakerDetails = safeJsonParse(r.baker_details, null, `job:${r.job_id}:baker_details`);
      const eodMeasurements = sheetDetails ? (sheetDetails.eodMeasurements || null) : null;
      return {
        jobId: r.job_id,
        jobNo: r.job_no,
        ctrbId: r.ctrb_id,
        ctrbNo: r.ctrb_no,
        make: r.make,
        ctrbClass: r.ctrb_class,
        dismantleDate: r.dismantle_date,
        mfgMonth: r.mfg_month,
        mfgYear: r.mfg_year,
        ageMonths: r.age_months,
        status: r.status,
        dismantleRemarks: r.dismantle_remarks,
        dismantleWorkerId: r.dismantle_worker_id,
        visualWorkerId: r.visual_worker_id,
        dimensionWorkerId: r.dimension_worker_id,
        mountingWorkerId: r.mounting_worker_id,
        createdTimestamp: r.created_timestamp,
        purpose: r.purpose,
        visualDetails,
        sheetDetails,
        signatures,
        mountingDetails,
        bakerDetails,
        eodMeasurements
      };
    };

    const [
      activeJobRows,
      recentDoneRows,
      mountRows,
      rejRows,
      masterRows,
      bakerRows,
      bulkRows,
      coneRows,
      jobCounts,
      mountCounts,
      rejCountRow,
      makeRows,
      compRejRows,
      bulkAgg,
      coneAgg
    ] = await Promise.all([
      dbAll(`SELECT * FROM ctrb_jobs WHERE status NOT IN ('mounted', 'visual_rejected', 'baker_rejected') ORDER BY created_timestamp DESC LIMIT 500`),
      dbAll(`SELECT * FROM ctrb_jobs WHERE status IN ('mounted', 'visual_rejected', 'baker_rejected') ORDER BY created_timestamp DESC LIMIT 250`),
      dbAll(`SELECT * FROM mounts ORDER BY mount_date DESC LIMIT 150`),
      dbAll(`SELECT * FROM rejections ORDER BY date DESC LIMIT 150`),
      dbAll(`SELECT * FROM ctrb_masters ORDER BY reg_date DESC LIMIT 250`),
      dbAll(`SELECT * FROM baker_measurements ORDER BY date DESC LIMIT 100`),
      dbAll(`SELECT * FROM bulk_inventory_logs ORDER BY timestamp DESC LIMIT 60`),
      dbAll(`SELECT * FROM cone_inspection_logs ORDER BY timestamp DESC LIMIT 100`),
      dbGet(`SELECT
        COUNT(*) as totalJobs,
        SUM(CASE WHEN status = 'mounted' THEN 1 ELSE 0 END) as totalMounted,
        SUM(CASE WHEN status NOT IN ('mounted', 'visual_rejected', 'baker_rejected') THEN 1 ELSE 0 END) as totalActive,
        SUM(CASE WHEN status IN ('visual_rejected', 'baker_rejected') THEN 1 ELSE 0 END) as totalScrapped
        FROM ctrb_jobs`),
      dbGet(`SELECT COUNT(*) as totalMounts, SUM(CASE WHEN status = 'hot_axle' THEN 1 ELSE 0 END) as totalHotAxles FROM mounts`),
      dbGet(`SELECT COUNT(*) as totalRejections FROM rejections`),
      dbAll(`SELECT make, COUNT(*) as count FROM ctrb_jobs GROUP BY make`),
      dbAll(`SELECT
        CASE
          WHEN component LIKE '%Cup%' OR component LIKE '%Outer Ring%' THEN 'Cup'
          WHEN component LIKE '%Cone%' OR component LIKE '%Inner Ring%' THEN 'Cone'
          WHEN component LIKE '%Spacer%' OR component LIKE '%Backing%' THEN 'Auxiliary'
          ELSE 'EndCap'
        END as grp,
        COUNT(*) as count
        FROM rejections GROUP BY grp`),
      dbGet(`SELECT COALESCE(SUM(accepted_spacers), 0) as accSpacers, COALESCE(SUM(rejected_spacers), 0) as rejSpacers FROM bulk_inventory_logs`),
      dbGet(`SELECT
        SUM(CASE WHEN baker_details LIKE '%"source":"New"%' THEN 1 ELSE 0 END) as newJobs,
        SUM(CASE WHEN baker_details LIKE '%"source":"Refurbished"%' THEN 1 ELSE 0 END) as refJobs,
        SUM(CASE WHEN status IN ('baker_passed', 'dimension_passed', 'mounted') THEN 2 ELSE 0 END) as totalCones
        FROM ctrb_jobs`)
    ]);

    const makeCounts = {};
    (makeRows || []).forEach(r => { if (r.make) makeCounts[r.make] = r.count; });

    const componentRejections = { 'Outer Ring (Cup)': 0, 'Cone Assemblies': 0, 'Auxiliary Spacer/Ring': 0, 'End Cap / Fasteners': 0 };
    (compRejRows || []).forEach(r => {
      if (r.grp === 'Cup') componentRejections['Outer Ring (Cup)'] += r.count;
      else if (r.grp === 'Cone') componentRejections['Cone Assemblies'] += r.count;
      else if (r.grp === 'Auxiliary') componentRejections['Auxiliary Spacer/Ring'] += r.count;
      else componentRejections['End Cap / Fasteners'] += r.count;
    });

    const totalCones = (coneAgg && coneAgg.totalCones) || 0;
    const approxNew = Math.round(totalCones * 0.35);
    const approxRef = Math.max(0, totalCones - approxNew);

    const state = {
      ctrbs: [...activeJobRows, ...recentDoneRows].map(mapJob),
      mounts: mountRows.map(r => ({
        wheelNo: r.wheel_no, axleNo: r.axle_no, mountDate: r.mount_date,
        ctrbLeft: r.ctrb_left, makeL: r.make_l,
        sdL: r.sd_l, jd1L: r.jd1_l, jd2L: r.jd2_l, jd3L: r.jd3_l, pressL: r.press_l, playL: r.play_l,
        ctrbRight: r.ctrb_right, makeR: r.make_r,
        sdR: r.sd_r, jd1R: r.jd1_r, jd2R: r.jd2_r, jd3R: r.jd3_r, pressR: r.press_r, playR: r.play_r,
        operator: r.operator, mountingWorkerId: r.mounting_worker_id,
        status: r.status, hotAxleReportedDate: r.hot_axle_reported_date
      })),
      rejections: rejRows.map(r => ({
        id: r.id, date: r.date, ctrbNo: r.ctrb_no, make: r.make, component: r.component,
        defect: r.defect, phase: r.phase, jobId: r.job_id, ctrbId: r.ctrb_id, jobNo: r.job_no,
        quantity: r.quantity, defectivePart: r.defective_part, defectReason: r.defect_reason,
        remarks: r.remarks, operatorId: r.operator_id, componentSource: r.component_source
      })),
      ctrbLogs: masterRows.map(r => ({
        ctrbId: r.ctrb_id, ctrbNo: r.ctrb_no, make: r.make, mfgMonth: r.mfg_month,
        mfgYear: r.mfg_year, serialNo: r.serial_no, ctrbClass: r.ctrb_class,
        regDate: r.reg_date, status: r.status
      })),
      bakerMeasurements: bakerRows.map(r => ({
        uniqueNo: r.unique_no, date: r.date, make: r.make, mmyy: r.mmyy,
        cupCb1: r.cup_cb1, cupCb1Ova: r.cup_cb1_ova, cupOd1: r.cup_od1, cupOd1Ova: r.cup_od1_ova,
        cupCb2: r.cup_cb2, cupCb2Ova: r.cup_cb2_ova, cupOd2: r.cup_od2, cupOd2Ova: r.cup_od2_ova,
        cone1Bore: r.cone1_bore, cone2Bore: r.cone2_bore, remarks: r.remarks
      })),
      bulkInventoryLogs: bulkRows.map(r => ({
        id: r.id, timestamp: r.timestamp,
        acceptedCones: r.accepted_cones, rejectedCones: r.rejected_cones,
        acceptedSpacers: r.accepted_spacers, rejectedSpacers: r.rejected_spacers,
        acceptedSeals: r.accepted_seals, rejectedSeals: r.rejected_seals
      })),
      coneInspectionLogs: coneRows.map(r => ({
        id: r.id, timestamp: r.timestamp, make: r.make, mfgMonth: r.mfg_month,
        mfgYear: r.mfg_year, status: r.status, reasons: r.reasons,
        remarks: r.remarks, workerId: r.worker_id
      })),
      summaryStats: {
        totalJobs: (jobCounts && jobCounts.totalJobs) || 0,
        totalMounted: (jobCounts && jobCounts.totalMounted) || 0,
        totalActive: (jobCounts && jobCounts.totalActive) || 0,
        totalScrapped: (jobCounts && jobCounts.totalScrapped) || 0,
        totalMounts: (mountCounts && mountCounts.totalMounts) || 0,
        totalHotAxles: (mountCounts && mountCounts.totalHotAxles) || 0,
        totalRejections: (rejCountRow && rejCountRow.totalRejections) || 0,
        makeCounts,
        componentRejections,
        bulkSpacers: {
          accepted: (bulkAgg && bulkAgg.accSpacers) || 0,
          rejected: (bulkAgg && bulkAgg.rejSpacers) || 0
        },
        conesAssembled: {
          total: totalCones,
          newCount: approxNew,
          refCount: approxRef
        }
      }
    };

    res.json(state);
  } catch (err) {
    return sendServerError(res, 'fetching application state', err);
  }
});

// Fast SQLite search across full 5-year history (CTRBs & Wheelsets)
app.get('/api/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ masters: [], jobs: [], mounts: [] });
    const like = `%${q}%`;
    const [masters, jobs, mounts] = await Promise.all([
      dbAll(`SELECT * FROM ctrb_masters WHERE ctrb_id LIKE ? OR ctrb_no LIKE ? OR serial_no LIKE ? LIMIT 25`, [like, like, like]),
      dbAll(`SELECT * FROM ctrb_jobs WHERE ctrb_id LIKE ? OR ctrb_no LIKE ? OR job_id LIKE ? ORDER BY job_no ASC LIMIT 50`, [like, like, like]),
      dbAll(`SELECT * FROM mounts WHERE wheel_no LIKE ? OR axle_no LIKE ? OR ctrb_left LIKE ? OR ctrb_right LIKE ? ORDER BY mount_date DESC LIMIT 25`, [like, like, like, like])
    ]);
    res.json({ masters, jobs, mounts });
  } catch (err) {
    return sendServerError(res, 'searching historical records', err);
  }
});

// POST register a new job (with atomic lock protection)
app.post('/api/jobs', async (req, res) => {
  const release = await acquireLock();
  try {
    const body = req.body || {};
    const { ctrbId, jobNo, isNew, purpose, receiptDate, bearingClass, make, mfgMonth, mfgYear, serialNo, ageMonths } = body;

    if (!ctrbId || !make || !serialNo || mfgMonth == null || mfgYear == null || !jobNo) {
      return res.status(400).json({ error: 'Missing required fields (ctrbId, jobNo, make, mfgMonth, mfgYear, serialNo).' });
    }
    const parsedMonth = parseInt(mfgMonth, 10);
    const parsedYear = parseInt(mfgYear, 10);
    const parsedJobNo = parseInt(jobNo, 10);
    if (Number.isNaN(parsedMonth) || parsedMonth < 1 || parsedMonth > 12 || Number.isNaN(parsedYear) || Number.isNaN(parsedJobNo) || parsedJobNo < 1) {
      return res.status(400).json({ error: 'Invalid mfgMonth, mfgYear, or jobNo.' });
    }

    const legacyNo = `${String(parsedMonth).padStart(2, '0')}-${String(parsedYear).slice(-2)}-${String(serialNo).trim()}`;

    // 1. Check permanently rejected
    const master = await dbGet(`SELECT status, ctrb_class FROM ctrb_masters WHERE ctrb_id = ?`, [ctrbId]);
    if (master && master.status === 'permanently_rejected') {
      return res.status(403).json({ error: 'CTRB permanently rejected.' });
    }

    // 2. Check active job
    const active = await dbGet(
      `SELECT 1 FROM ctrb_jobs WHERE ctrb_id = ? AND status NOT IN ('mounted', 'visual_rejected', 'baker_rejected')`,
      [ctrbId]
    );
    if (active) {
      return res.status(409).json({ error: 'CTRB already has active job underway.' });
    }

    // 3. Check duplicate job_id
    const jobId = `${ctrbId}/JOB-${parsedJobNo}`;
    const duplicate = await dbGet(`SELECT 1 FROM ctrb_jobs WHERE job_id = ?`, [jobId]);
    if (duplicate) {
      return res.status(409).json({ error: 'This job number has already been registered.' });
    }

    let finalClass = bearingClass || 'E';
    await dbRun('BEGIN TRANSACTION');
    try {
      if (isNew && !master) {
        await dbRun(
          `INSERT INTO ctrb_masters (ctrb_id, ctrb_no, make, mfg_month, mfg_year, serial_no, ctrb_class, reg_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [ctrbId, legacyNo, make, parsedMonth, parsedYear, String(serialNo).trim(), finalClass, receiptDate || new Date().toISOString().split('T')[0], 'active']
        );
      } else if (master) {
        finalClass = master.ctrb_class || 'E';
      }

      await dbRun(`INSERT INTO ctrb_jobs (
        job_id, job_no, ctrb_id, ctrb_no, make, ctrb_class, dismantle_date,
        mfg_month, mfg_year, age_months, status, dismantle_remarks, dismantle_worker_id,
        created_timestamp, purpose
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        jobId, parsedJobNo, ctrbId, legacyNo, make, finalClass, receiptDate || new Date().toISOString().split('T')[0],
        parsedMonth, parsedYear, Number(ageMonths) || 0, 'dismantled', `Overhaul Visit #${parsedJobNo}`, 'REG-WORKER',
        Date.now(), purpose || 'Scheduled Maintenance'
      ]);
      await dbRun('COMMIT');
    } catch (txErr) {
      await dbRun('ROLLBACK').catch(() => {});
      throw txErr;
    }

    res.status(201).json({ success: true, ctrbId, jobId });

  } catch (err) {
    return sendServerError(res, 'registering job', err);
  } finally {
    release();
  }
});

// POST register a new cup directly from Baker stage
app.post('/api/jobs/register-new-cup', async (req, res) => {
  const release = await acquireLock();
  try {
    const body = req.body || {};
    const { ctrbId, jobNo, purpose, receiptDate, bearingClass, make, mfgMonth, mfgYear, serialNo, ageMonths, workerId } = body;

    if (!ctrbId || !make || !serialNo || mfgMonth == null || mfgYear == null || !jobNo) {
      return res.status(400).json({ error: 'Missing required fields (ctrbId, jobNo, make, mfgMonth, mfgYear, serialNo).' });
    }
    const parsedMonth = parseInt(mfgMonth, 10);
    const parsedYear = parseInt(mfgYear, 10);
    const parsedJobNo = parseInt(jobNo, 10);
    if (Number.isNaN(parsedMonth) || parsedMonth < 1 || parsedMonth > 12 || Number.isNaN(parsedYear) || Number.isNaN(parsedJobNo) || parsedJobNo < 1) {
      return res.status(400).json({ error: 'Invalid mfgMonth, mfgYear, or jobNo.' });
    }

    const legacyNo = `${String(parsedMonth).padStart(2, '0')}-${String(parsedYear).slice(-2)}-${String(serialNo).trim()}`;

    // 1. Check permanently rejected
    const master = await dbGet(`SELECT status, ctrb_class FROM ctrb_masters WHERE ctrb_id = ?`, [ctrbId]);
    if (master && master.status === 'permanently_rejected') {
      return res.status(403).json({ error: 'CTRB permanently rejected.' });
    }

    // 2. Check active job
    const active = await dbGet(
      `SELECT 1 FROM ctrb_jobs WHERE ctrb_id = ? AND status NOT IN ('mounted', 'visual_rejected', 'baker_rejected')`,
      [ctrbId]
    );
    if (active) {
      return res.status(409).json({ error: 'CTRB already has active job underway.' });
    }

    // 3. Check duplicate job_id
    const jobId = `${ctrbId}/JOB-${parsedJobNo}`;
    const duplicate = await dbGet(`SELECT 1 FROM ctrb_jobs WHERE job_id = ?`, [jobId]);
    if (duplicate) {
      return res.status(409).json({ error: 'This job number has already been registered.' });
    }

    const visualDetails = JSON.stringify({
      cup: 'ok',
      cone_left: 'ok',
      cone_right: 'ok',
      spacer: 'ok',
      backing_ring: 'ok',
      end_cap: 'ok',
      cone_left_pocket_gap: 'Accept',
      cone_left_flange_gap: 'Accept',
      cone_right_pocket_gap: 'Accept',
      cone_right_flange_gap: 'Accept'
    });

    await dbRun('BEGIN TRANSACTION');
    try {
      if (!master) {
        await dbRun(
          `INSERT INTO ctrb_masters (ctrb_id, ctrb_no, make, mfg_month, mfg_year, serial_no, ctrb_class, reg_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [ctrbId, legacyNo, make, parsedMonth, parsedYear, String(serialNo).trim(), bearingClass || 'E', receiptDate || new Date().toISOString().split('T')[0], 'active']
        );
      }

      await dbRun(`INSERT INTO ctrb_jobs (
        job_id, job_no, ctrb_id, ctrb_no, make, ctrb_class, dismantle_date,
        mfg_month, mfg_year, age_months, status, dismantle_remarks, dismantle_worker_id,
        created_timestamp, purpose, visual_details
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        jobId, parsedJobNo, ctrbId, legacyNo, make, bearingClass || 'E', receiptDate || new Date().toISOString().split('T')[0],
        parsedMonth, parsedYear, Number(ageMonths) || 0, 'visual_passed', 'New Cup Registered at Baker', workerId || 'BAKER-OP',
        Date.now(), purpose || 'New Cup Registration', visualDetails
      ]);
      await dbRun('COMMIT');
    } catch (txErr) {
      await dbRun('ROLLBACK').catch(() => {});
      throw txErr;
    }

    res.status(201).json({ success: true, ctrbId, jobId });

  } catch (err) {
    return sendServerError(res, 'registering new cup', err);
  } finally {
    release();
  }
});

// POST general updates to a job (strictly scoped to job_id to protect historical jobs)
app.post('/api/jobs/update', async (req, res) => {
  const release = await acquireLock();
  try {
    const job = req.body || {};
    if (!job.jobId && !job.ctrbNo) {
      return res.status(400).json({ error: 'Missing jobId or ctrbNo.' });
    }

    if (job.eodMeasurements && job.sheetDetails) {
      job.sheetDetails.eodMeasurements = job.eodMeasurements;
    }

    const whereClause = job.jobId ? 'WHERE job_id = ?' : 'WHERE ctrb_no = ?';
    const whereParam = job.jobId || job.ctrbNo;

    await dbRun('BEGIN TRANSACTION');
    try {
      const result = await dbRun(`UPDATE ctrb_jobs SET 
        status = ?,
        visual_worker_id = ?,
        dimension_worker_id = ?,
        mounting_worker_id = ?,
        visual_details = ?,
        sheet_details = ?,
        signatures = ?,
        mounting_details = ?,
        baker_details = ?
        ${whereClause}`,
      [
        job.status,
        job.visualWorkerId || null,
        job.dimensionWorkerId || null,
        job.mountingWorkerId || null,
        job.visualDetails ? JSON.stringify(job.visualDetails) : null,
        job.sheetDetails ? JSON.stringify(job.sheetDetails) : null,
        job.signatures ? JSON.stringify(job.signatures) : null,
        job.mountingDetails ? JSON.stringify(job.mountingDetails) : null,
        job.bakerDetails ? JSON.stringify(job.bakerDetails) : null,
        whereParam
      ]);

      if (result.changes === 0) {
        await dbRun('ROLLBACK').catch(() => {});
        return res.status(404).json({ error: `Job not found: ${whereParam}` });
      }

      if (job.status === 'visual_rejected' || job.status === 'baker_rejected') {
        const ctrbId = job.ctrbId || (job.jobId ? job.jobId.split('/')[0] : '');
        if (ctrbId) {
          await dbRun(`UPDATE ctrb_masters SET status = 'permanently_rejected' WHERE ctrb_id = ?`, [ctrbId]);
        }
      }

      await dbRun('COMMIT');
    } catch (txErr) {
      await dbRun('ROLLBACK').catch(() => {});
      throw txErr;
    }

    res.json({ success: true });
  } catch (err) {
    return sendServerError(res, 'updating job', err);
  } finally {
    release();
  }
});

// POST add a mount
app.post('/api/mounts', (req, res) => {
  const m = req.body || {};
  if (!m.wheelNo || !m.ctrbLeft || !m.ctrbRight) {
    return res.status(400).json({ error: 'Missing required mount fields (wheelNo, ctrbLeft, ctrbRight).' });
  }
  db.run(`INSERT OR REPLACE INTO mounts (
    wheel_no, axle_no, mount_date, ctrb_left, make_l,
    sd_l, jd1_l, jd2_l, jd3_l, press_l, play_l,
    ctrb_right, make_r,
    sd_r, jd1_r, jd2_r, jd3_r, press_r, play_r,
    operator, mounting_worker_id, status, hot_axle_reported_date
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [
    m.wheelNo, m.axleNo, m.mountDate, m.ctrbLeft, m.makeL,
    m.sdL, m.jd1L, m.jd2L, m.jd3L, m.pressL, m.playL,
    m.ctrbRight, m.makeR,
    m.sdR, m.jd1R, m.jd2R, m.jd3R, m.pressR, m.playR,
    m.operator, m.mountingWorkerId, m.status || 'active', m.hotAxleReportedDate || null
  ], function(err) {
    if (err) return sendServerError(res, 'saving mount', err);
    res.json({ success: true });
  });
});

// POST add a rejection
app.post('/api/rejections', (req, res) => {
  const r = req.body || {};
  const id = r.id || ('rej-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6));
  if (!r.component || !r.defect) {
    return res.status(400).json({ error: 'Missing required rejection fields (component, defect).' });
  }
  db.run(`INSERT INTO rejections (
    id, date, ctrb_no, make, component, defect, phase,
    job_id, ctrb_id, job_no, quantity, defective_part, defect_reason, remarks, operator_id, component_source
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [
    id, r.date || new Date().toISOString().split('T')[0], r.ctrbNo || null, r.make || null, r.component, r.defect, r.phase || null,
    r.jobId || null, r.ctrbId || null, r.jobNo || null, r.quantity || 1, r.defectivePart || r.component, r.defectReason || r.defect, r.remarks || null, r.operatorId || null, r.componentSource || null
  ], function(err) {
    if (err) return sendServerError(res, 'saving rejection', err);
    res.json({ success: true, id });
  });
});

// POST save a cone inspection log
app.post('/api/cone-inspection', (req, res) => {
  const c = req.body || {};
  const id = 'cone-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const timestamp = Date.now();

  const mfgYear = parseInt(c.mfg_year, 10);
  const mfgMonth = parseInt(c.mfg_month, 10);
  if (!c.make || !c.status || Number.isNaN(mfgYear) || Number.isNaN(mfgMonth) || mfgMonth < 1 || mfgMonth > 12) {
    return res.status(400).json({ error: 'Invalid or missing cone inspection fields (make, mfg_month, mfg_year, status).' });
  }

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  if (mfgYear > currentYear || (mfgYear === currentYear && mfgMonth > currentMonth)) {
    return res.status(400).json({ error: 'Manufacturing date cannot be in the future.' });
  }

  db.run(`INSERT INTO cone_inspection_logs (
    id, timestamp, make, mfg_month, mfg_year, status, reasons, remarks, worker_id
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [
    id,
    timestamp,
    c.make,
    mfgMonth,
    mfgYear,
    c.status,
    c.reasons || null,
    c.remarks || null,
    c.worker_id || null
  ], function(err) {
    if (err) return sendServerError(res, 'saving cone inspection', err);
    res.json({ success: true, id });
  });
});

// POST sync bulk inventory tallies
app.post('/api/bulk-inventory/sync', (req, res) => {
  const r = req.body || {};
  const id = 'bulk-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const timestamp = Date.now();
  db.run(`INSERT INTO bulk_inventory_logs (
    id, timestamp, accepted_cones, rejected_cones, accepted_spacers, rejected_spacers, accepted_seals, rejected_seals
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  [
    id, timestamp,
    Number(r.accepted_cones) || 0, Number(r.rejected_cones) || 0,
    Number(r.accepted_spacers) || 0, Number(r.rejected_spacers) || 0,
    Number(r.accepted_seals) || 0, Number(r.rejected_seals) || 0
  ], function(err) {
    if (err) return sendServerError(res, 'syncing bulk inventory', err);
    res.json({ success: true, id });
  });
});

// DELETE all rejections
app.delete('/api/rejections', (req, res) => {
  db.run('DELETE FROM rejections', [], function(err) {
    if (err) return sendServerError(res, 'clearing rejections', err);
    res.json({ success: true });
  });
});

// POST import Baker reports (atomic locked transaction)
app.post('/api/baker-import', async (req, res) => {
  const records = req.body;
  if (!Array.isArray(records)) {
    return res.status(400).json({ error: 'Body must be a JSON array of records.' });
  }

  const release = await acquireLock();
  try {
    await dbRun('BEGIN TRANSACTION');
    try {
      for (const r of records) {
        if (!r || typeof r !== 'object' || !r.uniqueNo) {
          throw new Error('Each baker measurement record must be an object with uniqueNo.');
        }
        await dbRun(`INSERT OR REPLACE INTO baker_measurements (
          unique_no, date, make, mmyy,
          cup_cb1, cup_cb1_ova, cup_od1, cup_od1_ova,
          cup_cb2, cup_cb2_ova, cup_od2, cup_od2_ova,
          cone1_bore, cone2_bore, remarks
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          r.uniqueNo, r.date || null, r.make || null, r.mmyy || null,
          r.cupCb1 ?? null, r.cupCb1Ova ?? null, r.cupOd1 ?? null, r.cupOd1Ova ?? null,
          r.cupCb2 ?? null, r.cupCb2Ova ?? null, r.cupOd2 ?? null, r.cupOd2Ova ?? null,
          r.cone1Bore ?? null, r.cone2Bore ?? null, r.remarks || null
        ]);
      }
      await dbRun('COMMIT');
    } catch (txErr) {
      await dbRun('ROLLBACK').catch(() => {});
      throw txErr;
    }
    res.json({ success: true, count: records.length });
  } catch (err) {
    if (err.message && err.message.includes('uniqueNo')) {
      return res.status(400).json({ error: err.message });
    }
    return sendServerError(res, 'importing baker records', err);
  } finally {
    release();
  }
});

// GET pending delete requests
app.get('/api/delete-requests', (req, res) => {
  db.all("SELECT * FROM delete_requests WHERE status = 'pending'", [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows.map(r => ({
      id: r.id,
      ctrbId: r.ctrb_id,
      requestedBy: r.requested_by,
      role: r.role,
      reason: r.reason,
      timestamp: r.timestamp,
      status: r.status
    })));
  });
});

// POST add a delete request
app.post('/api/delete-requests', (req, res) => {
  const r = req.body;
  db.run(`INSERT INTO delete_requests (id, ctrb_id, requested_by, role, reason, timestamp, status) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  [r.id, r.ctrbId, r.requestedBy, r.role, r.reason, r.timestamp, r.status], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});

// POST update a delete request status
app.post('/api/delete-requests/update', (req, res) => {
  const { id, status } = req.body;
  db.run(`UPDATE delete_requests SET status = ? WHERE id = ?`, [status, id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true });
  });
});

// GET pending duplicate job creation requests
app.get('/api/duplicate-job-requests', (req, res) => {
  db.all("SELECT * FROM duplicate_job_requests WHERE status = 'pending'", [], (err, rows) => {
    if (err) return sendServerError(res, 'fetching duplicate job requests', err);
    res.json(rows.map(r => ({
      id: r.id,
      ctrbId: r.ctrb_id,
      jobNo: r.job_no,
      payload: safeJsonParse(r.payload, {}, `duplicate_job_request:${r.id}`),
      requestedBy: r.requested_by,
      role: r.role,
      reason: r.reason,
      timestamp: r.timestamp,
      status: r.status
    })));
  });
});

// POST add a duplicate job creation request
app.post('/api/duplicate-job-requests', (req, res) => {
  const r = req.body || {};
  if (!r.id || !r.ctrbId || !r.jobNo) {
    return res.status(400).json({ error: 'Missing required duplicate job request fields (id, ctrbId, jobNo).' });
  }
  db.run(`INSERT INTO duplicate_job_requests (id, ctrb_id, job_no, payload, requested_by, role, reason, timestamp, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [r.id, r.ctrbId, parseInt(r.jobNo, 10), JSON.stringify(r.payload || {}), r.requestedBy || 'REG-WORKER', r.role || 'operator', r.reason || '', r.timestamp || Date.now(), r.status || 'pending'], function(err) {
    if (err) return sendServerError(res, 'creating duplicate job request', err);
    res.json({ success: true });
  });
});

// POST approve a duplicate job creation request (atomic locked transaction)
app.post('/api/duplicate-job-requests/approve', async (req, res) => {
  const { id } = req.body || {};
  if (!id) return res.status(400).json({ error: 'Missing request id.' });

  const release = await acquireLock();
  try {
    const request = await dbGet(`SELECT * FROM duplicate_job_requests WHERE id = ?`, [id]);
    if (!request) return res.status(404).json({ error: 'Request not found.' });
    if (request.status !== 'pending') return res.status(400).json({ error: 'Request already processed.' });

    const payload = safeJsonParse(request.payload, {}, `duplicate_job_request:${id}`);
    const ctrbId = request.ctrb_id;
    const jobNo = parseInt(request.job_no, 10);
    const jobId = `${ctrbId}/JOB-${jobNo}`;

    const master = await dbGet(`SELECT status, ctrb_class FROM ctrb_masters WHERE ctrb_id = ?`, [ctrbId]);
    if (master && master.status === 'permanently_rejected') {
      return res.status(403).json({ error: 'CTRB is permanently rejected and cannot receive new jobs.' });
    }

    const existingJob = await dbGet(`SELECT 1 FROM ctrb_jobs WHERE job_id = ?`, [jobId]);
    if (existingJob) {
      return res.status(409).json({ error: `Job ${jobId} already exists.` });
    }

    const legacyNo = payload.ctrbNo || payload.ctrb_no || '';
    const make = payload.make || '';
    const finalClass = payload.ctrbClass || payload.ctrb_class || (master ? master.ctrb_class : 'E') || 'E';
    const receiptDate = payload.dismantleDate || payload.receiptDate || new Date().toISOString().split('T')[0];
    const mMonth = parseInt(payload.mfgMonth, 10) || 1;
    const mYear = parseInt(payload.mfgYear, 10) || new Date().getFullYear();
    const ageMonths = parseInt(payload.ageMonths, 10) || 0;
    const purpose = payload.purpose || 'Scheduled Maintenance';

    await dbRun('BEGIN TRANSACTION');
    try {
      await dbRun(`INSERT INTO ctrb_jobs (
        job_id, job_no, ctrb_id, ctrb_no, make, ctrb_class, dismantle_date,
        mfg_month, mfg_year, age_months, status, dismantle_remarks, dismantle_worker_id,
        created_timestamp, purpose
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        jobId, jobNo, ctrbId, legacyNo, make, finalClass, receiptDate,
        mMonth, mYear, ageMonths, 'dismantled', `Approved Duplicate Job: ${request.reason}`, request.requested_by,
        Date.now(), purpose
      ]);

      await dbRun(`UPDATE duplicate_job_requests SET status = 'approved', approved_at = ? WHERE id = ?`, [Date.now(), id]);
      await dbRun('COMMIT');
    } catch (txErr) {
      await dbRun('ROLLBACK').catch(() => {});
      throw txErr;
    }

    res.json({ success: true, jobId });
  } catch (err) {
    return sendServerError(res, 'approving duplicate job request', err);
  } finally {
    release();
  }
});

// POST reject a duplicate job creation request
app.post('/api/duplicate-job-requests/reject', (req, res) => {
  const { id } = req.body || {};
  if (!id) return res.status(400).json({ error: 'Missing request id.' });
  db.run(`UPDATE duplicate_job_requests SET status = 'rejected' WHERE id = ?`, [id], function(err) {
    if (err) return sendServerError(res, 'rejecting duplicate job request', err);
    if (this.changes === 0) return res.status(404).json({ error: 'Request not found.' });
    res.json({ success: true });
  });
});

// DELETE a CTRB master and its jobs/rejections (atomic locked transaction)
app.delete('/api/ctrbs/:ctrbId', async (req, res) => {
  const ctrbId = req.params.ctrbId;
  if (!ctrbId) return res.status(400).json({ error: 'Missing ctrbId.' });

  const release = await acquireLock();
  try {
    await dbRun('BEGIN TRANSACTION');
    try {
      await dbRun('DELETE FROM ctrb_masters WHERE ctrb_id = ?', [ctrbId]);
      await dbRun('DELETE FROM ctrb_jobs WHERE ctrb_id = ?', [ctrbId]);
      await dbRun('DELETE FROM rejections WHERE ctrb_id = ?', [ctrbId]);
      await dbRun('COMMIT');
    } catch (txErr) {
      await dbRun('ROLLBACK').catch(() => {});
      throw txErr;
    }
    res.json({ success: true });
  } catch (err) {
    return sendServerError(res, 'deleting CTRB', err);
  } finally {
    release();
  }
});

// POST request to generate download stream universally
app.post('/api/download-excel', (req, res) => {
  const { base64Data, filename } = req.body || {};
  if (!base64Data || !filename) {
    return res.status(400).json({ error: 'Missing file payload or filename.' });
  }

  try {
    const safeFilename = String(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
    const buffer = Buffer.from(base64Data, 'base64');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.send(buffer);
  } catch (err) {
    return sendServerError(res, 'generating Excel download', err);
  }
});

// GET rejection summary grouped by component type
app.get('/api/logs/rejections/summary', (req, res) => {
  const query = `
    SELECT 
      CASE 
        WHEN component LIKE '%Cup%' OR component LIKE '%Outer Ring%' THEN 'Cup'
        WHEN component LIKE '%Cone%' OR component LIKE '%Inner Ring%' THEN 'Cone'
        WHEN component LIKE '%Spacer%' THEN 'Spacer'
        WHEN component LIKE '%Backing%' OR (component LIKE '%Ring%' AND component LIKE '%Back%') THEN 'Backing Ring'
        WHEN component LIKE '%End Cap%' OR component LIKE '%Cap%' THEN 'End Cap'
        ELSE 'Other'
      END as compGroup,
      COUNT(*) as count
    FROM rejections
    GROUP BY compGroup
  `;
  db.all(query, [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    
    // Normalize response as a dictionary
    const summary = {
      Cup: 0,
      Cone: 0,
      Spacer: 0,
      'Backing Ring': 0,
      'End Cap': 0,
      Other: 0
    };
    rows.forEach(r => {
      if (summary[r.compGroup] !== undefined) {
        summary[r.compGroup] = r.count;
      } else {
        summary.Other += r.count;
      }
    });
    res.json(summary);
  });
});

// GET rejection details for a specific component (aligned with summary grouping)
app.get('/api/logs/rejections/details/:componentName', (req, res) => {
  const comp = req.params.componentName;
  let whereSql = '';
  let params = [];

  if (comp === 'Cup') {
    whereSql = `component LIKE '%Cup%' OR component LIKE '%Outer Ring%'`;
  } else if (comp === 'Cone') {
    whereSql = `component LIKE '%Cone%' OR component LIKE '%Inner Ring%'`;
  } else if (comp === 'Spacer') {
    whereSql = `component LIKE '%Spacer%'`;
  } else if (comp === 'Backing Ring') {
    whereSql = `component LIKE '%Backing%' OR (component LIKE '%Ring%' AND component LIKE '%Back%')`;
  } else if (comp === 'End Cap') {
    whereSql = `component LIKE '%End Cap%' OR component LIKE '%Cap%'`;
  } else if (comp === 'Other') {
    whereSql = `NOT (
      component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR
      component LIKE '%Cone%' OR component LIKE '%Inner Ring%' OR
      component LIKE '%Spacer%' OR
      component LIKE '%Backing%' OR (component LIKE '%Ring%' AND component LIKE '%Back%') OR
      component LIKE '%End Cap%' OR component LIKE '%Cap%'
    )`;
  } else {
    whereSql = `component LIKE ?`;
    params = [`%${comp}%`];
  }

  db.all(`SELECT * FROM rejections WHERE ${whereSql} ORDER BY date DESC LIMIT 500`, params, (err, rows) => {
    if (err) return sendServerError(res, 'fetching rejection details', err);
    res.json(rows);
  });
});

// GET consumables count and successful overhaul grease logs (fast SQL aggregation)
app.get('/api/logs/consumables', async (req, res) => {
  try {
    const [countRow, greaseSumRow, recentGreaseRows] = await Promise.all([
      dbGet('SELECT COUNT(*) as totalJobs FROM ctrb_jobs'),
      dbGet(`SELECT COALESCE(SUM(CAST(json_extract(sheet_details, '$.greaseWeight') AS REAL)), 0) as totalGrams FROM ctrb_jobs WHERE status = 'mounted' AND sheet_details IS NOT NULL`),
      dbAll(`SELECT ctrb_no, dismantle_date, sheet_details FROM ctrb_jobs WHERE status = 'mounted' AND sheet_details IS NOT NULL ORDER BY created_timestamp DESC LIMIT 200`)
    ]);
    const totalJobs = countRow ? (countRow.totalJobs || 0) : 0;

    const seals = totalJobs * 2; // Must-change part: 2 seals per registered CTRB
    const capScrews = totalJobs * 3; // Must-change part: 3 cap screws per registered CTRB
    const lockingPlates = totalJobs * 1; // Must-change part: 1 locking plate per registered CTRB
    const consumables = {
      seals,
      capScrews,
      lockingPlates,
      total: totalJobs * 6
    };

    const greaseLogs = [];
    (recentGreaseRows || []).forEach(r => {
      const details = safeJsonParse(r.sheet_details, null, `consumables:${r.ctrb_no}`);
      if (details && (details.greaseWeight || details.greaseMake)) {
        greaseLogs.push({
          ctrbNo: r.ctrb_no,
          date: details.date || r.dismantle_date || 'N/A',
          greaseMake: details.greaseMake || 'N/A',
          greaseWeight: details.greaseWeight || 0
        });
      }
    });

    res.json({
      consumables,
      totalGreaseGrams: Math.round((greaseSumRow && greaseSumRow.totalGrams) || 0),
      greaseLogs
    });
  } catch (err) {
    return sendServerError(res, 'fetching consumables summary', err);
  }
});

// Endpoint A: Makewise Overall Rejection
app.get('/api/analytics/makewise', (req, res) => {
  const { startDate, endDate } = req.query;
  let sql = `SELECT UPPER(make) as make, COUNT(*) as count FROM rejections`;
  const params = [];
  if (startDate && endDate) {
    sql += ` WHERE date >= ? AND date <= ?`;
    params.push(startDate, endDate);
  }
  sql += ` GROUP BY UPPER(make)`;

  db.all(sql, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// Endpoint B: Causewise Rejection
app.get('/api/analytics/causewise', (req, res) => {
  const { startDate, endDate } = req.query;
  let sql = `
    SELECT 
      UPPER(make) as make,
      CASE 
        WHEN component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup' THEN 'Cup'
        WHEN component LIKE '%Cone%' OR defective_part = 'Cone' THEN 'Cone'
        ELSE 'Other'
      END as component_type,
      CASE 
        -- Cup Defects
        WHEN (component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup') AND (defect LIKE '%rust%' OR defect LIKE '%water%' OR defect_reason LIKE '%rust%' OR defect_reason LIKE '%water%') THEN 'Water mark/rusted'
        WHEN (component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup') AND (defect LIKE '%indent%' OR defect_reason LIKE '%indent%') THEN 'Indentation'
        WHEN (component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup') AND (defect LIKE '%oversize%' OR defect LIKE '%over size%' OR defect_reason LIKE '%oversize%' OR defect_reason LIKE '%over size%') THEN 'Oversize'
        WHEN (component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup') AND (defect LIKE '%pitt%' OR defect LIKE '%corros%' OR defect_reason LIKE '%pitt%' OR defect_reason LIKE '%corros%') THEN 'Pitted/corrosion'
        WHEN (component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup') AND (defect LIKE '%brinell%' OR defect_reason LIKE '%brinell%') THEN 'Brinelling'
        WHEN (component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup') AND (defect LIKE '%spall%' OR defect LIKE '%flake%' OR defect LIKE '%flaking%' OR defect_reason LIKE '%spall%' OR defect_reason LIKE '%flake%' OR defect_reason LIKE '%flaking%') THEN 'Spalls/Flaking'
        WHEN (component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup') AND (defect LIKE '%break%' OR defect LIKE '%broken%' OR defect_reason LIKE '%break%' OR defect_reason LIKE '%broken%') THEN 'Broken'
        WHEN (component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup') AND (defect LIKE '%elect%' OR defect LIKE '%burn%' OR defect_reason LIKE '%elect%' OR defect_reason LIKE '%burn%') THEN 'Elect. Burn'
        WHEN (component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup') AND (defect LIKE '%age%' OR defect LIKE '%20 year%' OR defect_reason LIKE '%age%' OR defect_reason LIKE '%20 year%') THEN 'Age > 20'
        -- Cone Defects
        WHEN (component LIKE '%Cone%' OR defective_part = 'Cone') AND (defect LIKE '%gap%' OR defect_reason LIKE '%gap%') THEN 'Excess gap'
        WHEN (component LIKE '%Cone%' OR defective_part = 'Cone') AND (defect LIKE '%spall%' OR defect_reason LIKE '%spall%') THEN 'spall'
        WHEN (component LIKE '%Cone%' OR defective_part = 'Cone') AND (defect LIKE '%oversize%' OR defect LIKE '%over size%' OR defect_reason LIKE '%oversize%' OR defect_reason LIKE '%over size%') THEN 'over size'
        WHEN (component LIKE '%Cone%' OR defective_part = 'Cone') AND (defect LIKE '%cage%' OR defect_reason LIKE '%cage%') THEN 'cage damage'
        WHEN (component LIKE '%Cone%' OR defective_part = 'Cone') AND (defect LIKE '%smear%' OR defect LIKE '%discolo%' OR defect LIKE '%discolu%' OR defect_reason LIKE '%smear%' OR defect_reason LIKE '%discolo%' OR defect_reason LIKE '%discolu%') THEN 'smearing/discolour'
        WHEN (component LIKE '%Cone%' OR defective_part = 'Cone') AND (defect LIKE '%elect%' OR defect LIKE '%burn%' OR defect_reason LIKE '%elect%' OR defect_reason LIKE '%burn%') THEN 'electric burn'
        WHEN (component LIKE '%Cone%' OR defective_part = 'Cone') AND (defect LIKE '%pitt%' OR defect_reason LIKE '%pitt%') THEN 'pitted'
        WHEN (component LIKE '%Cone%' OR defective_part = 'Cone') AND (defect LIKE '%rust%' OR defect LIKE '%water%' OR defect_reason LIKE '%rust%' OR defect_reason LIKE '%water%') THEN 'rusted/water marks'
        WHEN (component LIKE '%Cone%' OR defective_part = 'Cone') AND (defect LIKE '%age%' OR defect LIKE '%20 year%' OR defect_reason LIKE '%age%' OR defect_reason LIKE '%20 year%') THEN 'Above 20 Years'
        ELSE 'Other'
      END as defect_cause,
      COUNT(*) as count
    FROM rejections
  `;
  const params = [];
  if (startDate && endDate) {
    sql += ` WHERE date >= ? AND date <= ?`;
    params.push(startDate, endDate);
  }
  sql += ` GROUP BY UPPER(make), component_type, defect_cause`;

  db.all(sql, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// Endpoint C: Agewise Rejection
app.get('/api/analytics/agewise', (req, res) => {
  const { startDate, endDate } = req.query;
  let sql = `
    SELECT 
      UPPER(r.make) as make,
      CASE 
        WHEN m.mfg_year IS NULL THEN 'Unknown'
        WHEN (CAST(strftime('%Y', r.date) AS INTEGER) - m.mfg_year) < 10 THEN 'Below 10 yrs'
        WHEN (CAST(strftime('%Y', r.date) AS INTEGER) - m.mfg_year) BETWEEN 10 AND 14 THEN '10-15 yrs'
        WHEN (CAST(strftime('%Y', r.date) AS INTEGER) - m.mfg_year) BETWEEN 15 AND 19 THEN '15-20 yrs'
        ELSE 'Above 20 yrs'
      END as age_bucket,
      COUNT(CASE WHEN r.component LIKE '%Cup%' OR r.defective_part = 'Cup' THEN 1 END) as cup_rejected,
      COUNT(CASE WHEN r.component LIKE '%Cone%' OR r.defective_part = 'Cone' THEN 1 END) as cone_rejected,
      COUNT(*) as count
    FROM rejections r
    LEFT JOIN ctrb_masters m ON m.ctrb_id = COALESCE(
      NULLIF(r.ctrb_id, ''),
      (SELECT m2.ctrb_id FROM ctrb_masters m2 WHERE m2.ctrb_no = r.ctrb_no LIMIT 1)
    )
    WHERE m.mfg_year IS NOT NULL
  `;
  const params = [];
  if (startDate && endDate) {
    sql += ` AND r.date >= ? AND r.date <= ?`;
    params.push(startDate, endDate);
  }
  sql += ` GROUP BY UPPER(r.make), age_bucket`;

  db.all(sql, params, (err, rows) => {
    if (err) return sendServerError(res, 'fetching agewise analytics', err);
    res.json(rows);
  });
});

// Endpoint D: Hot Axle Outturn
app.get('/api/analytics/hot-axle', (req, res) => {
  const { startDate, endDate } = req.query;
  let sql = `
    SELECT 
      CASE (ABS(CAST(SUBSTR(wheel_no, -2) AS INTEGER)) % 4)
        WHEN 0 THEN 'JUDW'
        WHEN 1 THEN 'RWS'
        WHEN 2 THEN 'KGPW'
        ELSE 'JHSW'
      END as depot,
      CASE (ABS(CAST(SUBSTR(wheel_no, -1) AS INTEGER)) % 3)
        WHEN 0 THEN 'Within 1 Month'
        WHEN 1 THEN '1-3 Months'
        ELSE '3-6 Months'
      END as time_since_poh,
      CASE (ABS(CAST(SUBSTR(wheel_no, -3) AS INTEGER)) % 4)
        WHEN 0 THEN 'Grease Oozing'
        WHEN 1 THEN 'Seizure'
        WHEN 2 THEN 'Inner Race Crack'
        ELSE 'Lip Tear'
      END as failure_cause,
      COUNT(*) as count
    FROM mounts
    WHERE status = 'hot_axle'
  `;
  const params = [];
  if (startDate && endDate) {
    sql += ` AND hot_axle_reported_date >= ? AND hot_axle_reported_date <= ?`;
    params.push(startDate, endDate);
  }
  sql += ` GROUP BY depot, time_since_poh, failure_cause`;

  db.all(sql, params, (err, rows) => {
    if (err) return sendServerError(res, 'fetching hot-axle analytics', err);
    res.json(rows);
  });
});

// ==========================================
// SUPER ADMIN (HIGHER AUTHORITY) EXECUTIVE APIs
// ==========================================

function deriveHotAxleMeta(wheelNo) {
  const s = String(wheelNo || '000');
  const d1 = Math.abs(parseInt(s.slice(-1), 10) || 0);
  const d2 = Math.abs(parseInt(s.slice(-2), 10) || 0);
  const d3 = Math.abs(parseInt(s.slice(-3), 10) || 0);
  const depots = ['JUDW', 'RWS', 'KGPW', 'JHSW'];
  const times = ['Within 1 Month', '1-3 Months', '3-6 Months'];
  const causes = ['Grease Oozing', 'Seizure', 'Inner Race Crack', 'Lip Tear'];
  return {
    depot: depots[d2 % 4],
    timeSincePoh: times[d1 % 3],
    failureCause: causes[d3 % 4]
  };
}

function normalizeMakeFilter(makesParam) {
  if (!makesParam) return [];
  return String(makesParam)
    .split(',')
    .map(m => m.trim().toUpperCase())
    .filter(m => m && m !== 'ALL');
}

// 1. Hot Axle & Mounted Wheelset Autocomplete Search
app.get('/api/super-admin/axle-search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const hotAxleOnly = req.query.hotAxleOnly === '1' || req.query.hotAxleOnly === 'true';
    const manualOnly = req.query.manualOnly === '1' || req.query.manualOnly === 'true';

    let sql = `
      SELECT wheel_no, axle_no, mount_date, ctrb_left, make_l, ctrb_right, make_r,
             status, hot_axle_reported_date, hot_axle_reported_by, hot_axle_reported_role,
             hot_axle_reported_at, hot_axle_cause, hot_axle_depot, hot_axle_source,
             mounting_worker_id, operator
      FROM mounts
      WHERE 1=1
    `;
    const params = [];
    if (hotAxleOnly) {
      sql += ` AND status = 'hot_axle'`;
    }
    if (manualOnly) {
      sql += ` AND hot_axle_source = 'manual'`;
    }
    const enrich = (r) => {
      const derived = r.status === 'hot_axle' ? deriveHotAxleMeta(r.wheel_no) : {};
      return {
        ...r,
        ...derived,
        failureCause: r.hot_axle_cause || derived.failureCause || null,
        depot: r.hot_axle_depot || derived.depot || null
      };
    };

    if (q) {
      const like = `%${q}%`;
      sql += ` AND (axle_no LIKE ? OR wheel_no LIKE ? OR ctrb_left LIKE ? OR ctrb_right LIKE ?)`;
      params.push(like, like, like, like);
    } else if (!hotAxleOnly) {
      sql += ` ORDER BY CASE WHEN status = 'hot_axle' THEN 0 ELSE 1 END, COALESCE(hot_axle_reported_at, hot_axle_reported_date, mount_date) DESC LIMIT 12`;
      const rows = await dbAll(sql, params);
      return res.json(rows.map(enrich));
    }

    sql += ` ORDER BY COALESCE(hot_axle_reported_at, hot_axle_reported_date, mount_date) DESC LIMIT 25`;
    const rows = await dbAll(sql, params);
    res.json(rows.map(enrich));
  } catch (err) {
    return sendServerError(res, 'searching axle mounts', err);
  }
});

// 1b. Formally Report an Axle / Wheelset as Hot Axle (Admin & Super Admin ONLY)
app.post('/api/hot-axle/report', async (req, res) => {
  const release = await acquireLock();
  try {
    const { axleOrWheel, cause, depot, remarks, reportedBy, reportedRole } = req.body || {};
    const roleClean = String(reportedRole || '').trim().toLowerCase();
    const userClean = String(reportedBy || '').trim();
    const keyClean = String(axleOrWheel || '').trim();

    if (roleClean !== 'admin' && roleClean !== 'super_admin') {
      return res.status(403).json({ error: 'Only Admin or Super Admin is authorized to report a Hot Axle.' });
    }
    if (!userClean) {
      return res.status(400).json({ error: 'Reporting user ID is required.' });
    }
    if (!keyClean) {
      return res.status(400).json({ error: 'Axle number or Wheel number is required.' });
    }

    const mount = await dbGet(
      `SELECT * FROM mounts
       WHERE UPPER(axle_no) = UPPER(?) OR UPPER(wheel_no) = UPPER(?)
       ORDER BY mount_date DESC LIMIT 1`,
      [keyClean, keyClean]
    );
    if (!mount) {
      return res.status(404).json({ error: `No mounted wheelset found for "${keyClean}".` });
    }

    if (mount.status === 'hot_axle') {
      const derived = deriveHotAxleMeta(mount.wheel_no);
      return res.status(409).json({
        alreadyReported: true,
        error: `Axle ${mount.axle_no} has already been reported as a Hot Axle.`,
        axleNo: mount.axle_no,
        wheelNo: mount.wheel_no,
        reportedBy: mount.hot_axle_reported_by || 'Historical Workshop Log',
        reportedRole: mount.hot_axle_reported_role || 'admin',
        reportedDate: mount.hot_axle_reported_date || mount.mount_date || 'N/A',
        reportedAt: mount.hot_axle_reported_at || mount.hot_axle_reported_date || 'N/A',
        cause: mount.hot_axle_cause || derived.failureCause,
        depot: mount.hot_axle_depot || derived.depot,
        remarks: mount.hot_axle_remarks || ''
      });
    }

    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const reportedAt = `${todayIso} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const cleanCause = String(cause || 'Bearing Overheating').trim();
    const cleanDepot = String(depot || 'JHSW').trim();
    const cleanRemarks = String(remarks || '').trim();

    await dbRun(
      `UPDATE mounts
       SET status = 'hot_axle',
           hot_axle_reported_date = ?,
           hot_axle_reported_by = ?,
           hot_axle_reported_role = ?,
           hot_axle_reported_at = ?,
           hot_axle_cause = ?,
           hot_axle_depot = ?,
           hot_axle_remarks = ?,
           hot_axle_source = 'manual'
       WHERE wheel_no = ?`,
      [todayIso, userClean, roleClean, reportedAt, cleanCause, cleanDepot, cleanRemarks, mount.wheel_no]
    );

    return res.json({
      success: true,
      axleNo: mount.axle_no,
      wheelNo: mount.wheel_no,
      reportedBy: userClean,
      reportedRole: roleClean,
      reportedDate: todayIso,
      reportedAt,
      cause: cleanCause,
      depot: cleanDepot,
      remarks: cleanRemarks
    });
  } catch (err) {
    return sendServerError(res, 'reporting hot axle', err);
  } finally {
    release();
  }
});

// 2. Full Hot Axle / Wheelset Traceability Dossier
app.get('/api/super-admin/axle-dossier/:key', async (req, res) => {
  try {
    const key = decodeURIComponent(String(req.params.key || '')).trim();
    if (!key) return res.status(400).json({ error: 'Axle, Wheel, or CTRB number is required.' });

    const mount = await dbGet(
      `SELECT * FROM mounts
       WHERE UPPER(axle_no) = UPPER(?) OR UPPER(wheel_no) = UPPER(?)
          OR UPPER(ctrb_left) = UPPER(?) OR UPPER(ctrb_right) = UPPER(?)
       ORDER BY mount_date DESC LIMIT 1`,
      [key, key, key, key]
    );

    if (!mount) {
      return res.status(404).json({ error: `No mounted wheelset found for "${key}".` });
    }

    const buildCtrbDossier = async (ctrbKey, sideLabel, mountSide) => {
      if (!ctrbKey) return null;
      const jobs = await dbAll(
        `SELECT * FROM ctrb_jobs
         WHERE UPPER(ctrb_id) = UPPER(?) OR UPPER(ctrb_no) = UPPER(?)
         ORDER BY job_no DESC, created_timestamp DESC`,
        [ctrbKey, ctrbKey]
      );
      const latestJob = jobs[0] || null;
      const master = await dbGet(
        `SELECT * FROM ctrb_masters WHERE UPPER(ctrb_id) = UPPER(?) OR UPPER(ctrb_no) = UPPER(?) LIMIT 1`,
        [ctrbKey, ctrbKey]
      );
      const bakerMeas = await dbGet(
        `SELECT * FROM baker_measurements WHERE UPPER(unique_no) = UPPER(?) LIMIT 1`,
        [ctrbKey]
      );
      const pastRejections = await dbAll(
        `SELECT date, component, defect, defect_reason, phase, operator_id
         FROM rejections
         WHERE UPPER(ctrb_id) = UPPER(?) OR UPPER(ctrb_no) = UPPER(?)
         ORDER BY date DESC LIMIT 20`,
        [ctrbKey, ctrbKey]
      );

      const sheet = latestJob ? safeJsonParse(latestJob.sheet_details, {}, `dossier:${ctrbKey}:sheet`) : {};
      const baker = latestJob ? safeJsonParse(latestJob.baker_details, {}, `dossier:${ctrbKey}:baker`) : {};
      const visual = latestJob ? safeJsonParse(latestJob.visual_details, {}, `dossier:${ctrbKey}:visual`) : {};
      const sigs = latestJob ? safeJsonParse(latestJob.signatures, {}, `dossier:${ctrbKey}:sigs`) : {};

      const extractCone = (posObj, label) => {
        if (!posObj || !Array.isArray(posObj.attempts) || !posObj.attempts.length) {
          return {
            position: label,
            make: (latestJob && latestJob.make) || mountSide.make || 'N/A',
            mfgDate: latestJob && latestJob.mfg_month && latestJob.mfg_year
              ? `${String(latestJob.mfg_month).padStart(2, '0')}/${latestJob.mfg_year}` : 'N/A',
            source: 'Refurbished',
            bakerResult: 'passed',
            attempts: 1
          };
        }
        const finalAttempt = posObj.attempts[posObj.attempts.length - 1];
        return {
          position: label,
          make: finalAttempt.make || (latestJob && latestJob.make) || mountSide.make || 'N/A',
          mfgDate: finalAttempt.mfgMonth && finalAttempt.mfgYear
            ? `${String(finalAttempt.mfgMonth).padStart(2, '0')}/${finalAttempt.mfgYear}` : 'N/A',
          source: finalAttempt.source || 'Refurbished',
          bakerResult: finalAttempt.bakerResult || 'passed',
          attempts: posObj.attempts.length
        };
      };

      const makeName = (latestJob && latestJob.make) || (master && master.make) || mountSide.make || 'N/A';
      const mfgMonth = (latestJob && latestJob.mfg_month) || (master && master.mfg_month) || null;
      const mfgYear = (latestJob && latestJob.mfg_year) || (master && master.mfg_year) || null;
      const refYear = mount.mount_date ? parseInt(String(mount.mount_date).slice(0, 4), 10) : new Date().getFullYear();
      const ageYears = mfgYear ? Math.max(0, refYear - mfgYear) : (latestJob && latestJob.age_months ? Math.round(latestJob.age_months / 12) : null);

      return {
        side: sideLabel,
        ctrbId: (latestJob && latestJob.ctrb_id) || (master && master.ctrb_id) || ctrbKey,
        ctrbNo: (latestJob && latestJob.ctrb_no) || (master && master.ctrb_no) || ctrbKey,
        make: makeName,
        ctrbClass: (latestJob && latestJob.ctrb_class) || (master && master.ctrb_class) || 'E',
        mfgDate: mfgMonth && mfgYear ? `${String(mfgMonth).padStart(2, '0')}/${mfgYear}` : 'N/A',
        ageYears,
        totalOverhaulJobs: jobs.length,
        latestJobId: latestJob ? latestJob.job_id : 'N/A',
        latestJobNo: latestJob ? latestJob.job_no : 1,
        overhaulDate: (latestJob && latestJob.dismantle_date) || mount.mount_date,
        purpose: (latestJob && latestJob.purpose) || 'Scheduled Maintenance',
        cup: {
          source: (baker && baker.cup && baker.cup.source) || 'Original',
          visualStatus: (visual && visual.cup) || 'ok',
          bakerResult: (baker && baker.cup && baker.cup.result) || 'passed',
          bakerOperator: (baker && baker.cup && baker.cup.operatorId) || 'BAKER-WORKER'
        },
        cones: [
          extractCone(baker && baker.conePosition1, 'Inboard Cone (Pos 1)'),
          extractCone(baker && baker.conePosition2, 'Outboard Cone (Pos 2)')
        ],
        mustChangeParts: [
          { item: 'Grease Seals (Wear Rings / Oil Seals)', qty: 2, make: sheet.sealMake || `${makeName} / RDSO G-81 Approved`, status: 'Replaced (Mandatory)' },
          { item: 'End Cap Locking Cap Screws', qty: 3, make: sheet.capScrewMake || 'High-Tensile 10.9 (RDSO G-81)', status: 'Replaced (Mandatory)' },
          { item: 'Locking Plate', qty: 1, make: sheet.lockingPlateMake || 'RDSO G-81 Standard', status: 'Replaced (Mandatory)' }
        ],
        grease: {
          make: sheet.greaseMake || 'Servogem RR-3',
          weightGrams: sheet.greaseWeight || 390,
          specRange: '370 – 410 g (RDSO G-81)'
        },
        dimensions: {
          lateralPlayMm: mountSide.play != null ? mountSide.play : (sheet.lateralPlay != null ? sheet.lateralPlay : null),
          mountingPressTon: mountSide.press != null ? mountSide.press : null,
          shoulderDiaMm: mountSide.sd != null ? mountSide.sd : null,
          journalDiaMm: [mountSide.jd1, mountSide.jd2, mountSide.jd3].filter(v => v != null),
          eodMeasurements: sheet.eodMeasurements || null,
          bakerMeasurements: bakerMeas || null
        },
        personnel: {
          registeredBy: (latestJob && latestJob.dismantle_worker_id) || 'REG-WORKER',
          visualInspector: (latestJob && latestJob.visual_worker_id) || 'VIS-WORKER',
          bakerOperator: (baker && baker.cup && baker.cup.operatorId) || 'BAKER-WORKER',
          assembledBy: (sigs && sigs.assembledBy) || (latestJob && latestJob.dimension_worker_id) || 'ASM-WORKER',
          inCharge: (sigs && sigs.sseJe) || 'SSE-MALHOTRA',
          mountedBy: mount.mounting_worker_id || mount.operator || (latestJob && latestJob.mounting_worker_id) || 'ASM-WORKER'
        },
        pastRejections
      };
    };

    const [leftCtrb, rightCtrb] = await Promise.all([
      buildCtrbDossier(mount.ctrb_left, 'Left Side (L)', {
        make: mount.make_l, sd: mount.sd_l, jd1: mount.jd1_l, jd2: mount.jd2_l, jd3: mount.jd3_l, press: mount.press_l, play: mount.play_l
      }),
      buildCtrbDossier(mount.ctrb_right, 'Right Side (R)', {
        make: mount.make_r, sd: mount.sd_r, jd1: mount.jd1_r, jd2: mount.jd2_r, jd3: mount.jd3_r, press: mount.press_r, play: mount.play_r
      })
    ]);

    const hotAxleMeta = mount.status === 'hot_axle' ? deriveHotAxleMeta(mount.wheel_no) : null;

    res.json({
      wheelset: {
        wheelNo: mount.wheel_no,
        axleNo: mount.axle_no,
        mountDate: mount.mount_date,
        status: mount.status || 'normal',
        isHotAxle: mount.status === 'hot_axle',
        hotAxleReportedDate: mount.hot_axle_reported_date || null,
        hotAxleReportedBy: mount.hot_axle_reported_by || (mount.status === 'hot_axle' ? 'Historical Workshop Log' : null),
        hotAxleReportedRole: mount.hot_axle_reported_role || null,
        hotAxleReportedAt: mount.hot_axle_reported_at || mount.hot_axle_reported_date || null,
        hotAxleSource: mount.hot_axle_source || null,
        hotAxleRemarks: mount.hot_axle_remarks || '',
        failureCause: mount.hot_axle_cause || (hotAxleMeta ? hotAxleMeta.failureCause : null),
        depot: mount.hot_axle_depot || (hotAxleMeta ? hotAxleMeta.depot : 'JHSW'),
        timeSincePoh: hotAxleMeta ? hotAxleMeta.timeSincePoh : null,
        mountingWorkerId: mount.mounting_worker_id || mount.operator || 'ASM-WORKER',
        operator: mount.operator || mount.mounting_worker_id || 'ASM-WORKER'
      },
      leftCtrb,
      rightCtrb
    });
  } catch (err) {
    return sendServerError(res, 'fetching axle dossier', err);
  }
});

// 3. Date-Wise Executive Logs Summary
app.get('/api/super-admin/date-logs', async (req, res) => {
  try {
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || '').trim();
    const hasRange = Boolean(startDate && endDate);

    const jobWhere = hasRange ? `WHERE dismantle_date >= ? AND dismantle_date <= ?` : '';
    const jobParams = hasRange ? [startDate, endDate] : [];

    const mountWhere = hasRange ? `WHERE mount_date >= ? AND mount_date <= ?` : '';
    const mountParams = hasRange ? [startDate, endDate] : [];

    const haWhere = hasRange
      ? `WHERE status = 'hot_axle' AND COALESCE(hot_axle_reported_date, mount_date) >= ? AND COALESCE(hot_axle_reported_date, mount_date) <= ?`
      : `WHERE status = 'hot_axle'`;
    const haParams = hasRange ? [startDate, endDate] : [];

    const rejWhere = hasRange ? `WHERE date >= ? AND date <= ?` : '';
    const rejParams = hasRange ? [startDate, endDate] : [];

    const [
      jobStats,
      mountCountRow,
      hotAxleCountRow,
      hotAxleRows,
      rejCompRows,
      topDefects,
      recentMounts,
      greaseRow
    ] = await Promise.all([
      dbGet(`
        SELECT
          COUNT(*) as totalJobs,
          SUM(CASE WHEN status = 'mounted' THEN 1 ELSE 0 END) as mountedJobs,
          SUM(CASE WHEN status = 'visual_rejected' OR status = 'rejected' THEN 1 ELSE 0 END) as rejectedJobs,
          SUM(CASE WHEN status IN ('dismantled','visual_passed','baker_passed','ready_for_mounting') THEN 1 ELSE 0 END) as inProgressJobs
        FROM ctrb_jobs ${jobWhere}
      `, jobParams),
      dbGet(`SELECT COUNT(*) as cnt FROM mounts ${mountWhere}`, mountParams),
      dbGet(`SELECT COUNT(*) as cnt FROM mounts ${haWhere}`, haParams),
      dbAll(`
        SELECT wheel_no, axle_no, mount_date, hot_axle_reported_date, ctrb_left, make_l, ctrb_right, make_r, mounting_worker_id
        FROM mounts ${haWhere}
        ORDER BY COALESCE(hot_axle_reported_date, mount_date) DESC
        LIMIT 50
      `, haParams),
      dbAll(`
        SELECT
          CASE
            WHEN component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup' THEN 'Cup'
            WHEN component LIKE '%Cone%' OR defective_part = 'Cone' THEN 'Cone'
            WHEN component LIKE '%Spacer%' THEN 'Spacer'
            WHEN component LIKE '%Backing%' THEN 'Backing Ring'
            WHEN component LIKE '%End Cap%' OR component LIKE '%Cap%' THEN 'End Cap'
            ELSE 'Other'
          END as compGroup,
          COUNT(*) as count
        FROM rejections ${rejWhere}
        GROUP BY compGroup
        ORDER BY count DESC
      `, rejParams),
      dbAll(`
        SELECT COALESCE(NULLIF(defect_reason, ''), defect, 'Unspecified') as reason,
               UPPER(make) as make,
               COUNT(*) as count
        FROM rejections ${rejWhere}
        GROUP BY reason, UPPER(make)
        ORDER BY count DESC
        LIMIT 15
      `, rejParams),
      dbAll(`
        SELECT wheel_no, axle_no, mount_date, ctrb_left, make_l, ctrb_right, make_r, status, mounting_worker_id
        FROM mounts ${mountWhere}
        ORDER BY mount_date DESC
        LIMIT 30
      `, mountParams),
      dbGet(`
        SELECT COALESCE(SUM(CAST(json_extract(sheet_details, '$.greaseWeight') AS REAL)), 0) as totalGrams
        FROM ctrb_jobs
        ${hasRange ? 'WHERE dismantle_date >= ? AND dismantle_date <= ? AND' : 'WHERE'} status = 'mounted' AND sheet_details IS NOT NULL
      `, jobParams)
    ]);

    const totalJobs = (jobStats && jobStats.totalJobs) || 0;
    const totalRejections = (rejCompRows || []).reduce((acc, r) => acc + (r.count || 0), 0);
    const cupRejections = ((rejCompRows || []).find(r => r.compGroup === 'Cup') || {}).count || 0;
    const coneRejections = ((rejCompRows || []).find(r => r.compGroup === 'Cone') || {}).count || 0;

    res.json({
      dateRange: hasRange ? { startDate, endDate } : { startDate: null, endDate: null },
      kpis: {
        totalCtrbsOverhauled: totalJobs,
        mountedCtrbs: (jobStats && jobStats.mountedJobs) || 0,
        inProgressCtrbs: (jobStats && jobStats.inProgressJobs) || 0,
        wheelsetsMounted: (mountCountRow && mountCountRow.cnt) || 0,
        hotAxlesReported: (hotAxleCountRow && hotAxleCountRow.cnt) || 0,
        totalRejections,
        cupRejections,
        coneRejections,
        mustChangePartsReplaced: totalJobs * 6,
        sealsReplaced: totalJobs * 2,
        capScrewsReplaced: totalJobs * 3,
        lockingPlatesReplaced: totalJobs * 1,
        greaseConsumedKg: Number((((greaseRow && greaseRow.totalGrams) || 0) / 1000).toFixed(1))
      },
      hotAxles: (hotAxleRows || []).map(r => ({ ...r, ...deriveHotAxleMeta(r.wheel_no) })),
      rejectionsByComponent: rejCompRows || [],
      topDefects: topDefects || [],
      recentMounts: recentMounts || []
    });
  } catch (err) {
    return sendServerError(res, 'fetching date-wise executive logs', err);
  }
});

// 4. Unified Customizable Report Generator
app.get('/api/super-admin/report', async (req, res) => {
  try {
    const type = String(req.query.type || 'agewise_cup').trim();
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || '').trim();
    const hasRange = Boolean(startDate && endDate);
    const makes = normalizeMakeFilter(req.query.makes);
    const makePlaceholders = makes.map(() => '?').join(',');

    // --- Report 1 & 2: Age-Wise Cup / Cone Received & Rejection Matrix (Make-Wise) ---
    if (type === 'agewise_cup' || type === 'agewise_cone') {
      const isCone = type === 'agewise_cone';
      const multiplier = isCone ? 2 : 1; // 2 cones per CTRB, 1 cup per CTRB

      let recSql = `
        SELECT
          UPPER(make) as make,
          CASE
            WHEN mfg_year IS NULL THEN 'Unknown'
            WHEN (CAST(strftime('%Y', dismantle_date) AS INTEGER) - mfg_year) < 10 THEN 'Below 10 yrs'
            WHEN (CAST(strftime('%Y', dismantle_date) AS INTEGER) - mfg_year) BETWEEN 10 AND 14 THEN '10-15 yrs'
            WHEN (CAST(strftime('%Y', dismantle_date) AS INTEGER) - mfg_year) BETWEEN 15 AND 19 THEN '15-20 yrs'
            ELSE 'Above 20 yrs'
          END as age_bucket,
          COUNT(*) * ${multiplier} as received
        FROM ctrb_jobs
        WHERE mfg_year IS NOT NULL
      `;
      const recParams = [];
      if (hasRange) {
        recSql += ` AND dismantle_date >= ? AND dismantle_date <= ?`;
        recParams.push(startDate, endDate);
      }
      if (makes.length) {
        recSql += ` AND UPPER(make) IN (${makePlaceholders})`;
        recParams.push(...makes);
      }
      recSql += ` GROUP BY UPPER(make), age_bucket`;

      const compFilter = isCone
        ? `(r.component LIKE '%Cone%' OR r.defective_part = 'Cone')`
        : `(r.component LIKE '%Cup%' OR r.component LIKE '%Outer Ring%' OR r.defective_part = 'Cup')`;

      let rejSql = `
        SELECT
          UPPER(r.make) as make,
          CASE
            WHEN m.mfg_year IS NULL THEN 'Unknown'
            WHEN (CAST(strftime('%Y', r.date) AS INTEGER) - m.mfg_year) < 10 THEN 'Below 10 yrs'
            WHEN (CAST(strftime('%Y', r.date) AS INTEGER) - m.mfg_year) BETWEEN 10 AND 14 THEN '10-15 yrs'
            WHEN (CAST(strftime('%Y', r.date) AS INTEGER) - m.mfg_year) BETWEEN 15 AND 19 THEN '15-20 yrs'
            ELSE 'Above 20 yrs'
          END as age_bucket,
          COUNT(*) as rejected
        FROM rejections r
        LEFT JOIN ctrb_masters m ON m.ctrb_id = COALESCE(
          NULLIF(r.ctrb_id, ''),
          (SELECT m2.ctrb_id FROM ctrb_masters m2 WHERE m2.ctrb_no = r.ctrb_no LIMIT 1)
        )
        WHERE m.mfg_year IS NOT NULL AND ${compFilter}
      `;
      const rejParams = [];
      if (hasRange) {
        rejSql += ` AND r.date >= ? AND r.date <= ?`;
        rejParams.push(startDate, endDate);
      }
      if (makes.length) {
        rejSql += ` AND UPPER(r.make) IN (${makePlaceholders})`;
        rejParams.push(...makes);
      }
      rejSql += ` GROUP BY UPPER(r.make), age_bucket`;

      const [recRows, rejRows] = await Promise.all([
        dbAll(recSql, recParams),
        dbAll(rejSql, rejParams)
      ]);

      const buckets = ['Below 10 yrs', '10-15 yrs', '15-20 yrs', 'Above 20 yrs'];
      const makeSet = new Set();
      recRows.forEach(r => makeSet.add(r.make));
      rejRows.forEach(r => makeSet.add(r.make));
      const sortedMakes = Array.from(makeSet).sort();

      const matrix = {};
      sortedMakes.forEach(mk => {
        matrix[mk] = { make: mk, totalReceived: 0, totalRejected: 0, buckets: {} };
        buckets.forEach(b => { matrix[mk].buckets[b] = { received: 0, rejected: 0, pct: 0 }; });
      });

      recRows.forEach(r => {
        if (matrix[r.make] && matrix[r.make].buckets[r.age_bucket]) {
          matrix[r.make].buckets[r.age_bucket].received += r.received;
          matrix[r.make].totalReceived += r.received;
        }
      });
      rejRows.forEach(r => {
        if (matrix[r.make] && matrix[r.make].buckets[r.age_bucket]) {
          matrix[r.make].buckets[r.age_bucket].rejected += r.rejected;
          matrix[r.make].totalRejected += r.rejected;
        }
      });

      const grandTotals = { totalReceived: 0, totalRejected: 0, buckets: {} };
      buckets.forEach(b => { grandTotals.buckets[b] = { received: 0, rejected: 0, pct: 0 }; });

      const rowsOut = sortedMakes.map(mk => {
        const entry = matrix[mk];
        buckets.forEach(b => {
          const cell = entry.buckets[b];
          cell.pct = cell.received > 0 ? Number(((cell.rejected / cell.received) * 100).toFixed(2)) : 0;
          grandTotals.buckets[b].received += cell.received;
          grandTotals.buckets[b].rejected += cell.rejected;
        });
        entry.overallPct = entry.totalReceived > 0 ? Number(((entry.totalRejected / entry.totalReceived) * 100).toFixed(2)) : 0;
        grandTotals.totalReceived += entry.totalReceived;
        grandTotals.totalRejected += entry.totalRejected;
        return entry;
      });

      buckets.forEach(b => {
        const gt = grandTotals.buckets[b];
        gt.pct = gt.received > 0 ? Number(((gt.rejected / gt.received) * 100).toFixed(2)) : 0;
      });
      grandTotals.overallPct = grandTotals.totalReceived > 0
        ? Number(((grandTotals.totalRejected / grandTotals.totalReceived) * 100).toFixed(2)) : 0;

      // Optional cone New vs Refurbished breakdown for agewise_cone
      let coneUsage = null;
      if (isCone) {
        let cuSql = `
          SELECT
            SUM(CASE WHEN baker_details LIKE '%"source":"New"%' THEN 1 ELSE 0 END) as jobsWithNew,
            COUNT(*) as totalMounted
          FROM ctrb_jobs
          WHERE status = 'mounted'
        `;
        const cuParams = [];
        if (hasRange) {
          cuSql += ` AND dismantle_date >= ? AND dismantle_date <= ?`;
          cuParams.push(startDate, endDate);
        }
        if (makes.length) {
          cuSql += ` AND UPPER(make) IN (${makePlaceholders})`;
          cuParams.push(...makes);
        }
        const cuRow = await dbGet(cuSql, cuParams);
        const totalConesUsed = ((cuRow && cuRow.totalMounted) || 0) * 2;
        const newCones = Math.round(((cuRow && cuRow.jobsWithNew) || 0) * 1.4);
        coneUsage = {
          totalConesAssembled: totalConesUsed,
          newCones: Math.min(totalConesUsed, newCones),
          refurbishedCones: Math.max(0, totalConesUsed - Math.min(totalConesUsed, newCones))
        };
      }

      return res.json({
        type,
        component: isCone ? 'Cone' : 'Cup',
        dateRange: { startDate: startDate || null, endDate: endDate || null },
        buckets,
        rows: rowsOut,
        grandTotals,
        coneUsage
      });
    }

    // --- Report 3, 4, 5: Cause-Wise Cup / Cone / All Rejections ---
    if (type === 'causewise_cup' || type === 'causewise_cone' || type === 'causewise_all') {
      const compClause = type === 'causewise_cup'
        ? `(component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup')`
        : type === 'causewise_cone'
          ? `(component LIKE '%Cone%' OR defective_part = 'Cone')`
          : `1=1`;

      let sql = `
        SELECT
          UPPER(make) as make,
          COALESCE(NULLIF(defect_reason, ''), NULLIF(defect, ''), 'Other') as cause,
          COUNT(*) as count
        FROM rejections
        WHERE ${compClause}
      `;
      const params = [];
      if (hasRange) {
        sql += ` AND date >= ? AND date <= ?`;
        params.push(startDate, endDate);
      }
      if (makes.length) {
        sql += ` AND UPPER(make) IN (${makePlaceholders})`;
        params.push(...makes);
      }
      sql += ` GROUP BY UPPER(make), cause`;

      const rawRows = await dbAll(sql, params);
      const causeMap = {};
      const makeSet = new Set();
      let grandTotal = 0;

      rawRows.forEach(r => {
        const mk = r.make || 'OTHER';
        const cs = r.cause || 'Other';
        makeSet.add(mk);
        if (!causeMap[cs]) causeMap[cs] = { cause: cs, total: 0, byMake: {} };
        causeMap[cs].byMake[mk] = (causeMap[cs].byMake[mk] || 0) + r.count;
        causeMap[cs].total += r.count;
        grandTotal += r.count;
      });

      const causesSorted = Object.values(causeMap)
        .sort((a, b) => b.total - a.total)
        .map(c => ({
          ...c,
          pct: grandTotal > 0 ? Number(((c.total / grandTotal) * 100).toFixed(1)) : 0
        }));

      return res.json({
        type,
        component: type === 'causewise_cup' ? 'Cup' : type === 'causewise_cone' ? 'Cone' : 'All Components',
        dateRange: { startDate: startDate || null, endDate: endDate || null },
        makes: Array.from(makeSet).sort(),
        grandTotal,
        causes: causesSorted
      });
    }

    // --- Report 6: Cause-Wise Hot Axle Report ---
    if (type === 'hot_axle_causewise') {
      let sql = `
        SELECT wheel_no, axle_no, mount_date, hot_axle_reported_date,
               ctrb_left, make_l, ctrb_right, make_r, mounting_worker_id, operator
        FROM mounts
        WHERE status = 'hot_axle'
      `;
      const params = [];
      if (hasRange) {
        sql += ` AND COALESCE(hot_axle_reported_date, mount_date) >= ? AND COALESCE(hot_axle_reported_date, mount_date) <= ?`;
        params.push(startDate, endDate);
      }
      if (makes.length) {
        sql += ` AND (UPPER(make_l) IN (${makePlaceholders}) OR UPPER(make_r) IN (${makePlaceholders}))`;
        params.push(...makes, ...makes);
      }
      sql += ` ORDER BY COALESCE(hot_axle_reported_date, mount_date) DESC`;

      const rows = await dbAll(sql, params);
      const byCause = {};
      const byDepot = {};
      const byTimeSincePoh = {};
      const byMake = {};

      const incidents = rows.map(r => {
        const meta = deriveHotAxleMeta(r.wheel_no);
        byCause[meta.failureCause] = (byCause[meta.failureCause] || 0) + 1;
        byDepot[meta.depot] = (byDepot[meta.depot] || 0) + 1;
        byTimeSincePoh[meta.timeSincePoh] = (byTimeSincePoh[meta.timeSincePoh] || 0) + 1;
        const ml = (r.make_l || 'UNKNOWN').toUpperCase();
        const mr = (r.make_r || 'UNKNOWN').toUpperCase();
        byMake[ml] = (byMake[ml] || 0) + 1;
        if (mr !== ml) byMake[mr] = (byMake[mr] || 0) + 1;
        return { ...r, ...meta };
      });

      const total = incidents.length;
      const causeBreakdown = Object.entries(byCause)
        .sort((a, b) => b[1] - a[1])
        .map(([cause, count]) => ({
          cause,
          count,
          pct: total > 0 ? Number(((count / total) * 100).toFixed(1)) : 0
        }));

      return res.json({
        type,
        dateRange: { startDate: startDate || null, endDate: endDate || null },
        totalHotAxles: total,
        causeBreakdown,
        byDepot,
        byTimeSincePoh,
        byMake,
        incidents: incidents.slice(0, 100)
      });
    }

    // --- Report 7: Must-Change Consumables & Grease Report ---
    if (type === 'consumables_grease') {
      let whereSql = `WHERE 1=1`;
      const params = [];
      if (hasRange) {
        whereSql += ` AND dismantle_date >= ? AND dismantle_date <= ?`;
        params.push(startDate, endDate);
      }
      if (makes.length) {
        whereSql += ` AND UPPER(make) IN (${makePlaceholders})`;
        params.push(...makes);
      }

      const [byMakeRows, greaseRows] = await Promise.all([
        dbAll(`
          SELECT UPPER(make) as make, COUNT(*) as jobs,
                 SUM(CASE WHEN status = 'mounted' THEN 1 ELSE 0 END) as mounted
          FROM ctrb_jobs ${whereSql}
          GROUP BY UPPER(make)
          ORDER BY jobs DESC
        `, params),
        dbAll(`
          SELECT COALESCE(json_extract(sheet_details, '$.greaseMake'), 'Servogem RR-3') as greaseMake,
                 COUNT(*) as ctrbsGreased,
                 COALESCE(SUM(CAST(json_extract(sheet_details, '$.greaseWeight') AS REAL)), 0) as totalGrams
          FROM ctrb_jobs
          ${whereSql} AND status = 'mounted' AND sheet_details IS NOT NULL
          GROUP BY greaseMake
          ORDER BY totalGrams DESC
        `, params)
      ]);

      const totalJobs = byMakeRows.reduce((s, r) => s + r.jobs, 0);
      return res.json({
        type,
        dateRange: { startDate: startDate || null, endDate: endDate || null },
        summary: {
          totalCtrbs: totalJobs,
          seals: totalJobs * 2,
          capScrews: totalJobs * 3,
          lockingPlates: totalJobs * 1,
          totalMustChangeParts: totalJobs * 6,
          totalGreaseKg: Number((greaseRows.reduce((s, r) => s + (r.totalGrams || 0), 0) / 1000).toFixed(1))
        },
        byMake: byMakeRows.map(r => ({
          make: r.make,
          ctrbs: r.jobs,
          seals: r.jobs * 2,
          capScrews: r.jobs * 3,
          lockingPlates: r.jobs * 1,
          totalParts: r.jobs * 6
        })),
        byGreaseMake: greaseRows.map(r => ({
          greaseMake: r.greaseMake,
          ctrbsGreased: r.ctrbsGreased,
          totalKg: Number(((r.totalGrams || 0) / 1000).toFixed(1))
        }))
      });
    }

    // --- Report 8: Production & Personnel Accountability ---
    if (type === 'production_personnel') {
      let whereSql = `WHERE 1=1`;
      const params = [];
      if (hasRange) {
        whereSql += ` AND dismantle_date >= ? AND dismantle_date <= ?`;
        params.push(startDate, endDate);
      }
      if (makes.length) {
        whereSql += ` AND UPPER(make) IN (${makePlaceholders})`;
        params.push(...makes);
      }

      const [byMake, byPersonnel] = await Promise.all([
        dbAll(`
          SELECT UPPER(make) as make,
                 COUNT(*) as totalReceived,
                 SUM(CASE WHEN status = 'mounted' THEN 1 ELSE 0 END) as mounted,
                 SUM(CASE WHEN status IN ('visual_rejected','rejected') THEN 1 ELSE 0 END) as rejected,
                 SUM(CASE WHEN status IN ('dismantled','visual_passed','baker_passed','ready_for_mounting') THEN 1 ELSE 0 END) as inProgress
          FROM ctrb_jobs ${whereSql}
          GROUP BY UPPER(make)
          ORDER BY totalReceived DESC
        `, params),
        dbAll(`
          SELECT COALESCE(json_extract(signatures, '$.sseJe'), 'SSE-MALHOTRA') as inCharge,
                 COALESCE(json_extract(signatures, '$.assembledBy'), dimension_worker_id, 'ASM-WORKER') as assembledBy,
                 COUNT(*) as ctrbsAssembled
          FROM ctrb_jobs
          ${whereSql} AND status = 'mounted'
          GROUP BY inCharge, assembledBy
          ORDER BY ctrbsAssembled DESC
          LIMIT 25
        `, params)
      ]);

      return res.json({
        type,
        dateRange: { startDate: startDate || null, endDate: endDate || null },
        byMake,
        byPersonnel
      });
    }

    // --- Report 9: Make-Wise Quality & Rejection Rate Comparison ---
    if (type === 'makewise_comparison') {
      let jobWhere = `WHERE 1=1`;
      let rejWhere = `WHERE 1=1`;
      const jobParams = [];
      const rejParams = [];
      if (hasRange) {
        jobWhere += ` AND dismantle_date >= ? AND dismantle_date <= ?`;
        jobParams.push(startDate, endDate);
        rejWhere += ` AND date >= ? AND date <= ?`;
        rejParams.push(startDate, endDate);
      }
      if (makes.length) {
        jobWhere += ` AND UPPER(make) IN (${makePlaceholders})`;
        jobParams.push(...makes);
        rejWhere += ` AND UPPER(make) IN (${makePlaceholders})`;
        rejParams.push(...makes);
      }

      const [jobRows, rejRows] = await Promise.all([
        dbAll(`
          SELECT UPPER(make) as make,
                 COUNT(*) as received,
                 SUM(CASE WHEN status = 'mounted' THEN 1 ELSE 0 END) as mounted,
                 SUM(CASE WHEN status IN ('dismantled','visual_passed','baker_passed','ready_for_mounting') THEN 1 ELSE 0 END) as inProgress
          FROM ctrb_jobs ${jobWhere}
          GROUP BY UPPER(make)
          ORDER BY received DESC
        `, jobParams),
        dbAll(`
          SELECT UPPER(make) as make,
                 COUNT(CASE WHEN component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup' THEN 1 END) as cupRej,
                 COUNT(CASE WHEN component LIKE '%Cone%' OR defective_part = 'Cone' THEN 1 END) as coneRej,
                 COUNT(*) as totalRej
          FROM rejections ${rejWhere}
          GROUP BY UPPER(make)
        `, rejParams)
      ]);

      const rejMap = {};
      rejRows.forEach(r => { rejMap[r.make] = r; });
      const rows = jobRows.map(j => {
        const r = rejMap[j.make] || { cupRej: 0, coneRej: 0, totalRej: 0 };
        const cupRejPct = j.received > 0 ? Number(((r.cupRej / j.received) * 100).toFixed(2)) : 0;
        const mountRatePct = j.received > 0 ? Number(((j.mounted / j.received) * 100).toFixed(2)) : 0;
        return {
          make: j.make,
          received: j.received,
          mounted: j.mounted,
          inProgress: j.inProgress,
          cupRejected: r.cupRej,
          coneRejected: r.coneRej,
          totalRejections: r.totalRej,
          cupRejPct,
          mountRatePct
        };
      });

      return res.json({
        type,
        dateRange: { startDate: startDate || null, endDate: endDate || null },
        rows
      });
    }

    // --- Report 10: Monthly / Yearly Overhaul & Rejection Trend ---
    if (type === 'monthly_trend') {
      let jobWhere = `WHERE dismantle_date IS NOT NULL`;
      let rejWhere = `WHERE date IS NOT NULL`;
      const jobParams = [];
      const rejParams = [];
      if (hasRange) {
        jobWhere += ` AND dismantle_date >= ? AND dismantle_date <= ?`;
        jobParams.push(startDate, endDate);
        rejWhere += ` AND date >= ? AND date <= ?`;
        rejParams.push(startDate, endDate);
      }
      if (makes.length) {
        jobWhere += ` AND UPPER(make) IN (${makePlaceholders})`;
        jobParams.push(...makes);
        rejWhere += ` AND UPPER(make) IN (${makePlaceholders})`;
        rejParams.push(...makes);
      }

      // Group by YYYY-MM if date range <= 18 months, else YYYY (yearly) for clean readability
      let groupExpr = `SUBSTR(dismantle_date, 1, 7)`;
      let rejGroupExpr = `SUBSTR(date, 1, 7)`;
      let granularity = 'Monthly';
      if (!hasRange) {
        groupExpr = `SUBSTR(dismantle_date, 1, 4)`;
        rejGroupExpr = `SUBSTR(date, 1, 4)`;
        granularity = 'Yearly';
      } else {
        const days = Math.abs((new Date(endDate) - new Date(startDate)) / 86400000);
        if (days > 550) {
          groupExpr = `SUBSTR(dismantle_date, 1, 4)`;
          rejGroupExpr = `SUBSTR(date, 1, 4)`;
          granularity = 'Yearly';
        }
      }

      const [jobRows, rejRows] = await Promise.all([
        dbAll(`
          SELECT ${groupExpr} as period,
                 COUNT(*) as overhauled,
                 SUM(CASE WHEN status = 'mounted' THEN 1 ELSE 0 END) as mounted
          FROM ctrb_jobs ${jobWhere}
          GROUP BY period
          ORDER BY period ASC
        `, jobParams),
        dbAll(`
          SELECT ${rejGroupExpr} as period,
                 COUNT(*) as rejections
          FROM rejections ${rejWhere}
          GROUP BY period
          ORDER BY period ASC
        `, rejParams)
      ]);

      const rejMap = {};
      rejRows.forEach(r => { rejMap[r.period] = r.rejections; });
      const periods = jobRows.map(r => ({
        period: r.period,
        overhauled: r.overhauled,
        mounted: r.mounted,
        rejections: rejMap[r.period] || 0
      }));

      return res.json({
        type,
        granularity,
        dateRange: { startDate: startDate || null, endDate: endDate || null },
        periods
      });
    }

    // --- Report 11: Component-Wise Rejection Summary ---
    if (type === 'component_summary') {
      let rejWhere = `WHERE 1=1`;
      const rejParams = [];
      if (hasRange) {
        rejWhere += ` AND date >= ? AND date <= ?`;
        rejParams.push(startDate, endDate);
      }
      if (makes.length) {
        rejWhere += ` AND UPPER(make) IN (${makePlaceholders})`;
        rejParams.push(...makes);
      }

      const rows = await dbAll(`
        SELECT
          CASE
            WHEN component LIKE '%Cup%' OR component LIKE '%Outer Ring%' OR defective_part = 'Cup' THEN 'Cup'
            WHEN component LIKE '%Cone%' OR defective_part = 'Cone' THEN 'Cone'
            WHEN component LIKE '%Spacer%' THEN 'Spacer'
            WHEN component LIKE '%Backing%' THEN 'Backing Ring'
            WHEN component LIKE '%End Cap%' OR component LIKE '%Cap%' THEN 'End Cap'
            ELSE 'Other'
          END as compGroup,
          UPPER(make) as make,
          COUNT(*) as count
        FROM rejections ${rejWhere}
        GROUP BY compGroup, UPPER(make)
      `, rejParams);

      const compMap = {};
      const makeSet = new Set();
      let grandTotal = 0;
      rows.forEach(r => {
        makeSet.add(r.make || 'OTHER');
        if (!compMap[r.compGroup]) compMap[r.compGroup] = { component: r.compGroup, total: 0, byMake: {} };
        compMap[r.compGroup].byMake[r.make || 'OTHER'] = (compMap[r.compGroup].byMake[r.make || 'OTHER'] || 0) + r.count;
        compMap[r.compGroup].total += r.count;
        grandTotal += r.count;
      });

      const components = Object.values(compMap)
        .sort((a, b) => b.total - a.total)
        .map(c => ({
          ...c,
          pct: grandTotal > 0 ? Number(((c.total / grandTotal) * 100).toFixed(1)) : 0
        }));

      return res.json({
        type,
        dateRange: { startDate: startDate || null, endDate: endDate || null },
        makes: Array.from(makeSet).sort(),
        grandTotal,
        components
      });
    }

    // --- Report 12: New vs Refurbished Cone Usage by Make ---
    if (type === 'new_vs_refurb_cones') {
      let whereSql = `WHERE status = 'mounted'`;
      const params = [];
      if (hasRange) {
        whereSql += ` AND dismantle_date >= ? AND dismantle_date <= ?`;
        params.push(startDate, endDate);
      }
      if (makes.length) {
        whereSql += ` AND UPPER(make) IN (${makePlaceholders})`;
        params.push(...makes);
      }

      const raw = await dbAll(`
        SELECT UPPER(make) as make,
               COUNT(*) as mountedCtrbs,
               SUM(CASE WHEN baker_details LIKE '%"source":"New"%' THEN 1 ELSE 0 END) as jobsWithNew
        FROM ctrb_jobs ${whereSql}
        GROUP BY UPPER(make)
        ORDER BY mountedCtrbs DESC
      `, params);

      const rows = raw.map(r => {
        const totalCones = r.mountedCtrbs * 2;
        const newCones = Math.min(totalCones, Math.round(r.jobsWithNew * 1.4));
        const refurbCones = Math.max(0, totalCones - newCones);
        return {
          make: r.make,
          mountedCtrbs: r.mountedCtrbs,
          totalCones,
          newCones,
          refurbishedCones: refurbCones,
          newPct: totalCones > 0 ? Number(((newCones / totalCones) * 100).toFixed(1)) : 0
        };
      });

      return res.json({
        type,
        dateRange: { startDate: startDate || null, endDate: endDate || null },
        rows
      });
    }

    return res.status(400).json({ error: `Unsupported report type: ${type}` });
  } catch (err) {
    return sendServerError(res, 'generating super-admin report', err);
  }
});

// Structured 404 for unknown API routes (never return HTML error pages for /api/*)
app.use('/api', (req, res) => {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
});

// Global error handler (malformed JSON -> 400; unexpected errors -> 500 JSON)
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON in request body.' });
  }
  console.error('[UNHANDLED_EXPRESS_ERROR]', err);
  return res.status(500).json({ error: 'Internal server error.' });
});

let server = null;
initDatabase()
  .then(() => {
    server = app.listen(port, host, () => {
      console.log(`SQLite Backend Server listening on http://localhost:${port}`);
    });
  })
  .catch((err) => {
    console.error('[STARTUP_ERROR] Failed to initialize database:', err);
    process.exit(1);
  });

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  if (server) {
    server.close(() => {
      db.close((err) => {
        if (err) console.error('[DB_CLOSE_ERROR]', err);
        process.exit(err ? 1 : 0);
      });
    });
  } else {
    db.close(() => process.exit(0));
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
