const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const dbFile = path.join(__dirname, 'database.db');
const backupFile = path.join(__dirname, 'database.backup.before-5yr.db');

if (fs.existsSync(dbFile) && !fs.existsSync(backupFile)) {
  fs.copyFileSync(dbFile, backupFile);
  console.log('Backed up existing database to:', backupFile);
}

const db = new sqlite3.Database(dbFile);

// Deterministic fast PRNG (Mulberry32) for reproducible realistic workshop data
let seedVal = 20261215;
function rand() {
  seedVal |= 0;
  seedVal = (seedVal + 0x6D2B79F5) | 0;
  let t = Math.imul(seedVal ^ (seedVal >>> 15), 1 | seedVal);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function randInt(min, max) {
  return Math.floor(rand() * (max - min + 1)) + min;
}
function randFloat(min, max, dec = 3) {
  return parseFloat((rand() * (max - min) + min).toFixed(dec));
}
function pickWeighted(items) {
  let r = rand();
  for (const item of items) {
    r -= item.w;
    if (r <= 0) return item.v;
  }
  return items[items.length - 1].v;
}

const MAKES = [
  { v: 'NBC', w: 0.34 },
  { v: 'Timken', w: 0.24 },
  { v: 'SKF', w: 0.20 },
  { v: 'FAG', w: 0.12 },
  { v: 'KOYO', w: 0.10 }
];
const MAKE_CODE = { Timken: 'T', SKF: 'S', NBC: 'N', FAG: 'F', KOYO: 'K' };

const CUP_DEFECTS = [
  { v: 'Water mark/rusted', w: 0.22 },
  { v: 'Pitted/corrosion', w: 0.19 },
  { v: 'Spalls/Flaking', w: 0.18 },
  { v: 'Brinelling', w: 0.11 },
  { v: 'Indentation', w: 0.09 },
  { v: 'Oversize', w: 0.08 },
  { v: 'Elect. Burn', w: 0.05 },
  { v: 'Broken', w: 0.04 },
  { v: 'Age > 20 Years', w: 0.04 }
];

const CONE_DEFECTS = [
  { v: 'Excess gap', w: 0.22 },
  { v: 'spall', w: 0.18 },
  { v: 'pitted', w: 0.16 },
  { v: 'rusted/water marks', w: 0.14 },
  { v: 'cage damage', w: 0.11 },
  { v: 'smearing/discolour', w: 0.08 },
  { v: 'over size', w: 0.06 },
  { v: 'electric burn', w: 0.05 }
];

const SPACER_DEFECTS = ['Width out of spec', 'Parallelism error', 'Corrosion/rusted', 'Dented/injured', 'Cracked/chapped'];
const BR_DEFECTS = ['Bore oversize', 'Rust/Corrosion', 'Edge crack', 'Wear beyond limit'];
const EC_DEFECTS = ['Bolt hole elongated', 'Cracked flange', 'Heavy corrosion'];
const GREASE_MAKES = ['Servogem RR-3', 'Castrol Spheerol RR-3', 'HP Lithon RR-3', 'Bharat MP Grease RR-3'];
const PURPOSES = [
  { v: 'Scheduled Maintenance', w: 0.78 },
  { v: 'Hot Axle', w: 0.06 },
  { v: 'Damaged', w: 0.09 },
  { v: 'Accident', w: 0.03 },
  { v: 'Other', w: 0.04 }
];
const WORKERS_REG = ['REG-WORKER', 'WRK-101', 'WRK-102', 'WRK-103'];
const WORKERS_VIS = ['VIS-WORKER', 'WRK-201', 'WRK-202', 'WRK-203'];
const WORKERS_BAKER = ['BAKER-WORKER', 'JE-SHARMA', 'JE-VERMA'];
const WORKERS_ASM = ['ASM-WORKER', 'WRK-401', 'WRK-402', 'WRK-403'];
const SUPERVISORS = ['SSE-MALHOTRA', 'SSE-TIWARI', 'JE-SHARMA'];

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

// Generate 1,500 working days (Mon–Sat) ending today (2026-12-15) -> ~5 full years
function generateWorkingDates(count) {
  const dates = [];
  const d = new Date('2026-12-15T10:00:00Z');
  while (dates.length < count) {
    if (d.getUTCDay() !== 0) { // Skip Sundays
      dates.push(d.toISOString().split('T')[0]);
    }
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return dates.reverse(); // Chronological oldest -> newest
}

async function seed() {
  const t0 = Date.now();
  console.log('Preparing 5-year realistic dataset (1,500 working days × 40 CTRBs/day = 60,000 jobs)...');

  await dbRun('PRAGMA journal_mode = WAL');
  await dbRun('PRAGMA synchronous = OFF');
  await dbRun('PRAGMA temp_store = MEMORY');
  await dbRun('PRAGMA cache_size = -64000');

  // Clear operational tables (preserve users table!)
  await dbRun('DELETE FROM ctrb_masters');
  await dbRun('DELETE FROM ctrb_jobs');
  await dbRun('DELETE FROM mounts');
  await dbRun('DELETE FROM rejections');
  await dbRun('DELETE FROM bulk_inventory_logs');
  await dbRun('DELETE FROM cone_inspection_logs');
  await dbRun('DELETE FROM delete_requests');
  await dbRun('DELETE FROM duplicate_job_requests');

  const workingDays = generateWorkingDates(1500);
  const totalDays = workingDays.length; // 1500 working days
  const perDay = 40; // 40 CTRBs/day -> 60,000 jobs

  const insertMaster = db.prepare(`INSERT OR REPLACE INTO ctrb_masters (
    ctrb_id, ctrb_no, make, mfg_month, mfg_year, serial_no, ctrb_class, reg_date, status
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  const insertJob = db.prepare(`INSERT INTO ctrb_jobs (
    job_id, job_no, ctrb_id, ctrb_no, make, ctrb_class, dismantle_date,
    mfg_month, mfg_year, age_months, status, dismantle_remarks, dismantle_worker_id,
    visual_worker_id, dimension_worker_id, mounting_worker_id, created_timestamp,
    purpose, visual_details, sheet_details, signatures, mounting_details, baker_details
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  const insertMount = db.prepare(`INSERT INTO mounts (
    wheel_no, axle_no, mount_date, ctrb_left, make_l,
    sd_l, jd1_l, jd2_l, jd3_l, press_l, play_l,
    ctrb_right, make_r,
    sd_r, jd1_r, jd2_r, jd3_r, press_r, play_r,
    operator, mounting_worker_id, status, hot_axle_reported_date
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  const insertRej = db.prepare(`INSERT INTO rejections (
    id, date, ctrb_no, make, component, defect, phase,
    job_id, ctrb_id, job_no, quantity, defective_part, defect_reason, remarks, operator_id, component_source
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  const insertBulk = db.prepare(`INSERT INTO bulk_inventory_logs (
    id, timestamp, accepted_cones, rejected_cones, accepted_spacers, rejected_spacers, accepted_seals, rejected_seals
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);

  const insertCone = db.prepare(`INSERT INTO cone_inspection_logs (
    id, timestamp, make, mfg_month, mfg_year, status, reasons, remarks, worker_id
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  let serialCounter = 100001;
  let wheelCounter = 40001;
  let rejCounter = 1;
  let totalJobs = 0;
  let totalMounts = 0;
  let totalHotAxles = 0;
  let totalRejs = 0;

  // Pool of older mounted CTRBs eligible for repeat Job 2 visits in later years
  const repeatPool = [];
  let pendingMountLeft = null;

  await dbRun('BEGIN TRANSACTION');

  for (let dIdx = 0; dIdx < totalDays; dIdx++) {
    const dateStr = workingDays[dIdx];
    const [yr, mo, dy] = dateStr.split('-').map(Number);
    const dayTs = new Date(`${dateStr}T09:00:00Z`).getTime();
    const isLast3Days = dIdx >= totalDays - 3;
    const isLast5Days = dIdx >= totalDays - 5;

    let dayAcceptedSpacers = 0;
    let dayRejectedSpacers = 0;

    for (let k = 0; k < perDay; k++) {
      totalJobs++;
      const jobTs = dayTs + k * 60000;

      // ~10% of jobs in years 3-5 are repeat Job 2 visits of previously mounted CTRBs
      let isRepeat = false;
      let masterRec = null;
      if (dIdx > 600 && repeatPool.length > 0 && rand() < 0.16) {
        const idx = Math.floor(rand() * Math.min(repeatPool.length, 4000));
        masterRec = repeatPool[idx];
        repeatPool[idx] = repeatPool[repeatPool.length - 1];
        repeatPool.pop();
        isRepeat = true;
      }

      let make, mfgMonth, mfgYear, serialNo, ctrbId, ctrbNo, jobNo, ctrbClass;
      if (isRepeat) {
        make = masterRec.make;
        mfgMonth = masterRec.mfgMonth;
        mfgYear = masterRec.mfgYear;
        serialNo = masterRec.serialNo;
        ctrbId = masterRec.ctrbId;
        ctrbNo = masterRec.ctrbNo;
        ctrbClass = 'E';
        jobNo = 2;
      } else {
        make = pickWeighted(MAKES);
        // Age bucket relative to overhaul date
        const ageBucket = pickWeighted([
          { v: 'young', w: 0.40 },
          { v: 'mid', w: 0.31 },
          { v: 'senior', w: 0.21 },
          { v: 'overage', w: 0.08 }
        ]);
        let ageYears;
        if (ageBucket === 'young') ageYears = randInt(2, 9);
        else if (ageBucket === 'mid') ageYears = randInt(10, 14);
        else if (ageBucket === 'senior') ageYears = randInt(15, 19);
        else ageYears = randInt(20, 24);

        mfgYear = Math.max(1998, yr - ageYears);
        mfgMonth = randInt(1, 12);
        if (mfgYear === yr && mfgMonth > mo) mfgMonth = mo;

        serialNo = String(serialCounter++);
        const mmStr = String(mfgMonth).padStart(2, '0');
        const yyStr = String(mfgYear).slice(-2);
        ctrbId = `${MAKE_CODE[make]}-${mmStr}${yyStr}-${serialNo}`;
        ctrbNo = `${mmStr}-${yyStr}-${serialNo}`;
        ctrbClass = 'E';
        jobNo = 1;
      }

      const ageMonths = Math.max(6, (yr - mfgYear) * 12 + (mo - mfgMonth));
      const ageYearsActual = ageMonths / 12;
      const jobId = `${ctrbId}/JOB-${jobNo}`;
      const purpose = pickWeighted(PURPOSES);
      const regWorker = WORKERS_REG[k % WORKERS_REG.length];
      const visWorker = WORKERS_VIS[k % WORKERS_VIS.length];
      const bakerWorker = WORKERS_BAKER[k % WORKERS_BAKER.length];
      const asmWorker = WORKERS_ASM[k % WORKERS_ASM.length];
      const sup = SUPERVISORS[k % SUPERVISORS.length];

      // Determine outcome
      let status;
      if (isLast3Days) {
        // Keep ~120 active shop-floor jobs across all 4 queues on the final 3 days
        const mod = k % 4;
        if (mod === 0) status = 'dismantled';
        else if (mod === 1) status = 'visual_passed';
        else if (mod === 2) status = 'baker_passed';
        else status = 'dimension_passed';
      } else {
        // Realistic age-dependent failure probability (older bearings fail more often)
        const baseRejRate = ageYearsActual >= 20 ? 0.42 : ageYearsActual >= 15 ? 0.21 : ageYearsActual >= 10 ? 0.13 : 0.08;
        // Slight brand variation for realistic charts
        const makeMult = make === 'FAG' ? 1.15 : make === 'KOYO' ? 0.92 : make === 'SKF' ? 0.88 : make === 'Timken' ? 0.96 : 1.05;
        const rejProb = Math.min(0.65, baseRejRate * makeMult);

        if (rand() < rejProb) {
          status = rand() < 0.72 ? 'visual_rejected' : 'baker_rejected';
        } else {
          status = 'mounted';
        }
      }

      const isScrapped = (status === 'visual_rejected' || status === 'baker_rejected');
      if (!isRepeat) {
        insertMaster.run(ctrbId, ctrbNo, make, mfgMonth, mfgYear, serialNo, ctrbClass, dateStr, isScrapped ? 'permanently_rejected' : 'active');
      } else if (isScrapped) {
        insertMaster.run(ctrbId, ctrbNo, make, mfgMonth, mfgYear, serialNo, ctrbClass, dateStr, 'permanently_rejected');
      }

      // Build stage JSON details
      let visualDetails = null;
      let bakerDetails = null;
      let sheetDetails = null;
      let signatures = null;
      let mountingDetails = null;

      if (status !== 'dismantled') {
        visualDetails = JSON.stringify({ cup: status === 'visual_rejected' ? 'defect' : 'ok' });
      }

      if (status === 'visual_rejected') {
        const defect = ageYearsActual >= 20 && rand() < 0.5 ? 'Age > 20 Years' : pickWeighted(CUP_DEFECTS);
        insertRej.run(
          `rej-${rejCounter++}`, dateStr, ctrbNo, make, 'Outer Ring (Cup)',
          defect, 'Visual', jobId, ctrbId, jobNo, 1, 'Cup', defect, 'Visual QA Rejection', visWorker, 'Original'
        );
        totalRejs++;
      }

      if (status === 'baker_rejected') {
        const defect = rand() < 0.6 ? 'Oversize' : 'Spalls/Flaking';
        bakerDetails = JSON.stringify({
          cup: { result: 'rejected', source: 'Original', operatorId: bakerWorker },
          conePosition1: { attempts: [] },
          conePosition2: { attempts: [] }
        });
        insertRej.run(
          `rej-${rejCounter++}`, dateStr, ctrbNo, make, 'Outer Ring (Cup)',
          defect, 'Baker Roundness', jobId, ctrbId, jobNo, 1, 'Cup', defect, 'Baker Roundness Rejection', bakerWorker, 'Original'
        );
        totalRejs++;
      }

      if (status === 'baker_passed' || status === 'dimension_passed' || status === 'mounted') {
        const c1Source = rand() < 0.35 ? 'New' : 'Refurbished';
        const c2Source = rand() < 0.35 ? 'New' : 'Refurbished';
        bakerDetails = JSON.stringify({
          cup: { result: 'passed', source: 'Original', operatorId: bakerWorker },
          conePosition1: { attempts: [{ attempt: 1, mfgMonth, mfgYear, make, source: c1Source, bakerResult: 'passed' }] },
          conePosition2: { attempts: [{ attempt: 1, mfgMonth, mfgYear, make, source: c2Source, bakerResult: 'passed' }] }
        });

        // ~12% of overhauled bearings also had a cone rejected during overhaul
        if (rand() < 0.12) {
          const cDef = pickWeighted(CONE_DEFECTS);
          insertRej.run(
            `rej-${rejCounter++}`, dateStr, ctrbNo, make, 'Cone Assembly',
            cDef, 'Cone Inspection', jobId, ctrbId, jobNo, 1, 'Cone', cDef, 'Cone defect during overhaul', visWorker, 'Refurbished'
          );
          totalRejs++;
        }
      }

      if (status === 'dimension_passed' || status === 'mounted') {
        const greaseWeight = randInt(380, 400);
        const greaseMake = GREASE_MAKES[k % GREASE_MAKES.length];
        sheetDetails = JSON.stringify({ date: dateStr, greaseMake, greaseWeight, lateralPlay: randFloat(0.08, 0.28, 2) });
        signatures = JSON.stringify({ sseJe: sup, assembledBy: asmWorker });
      }

      // Spacer / Backing Ring / End Cap realistic rejections
      if (rand() < 0.045) {
        dayRejectedSpacers++;
        const sDef = SPACER_DEFECTS[rejCounter % SPACER_DEFECTS.length];
        insertRej.run(
          `rej-${rejCounter++}`, dateStr, ctrbNo, make, 'Spacer',
          sDef, 'Spacer Inspection', jobId, ctrbId, jobNo, 1, 'Spacer', sDef, 'Spacer sorting reject', visWorker, 'Original'
        );
        totalRejs++;
      } else {
        dayAcceptedSpacers++;
      }

      if (rand() < 0.018) {
        const brDef = BR_DEFECTS[rejCounter % BR_DEFECTS.length];
        insertRej.run(
          `rej-${rejCounter++}`, dateStr, ctrbNo, make, 'Backing Ring',
          brDef, 'Visual', jobId, ctrbId, jobNo, 1, 'Backing Ring', brDef, 'Backing ring worn', visWorker, 'Original'
        );
        totalRejs++;
      }
      if (rand() < 0.012) {
        const ecDef = EC_DEFECTS[rejCounter % EC_DEFECTS.length];
        insertRej.run(
          `rej-${rejCounter++}`, dateStr, ctrbNo, make, 'End Cap',
          ecDef, 'Visual', jobId, ctrbId, jobNo, 1, 'End Cap', ecDef, 'End cap damaged', visWorker, 'Original'
        );
        totalRejs++;
      }

      // Pair mounted CTRBs onto Wheelsets (Left + Right)
      if (status === 'mounted') {
        if (!pendingMountLeft) {
          pendingMountLeft = { ctrbId, ctrbNo, make, dateStr, asmWorker };
        } else {
          const wNo = `WHL-${yr}-${String(wheelCounter++).padStart(5, '0')}`;
          const aNo = `AXL-${yr}-${String(wheelCounter).padStart(5, '0')}`;
          const isHotAxle = rand() < 0.0055; // ~140 realistic hot axles over 5 years
          const mountStatus = isHotAxle ? 'hot_axle' : 'normal';
          const hotAxleDate = isHotAxle ? dateStr : null;
          if (isHotAxle) totalHotAxles++;

          insertMount.run(
            wNo, aNo, dateStr,
            pendingMountLeft.ctrbId, pendingMountLeft.make,
            randFloat(178.570, 178.605), randFloat(144.538, 144.556), randFloat(144.538, 144.556), randFloat(144.538, 144.556), randFloat(47.5, 52.5, 1), randFloat(0.08, 0.28, 2),
            ctrbId, make,
            randFloat(178.570, 178.605), randFloat(144.538, 144.556), randFloat(144.538, 144.556), randFloat(144.538, 144.556), randFloat(47.5, 52.5, 1), randFloat(0.08, 0.28, 2),
            asmWorker, asmWorker, mountStatus, hotAxleDate
          );
          totalMounts++;

          mountingDetails = JSON.stringify({ wheelNo: wNo, axleNo: aNo, side: 'right', date: dateStr });
          pendingMountLeft = null;
        }

        // Eligible for future Job 2 repeat overhaul if mounted in first 3 years
        if (!isRepeat && dIdx < 900 && repeatPool.length < 8000) {
          repeatPool.push({ ctrbId, ctrbNo, make, mfgMonth, mfgYear, serialNo });
        }
      }

      // Add a few overdue jobs (>4 days old) in the final 5-day window so Overdue Alerts show
      let finalStatus = status;
      if (isLast5Days && !isLast3Days && k < 4) {
        finalStatus = k % 2 === 0 ? 'dismantled' : 'visual_passed';
      }

      insertJob.run(
        jobId, jobNo, ctrbId, ctrbNo, make, ctrbClass, dateStr,
        mfgMonth, mfgYear, ageMonths, finalStatus,
        `Overhaul Visit #${jobNo}`, regWorker,
        finalStatus !== 'dismantled' ? visWorker : null,
        (finalStatus === 'dimension_passed' || finalStatus === 'mounted') ? asmWorker : null,
        finalStatus === 'mounted' ? asmWorker : null,
        jobTs, purpose, visualDetails, sheetDetails, signatures, mountingDetails, bakerDetails
      );
    }

    // Daily spacer bulk tally log
    insertBulk.run(`bulk-${dateStr}`, dayTs, 0, 0, dayAcceptedSpacers, dayRejectedSpacers, 0, 0);
  }

  // Seed 40 recent accepted refurbished cones for Baker Roundness dropdowns
  const recentTs = Date.now() - 86400000;
  for (let i = 1; i <= 40; i++) {
    const make = MAKES[i % MAKES.length].v;
    const mYear = randInt(2019, 2025);
    const mMonth = randInt(1, 12);
    insertCone.run(
      `cone-ready-${i}`, recentTs + i * 1000, make, mMonth, mYear,
      'accepted', '', 'Ready for Baker assembly', 'VIS-WORKER'
    );
  }

  insertMaster.finalize();
  insertJob.finalize();
  insertMount.finalize();
  insertRej.finalize();
  insertBulk.finalize();
  insertCone.finalize();

  await dbRun('COMMIT');
  await dbRun('PRAGMA synchronous = NORMAL');

  // Create performance indexes
  await dbRun('CREATE INDEX IF NOT EXISTS idx_ctrb_jobs_status_date ON ctrb_jobs(status, dismantle_date)');
  await dbRun('CREATE INDEX IF NOT EXISTS idx_ctrb_jobs_make ON ctrb_jobs(make)');
  await dbRun('CREATE INDEX IF NOT EXISTS idx_ctrb_jobs_created ON ctrb_jobs(created_timestamp DESC)');
  await dbRun('CREATE INDEX IF NOT EXISTS idx_rejections_date_make ON rejections(date, make)');
  await dbRun('CREATE INDEX IF NOT EXISTS idx_mounts_date ON mounts(mount_date DESC)');
  await dbRun('CREATE INDEX IF NOT EXISTS idx_ctrb_masters_no ON ctrb_masters(ctrb_no)');

  const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
  console.log(`✔ Seeded 5 years of realistic workshop data in ${elapsed}s:`);
  console.log(`  - CTRB Overhaul Jobs: ${totalJobs}`);
  console.log(`  - Mounted Wheelsets:  ${totalMounts} (${totalMounts * 2} mounted CTRBs)`);
  console.log(`  - Hot Axle Reports:   ${totalHotAxles}`);
  console.log(`  - Rejection Records:  ${totalRejs}`);

  db.close();
}

seed().catch((err) => {
  console.error('Seeding failed:', err);
  db.run('ROLLBACK', () => process.exit(1));
});
