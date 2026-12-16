// ==========================================
// STATE MANAGEMENT & LOCAL STORAGE
// ==========================================

// Intercept fetch to add API_BASE_URL for file:/// protocol WebView / local context
const originalFetch = window.fetch;
window.fetch = function(input, init) {
  let url = input;
  let API_BASE_URL = '';
  if (window.location.protocol === 'file:') {
    if (navigator.userAgent.toLowerCase().includes('android')) {
      API_BASE_URL = 'http://10.0.2.2:8081';
    } else {
      API_BASE_URL = 'http://localhost:8081';
    }
  }
  if (typeof url === 'string' && url.startsWith('/api/')) {
    url = API_BASE_URL + url;
  }
  return originalFetch(url, init);
};

async function apiJson(url, options = {}) {
  const res = await fetch(url, options);
  let data = null;
  try {
    data = await res.json();
  } catch (_) {}
  if (res && res.ok === false) {
    const msg = (data && data.error) || `Request failed (HTTP ${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}
window.apiJson = apiJson;

function safeCreateIcons() {
  try {
    if (typeof lucide !== 'undefined' && lucide.createIcons) {
      lucide.createIcons();
    }
  } catch (e) {
    console.warn('Lucide icons failed to render:', e);
  }
}



function resetForm(formId) {
  const form = document.getElementById(formId);
  if (!form) return;
  
  form.reset();

  // Reset custom form-specific state views
  if (formId === 'dismantling-form') {
    const ageCheckOutput = document.getElementById('age-check-output');
    if (ageCheckOutput) {
      ageCheckOutput.innerHTML = '';
      ageCheckOutput.style.display = 'none';
    }
  }

  // Re-populate active session user signatures
  const session = localStorage.getItem('ctrb_tracker_session');
  if (session) {
    try {
      const user = JSON.parse(session);
      if (user) autoFillUserFields(user);
    } catch (e) {
      console.error('Error re-autofilling credentials after form reset:', e);
    }
  }
}

let Accepted_Cones_Count = 0;
let Rejected_Cones_Count = 0;
let Accepted_Spacers_Count = 0;
let Rejected_Spacers_Count = 0;
let Accepted_Seals_Count = 0;
let Rejected_Seals_Count = 0;

window.Accepted_Cones_Count = Accepted_Cones_Count;
window.Rejected_Cones_Count = Rejected_Cones_Count;
window.Accepted_Spacers_Count = Accepted_Spacers_Count;
window.Rejected_Spacers_Count = Rejected_Spacers_Count;
window.Accepted_Seals_Count = Accepted_Seals_Count;
window.Rejected_Seals_Count = Rejected_Seals_Count;

let state = {
  ctrbs: [],
  mounts: [],
  rejections: [],
  ctrbLogs: [],
  bakerMeasurements: [],
  bulkInventoryLogs: [],
  coneInspectionLogs: []
};

function getCtrbMakeCode(makeName) {
  const codes = {
    'Timken': 'T',
    'SKF': 'S',
    'NBC': 'N',
    'FAG': 'F',
    'KOYO': 'K'
  };
  return codes[makeName] || (makeName ? makeName.charAt(0).toUpperCase() : 'X');
}

function setToggleValue(inputId, value) {
  const input = document.getElementById(inputId);
  if (!input) return;
  input.value = value;
  
  // Find the parent toggle grid associated with this input
  const container = document.querySelector(`[data-input-id="${inputId}"]`);
  if (!container) return;
  
  // Clear active state from other options and apply to the matching one
  container.querySelectorAll('.btn-toggle').forEach(btn => {
    if (btn.getAttribute('data-value') === value) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });
  
  // Dispatch change event to trigger downstream calculations
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
window.setToggleValue = setToggleValue;

function formatAge(ageMonths) {
  if (ageMonths <= 0) return '0 months';
  const years = Math.floor(ageMonths / 12);
  const months = ageMonths % 12;
  let str = '';
  if (years > 0) {
    str += `${years} ${years === 1 ? 'year' : 'years'}`;
  }
  if (months > 0) {
    if (str) str += ' ';
    str += `${months} ${months === 1 ? 'month' : 'months'}`;
  }
  return str;
}

function findCtrbMaster(make, mfgMonth, mfgYear, serialNo) {
  const m = parseInt(mfgMonth, 10);
  const y = parseInt(mfgYear, 10);
  const s = serialNo.trim();
  
  return state.ctrbLogs.find(log => {
    if (log.make === make && 
        parseInt(log.mfgMonth, 10) === m && 
        parseInt(log.mfgYear, 10) === y && 
        (log.serialNo || '').trim() === s) {
      return true;
    }
    
    // Constructed ID match
    const mmStr = m.toString().padStart(2, '0');
    const yyStr = y.toString().slice(-2);
    const expectedId = `${getCtrbMakeCode(make)}-${mmStr}${yyStr}-${s}`;
    if (log.ctrbId === expectedId) return true;
    
    // Legacy MM-YY-SerialNumber match
    const legacyNo = `${mmStr}-${yyStr}-${s}`;
    if ((log.ctrbNo || '').trim() === legacyNo && log.make === make) return true;
    
    return false;
  });
}

function getActiveJob(ctrbNoOrId) {
  if (!ctrbNoOrId) return null;
  return state.ctrbs.find(c => 
    ((c.jobId || '').trim() === ctrbNoOrId.trim() || 
     (c.ctrbNo || '').trim() === ctrbNoOrId.trim() || 
     (c.ctrbId || '').trim() === ctrbNoOrId.trim()) && 
    c.status !== 'mounted' && 
    c.status !== 'visual_rejected'
  );
}

// Returns official Indian Railways G-81 tolerances
function getLimits(ctrbClass, make) {
  if (ctrbClass === 'K') {
    return {
      coneBoreMax: 157.175,
      coneOutRoundMax: 0.076,
      cageFlangeGapMax: 2.3,
      cagePocketGapMax: 1.5,
      cupODMin: 249.555,
      cupODRoundMax: 0.127,
      cupCBMin: 237.998,
      cupCBMax: 238.252,
      cupCBRoundMax: 0.127,
      spacerParallelMax: 0.025,
      backingRingMax: 191.211,
      greaseMin: 370,
      greaseMax: 410,
      greaseTarget: 390
    };
  } else {
    // Default Class E
    return {
      coneBoreMax: 144.488,
      coneOutRoundMax: 0.076,
      cageFlangeGapMax: 2.3,
      cagePocketGapMax: 1.5,
      cupODMin: 220.345,
      cupODRoundMax: 0.127,
      cupCBMin: 209.423,
      cupCBMax: 209.677,
      cupCBRoundMax: 0.127,
      spacerParallelMax: 0.025,
      backingRingMax: make === 'SKF' ? 178.562 : 178.511,
      greaseMin: 370,
      greaseMax: 410,
      greaseTarget: 390
    };
  }
}

// ==========================================
// SESSION MANAGEMENT (LOGIN / LOGOUT / TABLET CONTROLS)
// ==========================================

function applyRoleRestrictions(role) {
  const allNavItems = document.querySelectorAll('.nav-menu .nav-item');
  
  // Hide all by default
  allNavItems.forEach(item => {
    item.style.display = 'none';
  });

  // Role-based visibility mappings
  let allowedSections = [];
  let defaultSection = 'dashboard';

  if (role === 'registration') {
    allowedSections = ['ctrb-lifecycle'];
    defaultSection = 'ctrb-lifecycle';
  } else if (role === 'inspection') {
    allowedSections = ['module-2a', 'module-2b', 'module-2c'];
    defaultSection = 'module-2a';
  } else if (role === 'baker') {
    allowedSections = ['baker'];
    defaultSection = 'baker';
  } else if (role === 'assembly') {
    allowedSections = ['dimensions', 'mounting'];
    defaultSection = 'dimensions';
  } else if (role === 'admin') {
    allowedSections = ['dashboard', 'ctrb-lifecycle', 'module-2a', 'module-2b', 'module-2c', 'baker', 'dimensions', 'mounting', 'tracking', 'rejections'];
    defaultSection = 'dashboard';
  } else if (role === 'super_admin') {
    allowedSections = ['sa-hot-axle', 'sa-date-logs', 'sa-reports'];
    defaultSection = 'sa-hot-axle';
  } else {
    allowedSections = ['dashboard', 'ctrb-lifecycle', 'module-2a', 'module-2b', 'module-2c', 'baker', 'dimensions', 'mounting', 'tracking', 'rejections'];
    defaultSection = 'dashboard';
  }

  // Hide shop-floor Baker WebSocket pill and Load Demo Data button for log-only Super Admin
  const bakerPill = document.getElementById('baker-connection-panel');
  if (bakerPill) {
    bakerPill.style.display = role === 'super_admin' ? 'none' : '';
  }
  const mockDataBtn = document.getElementById('btn-mock-data');
  if (mockDataBtn) {
    mockDataBtn.style.display = role === 'super_admin' ? 'none' : '';
  }

  // Show/hide Admin pending deletions card
  const deletionsCard = document.getElementById('admin-pending-deletions-card');
  if (deletionsCard) {
    if (role === 'admin') {
      deletionsCard.style.display = 'block';
      if (typeof loadPendingDeleteRequests === 'function') loadPendingDeleteRequests();
    } else {
      deletionsCard.style.display = 'none';
    }
  }

  // Show/hide Admin pending duplicates card
  const duplicatesCard = document.getElementById('admin-pending-duplicates-card');
  if (duplicatesCard) {
    if (role === 'admin') {
      duplicatesCard.style.display = 'block';
      if (typeof loadPendingDuplicateRequests === 'function') loadPendingDuplicateRequests();
    } else {
      duplicatesCard.style.display = 'none';
    }
  }

  // Show only allowed nav items
  allNavItems.forEach(item => {
    const sec = item.getAttribute('data-section');
    if (allowedSections.includes(sec)) {
      item.style.display = 'block';
    }
  });

  // Route directly to the default allowed section
  const targetNav = document.querySelector(`.nav-menu .nav-item[data-section="${defaultSection}"]`);
  if (targetNav) {
    targetNav.click();
  }
}

function checkSession() {
  const loginContainer = document.getElementById('login-container');
  const appWorkspace = document.getElementById('app-workspace');

  try {
    const session = localStorage.getItem('ctrb_tracker_session');
    if (session && session !== 'null' && session !== 'undefined') {
      const user = JSON.parse(session);
      if (user && user.username) {
        loginContainer.classList.remove('active');
        appWorkspace.style.display = 'flex';
        
        // Update profile brief on dashboard
        const usrEl = document.getElementById('active-session-username');
        const roleEl = document.getElementById('active-session-role');
        const timeEl = document.getElementById('active-session-timestamp');
        
        if (usrEl) usrEl.innerText = user.username;
        if (roleEl) roleEl.innerText = user.role || 'workman';
        if (timeEl) timeEl.innerText = "Logged in: " + (user.loginTime || '');
        
        autoFillUserFields(user);
        initStorage();
        applyRoleRestrictions(user.role);
        return;
      }
    }
  } catch (err) {
    console.error('Error parsing session data:', err);
    localStorage.removeItem('ctrb_tracker_session');
  }

  // Clear fields and fallback to login view if session missing or corrupt
  loginContainer.classList.add('active');
  appWorkspace.style.display = 'none';
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  const role = document.getElementById('login-role').value;
  const submitBtn = e.target.querySelector('button[type="submit"]');

  if (!username || !password) {
    showToast('Please enter both Workman / JE / SSE ID and password.', 'warning');
    return;
  }

  if (submitBtn) submitBtn.disabled = true;
  try {
    const res = await apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, role })
    });

    const loginTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const session = {
      username: res.user.username,
      role: res.user.role,
      displayName: res.user.displayName,
      token: res.token,
      loginTime
    };

    localStorage.setItem('ctrb_tracker_session', JSON.stringify(session));
    showToast(`Welcome back, ${session.username}!`, 'success');
    checkSession();
  } catch (err) {
    console.error('Login failed:', err);
    showToast(err.message || 'Authentication failed. Check credentials and role.', 'danger');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

document.getElementById('btn-logout').addEventListener('click', () => {
  if (typeof stopLiveSync === 'function') stopLiveSync();
  localStorage.removeItem('ctrb_tracker_session');
  showToast('Logged out of workshop session.', 'info');
  checkSession();
});

// Auto-fill active credentials into form fields
function autoFillUserFields(user) {
  const name = user.username;
  
  // Dismantling
  const dismantleWorker = document.getElementById('dismantle-worker-id');
  if (dismantleWorker) dismantleWorker.value = name;
  
  // Visual Inspection
  const visualWorker = document.getElementById('visual-worker-id');
  if (visualWorker) visualWorker.value = name;
  
  // Dimension Sheet SSE/JE sign-off and assembler
  const dimensionWorker = document.getElementById('dimension-worker-id');
  if (dimensionWorker) dimensionWorker.value = name;
  
  const signAssembled = document.getElementById('sign-assembled');
  if (signAssembled) signAssembled.value = '';
  const signCupChecked = document.getElementById('sign-cup-checked');
  if (signCupChecked) signCupChecked.value = '';
  const signConeChecked = document.getElementById('sign-cone-checked');
  if (signConeChecked) signConeChecked.value = '';
  const signGauging = document.getElementById('sign-gauging');
  if (signGauging) signGauging.value = '';
  const signMatching = document.getElementById('sign-matching');
  if (signMatching) signMatching.value = '';
  const signGreasing = document.getElementById('sign-greasing');
  if (signGreasing) signGreasing.value = '';
  const signSealPress = document.getElementById('sign-seal-press');
  if (signSealPress) signSealPress.value = '';
  
  const signSseJe = document.getElementById('sign-sse-je');
  if (signSseJe) {
    if (user.role === 'inspector') {
      signSseJe.value = name;
    } else {
      signSseJe.value = 'SSE-MALHOTRA'; // Fallback default supervisor
    }
  }

  // Mounting Workman ID
  const mountWorker = document.getElementById('mount-worker-id');
  if (mountWorker) mountWorker.value = name;
  const mountOperator = document.getElementById('mount-operator');
  if (mountOperator) mountOperator.value = name;
}

// Tablet and mobile sidebar toggling
const sidebarToggleBtn = document.getElementById('sidebar-toggle-btn');
const sidebarPanel = document.getElementById('sidebar-panel');

if (sidebarToggleBtn && sidebarPanel) {
  sidebarToggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    sidebarPanel.classList.toggle('open');
  });

  // Close sidebar on tapping screen or menu links
  document.addEventListener('click', (e) => {
    if (sidebarPanel.classList.contains('open') && !sidebarPanel.contains(e.target) && e.target !== sidebarToggleBtn) {
      sidebarPanel.classList.remove('open');
    }
  });

  document.querySelectorAll('.sidebar .nav-item').forEach(item => {
    item.addEventListener('click', () => {
      sidebarPanel.classList.remove('open');
    });
  });
}

// ==========================================
// LIVE MULTI-LOGIN SYNC & LOCAL STORAGE
// ==========================================

let liveSyncIntervalId = null;
let syncInFlight = false;
let lastSyncedSignature = '';

function syncStateFromServer({ silent = true } = {}) {
  if (syncInFlight) return Promise.resolve();
  syncInFlight = true;

  return apiJson('/api/state')
    .then(data => {
      if (!data || !Array.isArray(data.ctrbs)) return;
      const nextSig = JSON.stringify({
        c: data.ctrbs.length,
        cs: data.ctrbs.map(x => `${x.jobId}:${x.status}`).join('|'),
        m: (data.mounts || []).length,
        r: (data.rejections || []).length,
        l: (data.ctrbLogs || []).length,
        b: (data.bulkInventoryLogs || []).length,
        k: (data.coneInspectionLogs || []).length
      });

      const changed = nextSig !== lastSyncedSignature;
      lastSyncedSignature = nextSig;

      if (!changed && silent) return;

      state = data;
      safeLocalSet('ctrb_tracker_ctrbs', JSON.stringify(state.ctrbs));
      safeLocalSet('ctrb_tracker_mounts', JSON.stringify(state.mounts || []));
      safeLocalSet('ctrb_tracker_rejections', JSON.stringify(state.rejections || []));
      safeLocalSet('ctrb_tracker_ctrb_logs', JSON.stringify(state.ctrbLogs || []));
      safeLocalSet('ctrb_tracker_baker_measurements', JSON.stringify(state.bakerMeasurements || []));
      safeLocalSet('ctrb_tracker_bulk_inventory_logs', JSON.stringify(state.bulkInventoryLogs || []));
      safeLocalSet('ctrb_tracker_cone_inspection_logs', JSON.stringify(state.coneInspectionLogs || []));

      updateDashboardMetrics();
      renderQueues();
      populateDropdowns();
      renderDailyTally();
      if (!silent) renderCharts();
      updateBulkCountersUI();
      updateConePipelineUI();

      // Refresh Admin approval queues if logged in as admin
      try {
        const sess = JSON.parse(localStorage.getItem('ctrb_tracker_session') || '{}');
        if (sess.role === 'admin') {
          if (typeof loadPendingDeleteRequests === 'function') loadPendingDeleteRequests();
          if (typeof loadPendingDuplicateRequests === 'function') loadPendingDuplicateRequests();
        }
      } catch (_) {}
    })
    .catch(err => {
      if (!silent) {
        console.error('Backend state sync failed:', err);
        showToast(`Backend sync error: ${err.message}. Showing cached data.`, 'warning');
      }
    })
    .finally(() => {
      syncInFlight = false;
    });
}
window.syncStateFromServer = syncStateFromServer;

function startLiveSync() {
  if (liveSyncIntervalId) return;
  liveSyncIntervalId = setInterval(() => {
    if (document.visibilityState === 'visible' && localStorage.getItem('ctrb_tracker_session')) {
      syncStateFromServer({ silent: true });
    }
  }, 15000);
}

function stopLiveSync() {
  if (liveSyncIntervalId) {
    clearInterval(liveSyncIntervalId);
    liveSyncIntervalId = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && localStorage.getItem('ctrb_tracker_session')) {
    syncStateFromServer({ silent: true });
  }
});

function initStorage() {
  const localCtrbs = localStorage.getItem('ctrb_tracker_ctrbs');
  const localMounts = localStorage.getItem('ctrb_tracker_mounts');
  const localRejections = localStorage.getItem('ctrb_tracker_rejections');
  const localCtrbLogs = localStorage.getItem('ctrb_tracker_ctrb_logs');
  const localBakerMeas = localStorage.getItem('ctrb_tracker_baker_measurements');
  const localBulkLogs = localStorage.getItem('ctrb_tracker_bulk_inventory_logs');
  const localConeLogs = localStorage.getItem('ctrb_tracker_cone_inspection_logs');

  try {
    if (localCtrbs && localCtrbs !== 'undefined' && localCtrbs !== 'null') {
      const parsed = JSON.parse(localCtrbs);
      if (Array.isArray(parsed)) state.ctrbs = parsed;
    }
  } catch (e) { console.error('Failed to parse localCtrbs', e); }

  try {
    if (localMounts && localMounts !== 'undefined' && localMounts !== 'null') {
      const parsed = JSON.parse(localMounts);
      if (Array.isArray(parsed)) state.mounts = parsed;
    }
  } catch (e) { console.error('Failed to parse localMounts', e); }

  try {
    if (localRejections && localRejections !== 'undefined' && localRejections !== 'null') {
      const parsed = JSON.parse(localRejections);
      if (Array.isArray(parsed)) state.rejections = parsed;
    }
  } catch (e) { console.error('Failed to parse localRejections', e); }

  try {
    if (localCtrbLogs && localCtrbLogs !== 'undefined' && localCtrbLogs !== 'null') {
      const parsed = JSON.parse(localCtrbLogs);
      if (Array.isArray(parsed)) state.ctrbLogs = parsed;
    }
  } catch (e) { console.error('Failed to parse localCtrbLogs', e); }

  try {
    if (localBakerMeas && localBakerMeas !== 'undefined' && localBakerMeas !== 'null') {
      const parsed = JSON.parse(localBakerMeas);
      if (Array.isArray(parsed)) state.bakerMeasurements = parsed;
    }
  } catch (e) { console.error('Failed to parse localBakerMeas', e); }

  try {
    if (localBulkLogs && localBulkLogs !== 'undefined' && localBulkLogs !== 'null') {
      const parsed = JSON.parse(localBulkLogs);
      if (Array.isArray(parsed)) state.bulkInventoryLogs = parsed;
    }
  } catch (e) { console.error('Failed to parse localBulkLogs', e); }

  try {
    if (localConeLogs && localConeLogs !== 'undefined' && localConeLogs !== 'null') {
      const parsed = JSON.parse(localConeLogs);
      if (Array.isArray(parsed)) state.coneInspectionLogs = parsed;
    }
  } catch (e) { console.error('Failed to parse localConeLogs', e); }

  // Sync state from SQLite backend
  syncStateFromServer({ silent: false });
  startLiveSync();

  // Set default manual dates on export dashboard panel (this month)
  const d = new Date();
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const start = `${y}-${m.toString().padStart(2, '0')}-01`;
  const end = new Date(y, m, 0).toISOString().split('T')[0];
  
  if (document.getElementById('export-from-date')) {
    document.getElementById('export-from-date').value = start;
    document.getElementById('export-to-date').value = end;
  }

  updateDashboardMetrics();
  renderQueues();
  populateDropdowns();
  renderDailyTally();
}

function safeLocalSet(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch (e) {
    console.warn(`[Storage] Skipping local cache for ${key}:`, e.message);
  }
}

function saveToStorage() {
  safeLocalSet('ctrb_tracker_ctrbs', JSON.stringify(state.ctrbs));
  safeLocalSet('ctrb_tracker_mounts', JSON.stringify(state.mounts));
  safeLocalSet('ctrb_tracker_rejections', JSON.stringify(state.rejections));
  safeLocalSet('ctrb_tracker_ctrb_logs', JSON.stringify(state.ctrbLogs));
  
  updateDashboardMetrics();
  renderQueues();
  populateDropdowns();
  renderCharts();
  renderDailyTally();
}

// ==========================================
// TOAST NOTIFICATIONS
// ==========================================
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  
  let icon = 'info';
  if (type === 'success') icon = 'check-circle';
  if (type === 'danger') icon = 'alert-octagon';
  if (type === 'warning') icon = 'alert-triangle';

  toast.innerHTML = `
    <i data-lucide="${icon}"></i>
    <span>${message}</span>
  `;
  container.appendChild(toast);
  safeCreateIcons();

  setTimeout(() => {
    toast.style.animation = 'slideIn 0.2s ease-out reverse';
    setTimeout(() => toast.remove(), 200);
  }, 4000);
}

// ==========================================
// NAVIGATION HANDLERS
// ==========================================

document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => {
    const targetSection = item.getAttribute('data-section');
    
    // Toggle active nav
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    item.classList.add('active');

    // Toggle visible section
    document.querySelectorAll('.page-section').forEach(section => {
      section.classList.remove('active');
      if (section.id === 'baker') {
        section.style.setProperty('display', 'none', 'important');
      } else {
        section.style.display = '';
      }
    });
    const activeSection = document.getElementById(targetSection);
    if (activeSection) {
      activeSection.classList.add('active');
      if (targetSection === 'baker') {
        activeSection.style.setProperty('display', 'block', 'important');
      }
    }

    const titles = {
      dashboard: { main: "Dashboard Overview", desc: "Overview of CTRB processing, dynamic report exporters, and tally totals." },
      "module-2a": { main: "Cup Inspection", desc: "Inspect Cup component for defects and log rejections." },
      "module-2b": { main: "Internals Sorting", desc: "Perform inspection and sorting for Spacers (Seals are tracked as must-change parts)." },
      "module-2c": { main: "Cone Inspection", desc: "Perform serialized quality checks and defect classification for Cone Assemblies." },
      baker: { main: "Baker Roundness & Cone Selection", desc: "Verify Cup roundness and select compatible Cone Assemblies (±5 year mfg limit) using Baker measurements." },
      dimensions: { main: "Dimension Sheet", desc: "Log manual inspection approvals/rejections (R/CTRB/OVERHAUL/01) and supervisor signatures." },
      mounting: { main: "Wheel Mounting", desc: "Verify mounting details and record measurements matching R/WS/BN-MNTG." },
      tracking: { main: "Search & Diagnostics", desc: "Query databases, audit signed-off worksheets, and diagnose Hot Axles." },
      "ctrb-lifecycle": { main: "CTRB Registration & Lifecycle Log", desc: "Register CTRB, calculate exact lifecycle age limit (20-year limit), and view chronology logs." },
      rejections: { main: "Rejections Database", desc: "View history of scrapped components and defect classifications." },
      "sa-hot-axle": { main: "Hot Axle Inquiry & Traceability", desc: "Higher Authority log-only dossier: search by Axle, Wheel, or CTRB number with one-click share & download." },
      "sa-date-logs": { main: "Date-Wise Executive Logs", desc: "Concise workshop KPIs and drill-downs for Today, 15 Days, 1 Month, or any custom date range." },
      "sa-reports": { main: "Custom Report Generator", desc: "Generate customizable Age-Wise, Cause-Wise, Hot Axle, Consumables, and Accountability reports." }
    };
    
    document.getElementById('current-page-title').innerText = titles[targetSection].main;
    document.getElementById('current-page-desc').innerText = titles[targetSection].desc;

    if (targetSection.startsWith('sa-') && window.SuperAdminPortal && typeof window.SuperAdminPortal.onSectionActivated === 'function') {
      window.SuperAdminPortal.onSectionActivated(targetSection);
    }

    // Reset viewport scroll position on tab switch
    const mainContentEl = document.querySelector('.main-content');
    if (mainContentEl) mainContentEl.scrollTop = 0;

    // Pull latest server state silently when switching sections so cross-login changes appear immediately
    if (typeof syncStateFromServer === 'function') {
      syncStateFromServer({ silent: true });
    }

    if (targetSection === 'dashboard') {
      renderCharts();
      renderDailyTally();
    }
    if (targetSection === 'module-2b') {
      if (typeof updateBulkCountersUI === 'function') {
        updateBulkCountersUI();
      }
      if (typeof loadSpacerDraft === 'function') {
        loadSpacerDraft();
      }
    }
    if (targetSection === 'module-2c') {
      if (typeof updateConePipelineUI === 'function') {
        updateConePipelineUI();
      }
    }
    if (targetSection === 'rejections') {
      fetchLogSummaries();
    }
  });
});

function showSection(sectionId) {
  const targetNav = document.querySelector(`.nav-menu .nav-item[data-section="${sectionId}"]`);
  if (targetNav) {
    targetNav.click();
  }
}

// ==========================================
// DEMO DATA LOADER (IR Standards & Worksheets)
// ==========================================
document.getElementById('btn-mock-data').addEventListener('click', () => {
  loadDemoData();
});

function loadDemoData() {
  const demoCtrbs = [
    {
      ctrbNo: "NBC-08-21-4491",
      make: "NBC",
      ctrbClass: "E",
      dismantleDate: "2026-07-01",
      mfgMonth: 8,
      mfgYear: 2021,
      ageMonths: 59,
      status: "mounted",
      dismantleRemarks: "Normal overhaul cycle.",
      dismantleWorkerId: "WRK-201",
      visualWorkerId: "WRK-114",
      dimensionWorkerId: "WRK-302",
      mountingWorkerId: "WRK-505",
      visualDetails: {
        cup_surface: "ok", cup_raceways: "ok", cup_wear_band: "ok",
        cone_left: "ok", cone_right: "ok",
        seal_wear_ring: "ok", wear_ring_fit: "ok", backing_ring_vent: "ok",
        cap_surface_c: "ok", capscrew_threads: "ok", axle_threads: "ok",
        threads_lubricated: "ok", packing_check: "ok"
      },
      sheetDetails: {
        cupODL: 220.485, cupODLStatus: "Accept",
        cupODR: 220.480, cupODRStatus: "Accept",
        cupCBL: 209.512, cupCBLStatus: "Accept",
        cupCBR: 209.510, cupCBRStatus: "Accept",
        cupDefectsLStatus: "Accept",
        cupDefectsRStatus: "Accept",
        coneBore: 144.472, coneBoreStatus: "Accept",
        conePocketGap: 1.1, conePocketGapStatus: "Accept",
        coneFlangeGap: 1.8, coneFlangeGapStatus: "Accept",
        coneDefectsStatus: "Accept",
        sealRingStatus: "Accept",
        spacerParallel: 0.015, spacerParallelStatus: "Accept",
        lateralPlay: 0.58, playStatus: "Accept",
        greaseWeight: 395, greaseStatus: "Accept",
        greaseMake: "Servogem RR3",
        remark: "Passed, clean overhaul",
        playDevice: "hand",
        date: "2026-07-01"
      },
      signatures: {
        assembled: "WRK-210",
        cupChecked: "WRK-114",
        coneChecked: "WRK-116",
        gauging: "WRK-302",
        matching: "WRK-302",
        greasing: "WRK-410",
        sealPress: "WRK-415",
        sseJe: "SSE-MALHOTRA"
      },
      mountingDetails: { wheelNo: "W-9051", axleNo: "AX-5531", side: "left", date: "2026-07-12" }
    },
    {
      ctrbNo: "SKF-12-14-1029",
      make: "SKF",
      ctrbClass: "E",
      dismantleDate: "2026-07-01",
      mfgMonth: 12,
      mfgYear: 2014,
      ageMonths: 139,
      status: "visual_rejected",
      dismantleRemarks: "Service life exceeded 10 years.",
      dismantleWorkerId: "WRK-201",
      visualWorkerId: "WRK-114",
      dimensionWorkerId: null,
      mountingWorkerId: null,
      visualDetails: null,
      dimensions: null,
      mountingDetails: null
    },
    {
      ctrbNo: "TIM-02-23-9912",
      make: "Timken",
      ctrbClass: "E",
      dismantleDate: "2026-07-10",
      mfgMonth: 2,
      mfgYear: 2023,
      ageMonths: 41,
      status: "mounted",
      dismantleRemarks: "Clean dismantle.",
      dismantleWorkerId: "WRK-205",
      visualWorkerId: "WRK-116",
      dimensionWorkerId: "WRK-305",
      mountingWorkerId: "WRK-505",
      visualDetails: {
        cup_surface: "ok", cup_raceways: "ok", cup_wear_band: "ok",
        cone_left: "ok", cone_right: "ok",
        seal_wear_ring: "ok", wear_ring_fit: "ok", backing_ring_vent: "ok",
        cap_surface_c: "ok", capscrew_threads: "ok", axle_threads: "ok",
        threads_lubricated: "ok", packing_check: "ok"
      },
      sheetDetails: {
        cupODL: 220.510, cupODLStatus: "Accept",
        cupODR: 220.505, cupODRStatus: "Accept",
        cupCBL: 209.580, cupCBLStatus: "Accept",
        cupCBR: 209.575, cupCBRStatus: "Accept",
        cupDefectsLStatus: "Accept",
        cupDefectsRStatus: "Accept",
        coneBore: 144.465, coneBoreStatus: "Accept",
        conePocketGap: 1.2, conePocketGapStatus: "Accept",
        coneFlangeGap: 1.9, coneFlangeGapStatus: "Accept",
        coneDefectsStatus: "Accept",
        sealRingStatus: "Accept",
        spacerParallel: 0.012, spacerParallelStatus: "Accept",
        lateralPlay: 0.64, playStatus: "Accept",
        greaseWeight: 400, greaseStatus: "Accept",
        greaseMake: "Mobilith SHC 100",
        remark: "Tolerances normal",
        playDevice: "hand",
        date: "2026-07-10"
      },
      signatures: {
        assembled: "WRK-212",
        cupChecked: "WRK-116",
        coneChecked: "WRK-116",
        gauging: "WRK-305",
        matching: "WRK-305",
        greasing: "WRK-410",
        sealPress: "WRK-415",
        sseJe: "SSE-MALHOTRA"
      },
      mountingDetails: { wheelNo: "W-9051", axleNo: "AX-5531", side: "right", date: "2026-07-12" }
    },
    {
      ctrbNo: "FAG-05-22-3321",
      make: "FAG",
      ctrbClass: "E",
      dismantleDate: "2026-07-12",
      mfgMonth: 5,
      mfgYear: 2022,
      ageMonths: 50,
      status: "visual_passed",
      dismantleRemarks: "POH overhaul.",
      dismantleWorkerId: "WRK-201",
      visualWorkerId: "WRK-114",
      dimensionWorkerId: null,
      mountingWorkerId: null,
      visualDetails: {
        cup_surface: "ok", cup_raceways: "ok", cup_wear_band: "ok",
        cone_left: "ok", cone_right: "ok",
        seal_wear_ring: "ok", wear_ring_fit: "ok", backing_ring_vent: "ok",
        cap_surface_c: "ok", capscrew_threads: "ok", axle_threads: "ok",
        threads_lubricated: "ok", packing_check: "ok"
      },
      dimensions: null,
      mountingDetails: null
    },
    {
      ctrbNo: "TIM-11-24-K003",
      make: "Timken",
      ctrbClass: "K",
      dismantleDate: "2026-07-13",
      mfgMonth: 11,
      mfgYear: 2024,
      ageMonths: 20,
      status: "dimension_passed",
      dismantleRemarks: "Class K bearing.",
      dismantleWorkerId: "WRK-205",
      visualWorkerId: "WRK-116",
      dimensionWorkerId: "WRK-305",
      mountingWorkerId: null,
      visualDetails: {
        cup_surface: "ok", cup_raceways: "ok", cup_wear_band: "ok",
        cone_left: "ok", cone_right: "ok",
        seal_wear_ring: "ok", wear_ring_fit: "ok", backing_ring_vent: "ok",
        cap_surface_c: "ok", capscrew_threads: "ok", axle_threads: "ok",
        threads_lubricated: "ok", packing_check: "ok"
      },
      sheetDetails: {
        cupODL: 249.610, cupODLStatus: "Accept",
        cupODR: 249.605, cupODRStatus: "Accept",
        cupCBL: 238.115, cupCBLStatus: "Accept",
        cupCBR: 238.110, cupCBRStatus: "Accept",
        cupDefectsLStatus: "Accept",
        cupDefectsRStatus: "Accept",
        coneBore: 157.145, coneBoreStatus: "Accept",
        conePocketGap: 1.0, conePocketGapStatus: "Accept",
        coneFlangeGap: 1.8, coneFlangeGapStatus: "Accept",
        coneDefectsStatus: "Accept",
        sealRingStatus: "Accept",
        spacerParallel: 0.012, spacerParallelStatus: "Accept",
        lateralPlay: 0.60, playStatus: "Accept",
        greaseWeight: 385, greaseStatus: "Accept",
        greaseMake: "Mobilith SHC 100",
        remark: "Class K worksheet check",
        playDevice: "hand",
        date: "2026-07-13"
      },
      signatures: {
        assembled: "WRK-205",
        cupChecked: "WRK-116",
        coneChecked: "WRK-116",
        gauging: "WRK-305",
        matching: "WRK-305",
        greasing: "WRK-410",
        sealPress: "WRK-415",
        sseJe: "JE-SHARMA"
      },
      mountingDetails: null
    },
    {
      ctrbNo: "KOY-06-24-1102",
      make: "KOYO",
      ctrbClass: "E",
      dismantleDate: "2026-07-15",
      mfgMonth: 6,
      mfgYear: 2024,
      ageMonths: 25,
      status: "dismantled",
      dismantleRemarks: "Pending check.",
      dismantleWorkerId: "WRK-201",
      visualWorkerId: null,
      dimensionWorkerId: null,
      mountingWorkerId: null,
      visualDetails: null,
      dimensions: null,
      mountingDetails: null
    }
  ];

  const demoMounts = [
    {
      wheelNo: "W-9051",
      axleNo: "AX-5531",
      mountDate: "2026-07-12",
      operator: "M. P. Sharma",
      mountingWorkerId: "WRK-505",
      ctrbLeft: "NBC-08-21-4491",
      makeL: "NBC",
      sdL: 178.585,
      jd1L: 144.545,
      jd2L: 144.542,
      jd3L: 144.548,
      pressL: 52,
      playL: 0.12,
      
      ctrbRight: "TIM-02-23-9912",
      makeR: "Timken",
      sdR: 178.590,
      jd1R: 144.540,
      jd2R: 144.546,
      jd3R: 144.544,
      pressR: 50,
      playR: 0.10,
      
      status: "hot_axle",
      hotAxleReportedDate: "2026-07-15"
    }
  ];

  const demoRejections = [
    {
      id: "rej-1",
      date: "2026-07-01",
      ctrbNo: "SKF-12-14-1029",
      make: "SKF",
      component: "Outer Ring (Cup)",
      defect: "Scrapped on Age Limit (>10 Years)",
      phase: "Dismantling"
    },
    {
      id: "rej-2",
      date: "2026-07-05",
      ctrbNo: "FAG-05-22-3321",
      make: "FAG",
      component: "Backing Ring Vent Holes",
      defect: "Vent Holes Present - Discarded (Inspected by WRK-114)",
      phase: "Visual"
    }
  ];

  const demoCtrbLogs = [
    {
      ctrbNo: "05-04-12345",
      make: "Timken",
      regDate: "2026-07-22",
      calculatedAge: 266,
      status: "Rejected"
    },
    {
      ctrbNo: "05-04-12345",
      make: "Timken",
      regDate: "2024-05-10",
      calculatedAge: 240,
      status: "Accepted"
    },
    {
      ctrbNo: "09-12-88229",
      make: "SKF",
      regDate: "2026-07-22",
      calculatedAge: 166,
      status: "Accepted"
    }
  ];

  state.ctrbs = demoCtrbs;
  state.mounts = demoMounts;
  state.rejections = demoRejections;
  state.ctrbLogs = demoCtrbLogs;

  saveToStorage();
  showToast('Standard G-81 Overhaul Demo data loaded!', 'success');
  
  // Re-run session profile checks
  const session = localStorage.getItem('ctrb_tracker_session');
  if (session) autoFillUserFields(JSON.parse(session));
}

// ==========================================
// PHASE 2: DISMANTLING/VISUAL INSPECTION
// ==========================================

const visualSelect = document.getElementById('visual-ctrb-select');
const visualWorkerInput = document.getElementById('visual-worker-id');
const visualWrapper = document.getElementById('visual-inspection-wrapper');

let currentVisualStep = 1;

function setVisualTab(step) {
  let stepNum = 1;
  if (typeof step === 'number') stepNum = step;
  else if (typeof step === 'string') {
    if (step.includes('cone')) stepNum = 2;
    else if (step.includes('spacer')) stepNum = 3;
    else if (step.includes('auxiliary') || step.includes('endcap')) stepNum = 4;
    else if (step.includes('prep') || step.includes('mandatory')) stepNum = 5;
  }
  
  currentVisualStep = stepNum;
  
  let panelId = 'hub';
  if (stepNum === 1) panelId = 'panel-cup';
  else if (stepNum === 2) panelId = 'panel-cone-left';
  else if (stepNum === 3) panelId = 'panel-spacer';
  else if (stepNum === 4) panelId = 'panel-auxiliary';
  else if (stepNum === 5) panelId = 'panel-mandatory-renewals';

  window.openInspectionSection(panelId);
}
window.setVisualTab = setVisualTab;

function isVisualStepComplete(step) {
  if (step === 1) {
    const cupGroup = document.querySelector('[data-comp="cup"]');
    if (!cupGroup) return false;
    const isOk = cupGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const isDefect = cupGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    if (!isOk && !isDefect) return false;
    if (isDefect) {
      const selects = document.querySelectorAll('.cup-reject-reason-select');
      const selectedValues = Array.from(selects).map(s => s.value).filter(v => v !== "");
      if (selectedValues.length === 0) return false;
      if (selectedValues.includes('Other')) {
        const remarksEl = document.getElementById('cup-reject-remarks');
        if (!remarksEl || !remarksEl.value.trim()) return false;
      }
    }
    return true;
  }
  return true;
}
window.isVisualStepComplete = isVisualStepComplete;

function updateHubStatusAndSummary(ctrbNo) {
  console.log("Updating Hub status badges & summary metrics...");
  
  const getBadgeClassAndText = (isStepComplete, compName) => {
    if (!isStepComplete) return { text: 'Pending', cls: 'badge-pending' };
    const compEl = document.querySelector(`[data-comp="${compName}"]`);
    if (compEl && compEl.querySelector('.toggle-btn.defect').classList.contains('active')) {
      return { text: 'Rejected', cls: 'badge-rejected' };
    }
    return { text: 'Accepted', cls: 'badge-accepted' };
  };

  // 1. Update Cup badge
  const cupBadge = document.getElementById('badge-cup');
  if (cupBadge) {
    const status = getBadgeClassAndText(isVisualStepComplete(1), 'cup');
    cupBadge.innerText = status.text;
    cupBadge.className = 'hub-status-badge ' + status.cls;
    
    // Cup scrap warning visibility
    const warn = document.getElementById('cup-scrap-warning');
    const reasonWrapper = document.getElementById('rejection-cause-cup-wrapper');
    const isDefect = document.querySelector('[data-comp="cup"] .toggle-btn.defect')?.classList.contains('active');
    if (warn) warn.style.display = isDefect ? 'flex' : 'none';
    if (reasonWrapper) reasonWrapper.style.display = isDefect ? 'block' : 'none';
  }

  // 2. Update Left Cone badge
  const leftConeBadge = document.getElementById('badge-cone-left');
  if (leftConeBadge) {
    const group = document.querySelector('[data-comp="cone_left"]');
    const ok = group?.querySelector('.toggle-btn.ok').classList.contains('active');
    const def = group?.querySelector('.toggle-btn.defect').classList.contains('active');
    const isLeftComplete = (ok || def);

    if (!isLeftComplete) {
      leftConeBadge.innerText = 'Pending';
      leftConeBadge.className = 'hub-status-badge badge-pending';
    } else if (def) {
      leftConeBadge.innerText = 'Rejected';
      leftConeBadge.className = 'hub-status-badge badge-rejected';
    } else {
      leftConeBadge.innerText = 'Accepted';
      leftConeBadge.className = 'hub-status-badge badge-accepted';
    }
    
    // Toggle reason wrapper
    const wrapper = document.getElementById('rejection-cause-cone-left-wrapper');
    if (wrapper) wrapper.style.display = def ? 'flex' : 'none';
  }

  // 3. Update Right Cone badge
  const rightConeBadge = document.getElementById('badge-cone-right');
  if (rightConeBadge) {
    const group = document.querySelector('[data-comp="cone_right"]');
    const ok = group?.querySelector('.toggle-btn.ok').classList.contains('active');
    const def = group?.querySelector('.toggle-btn.defect').classList.contains('active');
    const isRightComplete = (ok || def);

    if (!isRightComplete) {
      rightConeBadge.innerText = 'Pending';
      rightConeBadge.className = 'hub-status-badge badge-pending';
    } else if (def) {
      rightConeBadge.innerText = 'Rejected';
      rightConeBadge.className = 'hub-status-badge badge-rejected';
    } else {
      rightConeBadge.innerText = 'Accepted';
      rightConeBadge.className = 'hub-status-badge badge-accepted';
    }
    
    // Toggle reason wrapper
    const wrapper = document.getElementById('rejection-cause-cone-right-wrapper');
    if (wrapper) wrapper.style.display = def ? 'flex' : 'none';
  }

  // 4. Update Spacer badge
  const spacerBadge = document.getElementById('badge-spacer');
  if (spacerBadge) {
    const group = document.querySelector('[data-comp="spacer"]');
    const ok = group?.querySelector('.toggle-btn.ok').classList.contains('active');
    const def = group?.querySelector('.toggle-btn.defect').classList.contains('active');
    const reason = document.getElementById('reason-spacer').value;
    const isSpacerComplete = (ok || (def && reason));

    if (!isSpacerComplete) {
      spacerBadge.innerText = 'Pending';
      spacerBadge.className = 'hub-status-badge badge-pending';
    } else if (def) {
      spacerBadge.innerText = 'Rejected';
      spacerBadge.className = 'hub-status-badge badge-rejected';
    } else {
      spacerBadge.innerText = 'Accepted';
      spacerBadge.className = 'hub-status-badge badge-accepted';
    }
    
    // Toggle reason wrapper
    const wrapper = document.getElementById('rejection-cause-spacer-direct-wrapper');
    if (wrapper) wrapper.style.display = def ? 'block' : 'none';
  }

  // 5. Update Cap Screws & Aux Rings badge
  const auxBadge = document.getElementById('badge-auxiliary');
  if (auxBadge) {
    const isStep3Done = isVisualStepComplete(3);
    const isStep4Done = isVisualStepComplete(4);
    
    if (isStep3Done && isStep4Done) {
      const anyDefect = ['capscrew_threads', 'axle_threads', 'cap_surface_c', 'seal_wear_ring', 'wear_ring_fit', 'backing_ring_vent'].some(comp => {
        return document.querySelector(`[data-comp="${comp}"] .toggle-btn.defect`)?.classList.contains('active');
      });
      if (anyDefect) {
        auxBadge.innerText = 'Rejected';
        auxBadge.className = 'hub-status-badge badge-rejected';
      } else {
        auxBadge.innerText = 'Accepted';
        auxBadge.className = 'hub-status-badge badge-accepted';
      }
    } else {
      auxBadge.innerText = 'Pending';
      auxBadge.className = 'hub-status-badge badge-pending';
    }
    
    // Toggle reason wrappers
    const isAuxDef = ['seal_wear_ring', 'wear_ring_fit', 'backing_ring_vent'].some(comp => {
      return document.querySelector(`[data-comp="${comp}"] .toggle-btn.defect`)?.classList.contains('active');
    });
    const spacerRingWrapper = document.getElementById('rejection-cause-spacer-wrapper');
    if (spacerRingWrapper) spacerRingWrapper.style.display = isAuxDef ? 'block' : 'none';

    const isFastenerDef = ['capscrew_threads', 'axle_threads', 'cap_surface_c'].some(comp => {
      return document.querySelector(`[data-comp="${comp}"] .toggle-btn.defect`)?.classList.contains('active');
    });
    const fastenersWrapper = document.getElementById('rejection-cause-fasteners-wrapper');
    if (fastenersWrapper) fastenersWrapper.style.display = isFastenerDef ? 'block' : 'none';
  }

  // 6. Update Mandatory Renewals badge
  const renewalsBadge = document.getElementById('badge-mandatory-renewals');
  if (renewalsBadge) {
    const gs = document.getElementById('renew-grease-seals').checked;
    const lp = document.getElementById('renew-locking-plate').checked;
    const rg = document.getElementById('renew-rubber-gasket').checked;
    
    if (gs && lp && rg) {
      renewalsBadge.innerText = 'Completed';
      renewalsBadge.className = 'hub-status-badge badge-completed';
    } else {
      renewalsBadge.innerText = 'Pending';
      renewalsBadge.className = 'hub-status-badge badge-pending';
    }
  }

  // 7. Update Real-Time Live Summary metrics
  // Cones accepted / rejected
  let conesAccepted = 0;
  let conesRejected = 0;
  
  const leftConeOk = document.querySelector('[data-comp="cone_left"] .toggle-btn.ok')?.classList.contains('active');
  const leftConeDef = document.querySelector('[data-comp="cone_left"] .toggle-btn.defect')?.classList.contains('active');
  if (leftConeOk) conesAccepted++;
  if (leftConeDef) conesRejected++;

  const rightConeOk = document.querySelector('[data-comp="cone_right"] .toggle-btn.ok')?.classList.contains('active');
  const rightConeDef = document.querySelector('[data-comp="cone_right"] .toggle-btn.defect')?.classList.contains('active');
  if (rightConeOk) conesAccepted++;
  if (rightConeDef) conesRejected++;

  // Spacers accepted / rejected
  let spacersAccepted = 0;
  let spacersRejected = 0;
  const spacerOk = document.querySelector('[data-comp="spacer"] .toggle-btn.ok')?.classList.contains('active');
  const spacerDef = document.querySelector('[data-comp="spacer"] .toggle-btn.defect')?.classList.contains('active');
  if (spacerOk) spacersAccepted++;
  if (spacerDef) spacersRejected++;

  // Must-change parts consumed (null-safe for Phase 2A cup-only view)
  let mandatoryConsumed = 0;
  if (document.getElementById('renew-grease-seals')?.checked) mandatoryConsumed++;
  if (document.getElementById('renew-locking-plate')?.checked) mandatoryConsumed++;
  if (document.getElementById('renew-rubber-gasket')?.checked) mandatoryConsumed++;

  // Write values to summary banner if present
  const elConesAcc = document.getElementById('summary-cones-accepted');
  const elConesRej = document.getElementById('summary-cones-rejected');
  const elSpacersAcc = document.getElementById('summary-spacers-accepted');
  const elSpacersRej = document.getElementById('summary-spacers-rejected');
  const elRenewals = document.getElementById('summary-renewals-count');
  if (elConesAcc) elConesAcc.innerText = conesAccepted;
  if (elConesRej) elConesRej.innerText = conesRejected;
  if (elSpacersAcc) elSpacersAcc.innerText = spacersAccepted;
  if (elSpacersRej) elSpacersRej.innerText = spacersRejected;
  if (elRenewals) elRenewals.innerText = `${mandatoryConsumed} / 3`;

  // Overall CTRB status check
  const cupDef = document.querySelector('[data-comp="cup"] .toggle-btn.defect')?.classList.contains('active');
  const summaryStatus = document.getElementById('summary-ctrb-status');
  if (summaryStatus) {
    if (cupDef) {
      summaryStatus.innerText = 'SCRAPPED (Cup Rejected)';
      summaryStatus.className = 'summary-status-badge status-scrapped';
    } else {
      summaryStatus.innerText = 'OK (Proceed to Phase 3)';
      summaryStatus.className = 'summary-status-badge status-ok';
    }
  }

  // Update submit button disabled status
  const submitBtn = document.getElementById('btn-finalize-cup');
  if (submitBtn) {
    if (typeof window.evaluateCupFinalizeState === 'function') {
      window.evaluateCupFinalizeState();
    }
  }
}
window.updateHubStatusAndSummary = updateHubStatusAndSummary;

function updateVisualProgress() {
  const visualSelectEl = document.getElementById('visual-ctrb-select');
  const ctrbNo = visualSelectEl ? visualSelectEl.value : '';
  if (ctrbNo) {
    updateHubStatusAndSummary(ctrbNo);
  }
}
window.updateVisualProgress = updateVisualProgress;

function validateVisualStep(step) {
  if (step === 1) {
    const cupGroup = document.querySelector('[data-comp="cup"]');
    const isOk = cupGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const isDefect = cupGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    
    if (!isOk && !isDefect) {
      showToast('Please make a decision for the Cup.', 'warning');
      return false;
    }
    if (isDefect) {
      const selects = document.querySelectorAll('.cup-reject-reason-select');
      const selectedValues = Array.from(selects).map(s => s.value).filter(v => v !== "");
      if (selectedValues.length === 0) {
        showToast('Please select at least one defect cause for the Cup.', 'warning');
        return false;
      }
      if (selectedValues.includes('Other')) {
        const remarksEl = document.getElementById('cup-reject-remarks');
        if (!remarksEl || !remarksEl.value.trim()) {
          showToast('Please specify the other defect cause in the remarks field.', 'warning');
          if (remarksEl) remarksEl.focus();
          return false;
        }
      }
    }
  } else if (step === 2) {
    // Left Cone
    const lGroup = document.querySelector('[data-comp="cone_left"]');
    const lOk = lGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const lDef = lGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    if (!lOk && !lDef) {
      showToast('Please make a decision for the Left Cone Assembly.', 'warning');
      return false;
    }
    const lPocketGap = document.getElementById('visual-cone-left-pocket-gap').value;
    const lFlangeGap = document.getElementById('visual-cone-left-flange-gap').value;
    if ((lPocketGap === 'Reject' || lFlangeGap === 'Reject') && lOk) {
      showToast('Left Cone Assembly cannot be Approved if any of its gap checks are Rejected.', 'warning');
      return false;
    }
    if (lDef) {
      const part = document.getElementById('part-cone-left').value;
      const reason = document.getElementById('reason-cone-left').value;
      if (!part) {
        showToast('Please select the defective part for Left Cone Assembly.', 'warning');
        document.getElementById('part-cone-left').focus();
        return false;
      }
      if (!reason) {
        showToast('Please select the defect cause for Left Cone Assembly.', 'warning');
        document.getElementById('reason-cone-left').focus();
        return false;
      }
      if ((part === 'Other' || reason === 'Other') && !document.getElementById('remarks-cone-left').value.trim()) {
        showToast('Please specify details in remarks for Left Cone Assembly.', 'warning');
        document.getElementById('remarks-cone-left').focus();
        return false;
      }
    }

    // Right Cone
    const rGroup = document.querySelector('[data-comp="cone_right"]');
    const rOk = rGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const rDef = rGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    if (!rOk && !rDef) {
      showToast('Please make a decision for the Right Cone Assembly.', 'warning');
      return false;
    }
    const rPocketGap = document.getElementById('visual-cone-right-pocket-gap').value;
    const rFlangeGap = document.getElementById('visual-cone-right-flange-gap').value;
    if ((rPocketGap === 'Reject' || rFlangeGap === 'Reject') && rOk) {
      showToast('Right Cone Assembly cannot be Approved if any of its gap checks are Rejected.', 'warning');
      return false;
    }
    if (rDef) {
      const part = document.getElementById('part-cone-right').value;
      const reason = document.getElementById('reason-cone-right').value;
      if (!part) {
        showToast('Please select the defective part for Right Cone Assembly.', 'warning');
        document.getElementById('part-cone-right').focus();
        return false;
      }
      if (!reason) {
        showToast('Please select the defect cause for Right Cone Assembly.', 'warning');
        document.getElementById('reason-cone-right').focus();
        return false;
      }
      if ((part === 'Other' || reason === 'Other') && !document.getElementById('remarks-cone-right').value.trim()) {
        showToast('Please specify details in remarks for Right Cone Assembly.', 'warning');
        document.getElementById('remarks-cone-right').focus();
        return false;
      }
    }
  } else if (step === 3) {
    // Seal Wear Ring Outer Dia
    const swrGroup = document.querySelector('[data-comp="seal_wear_ring"]');
    const swrOk = swrGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const swrDef = swrGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    if (!swrOk && !swrDef) {
      showToast('Please make a decision for Seal Wear Ring Outer Dia.', 'warning');
      return false;
    }

    // Wear Ring Fitting
    const wrfGroup = document.querySelector('[data-comp="wear_ring_fit"]');
    const wrfOk = wrfGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const wrfDef = wrfGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    if (!wrfOk && !wrfDef) {
      showToast('Please make a decision for Wear Ring Fitting.', 'warning');
      return false;
    }

    // Backing Ring Vent Holes
    const brvGroup = document.querySelector('[data-comp="backing_ring_vent"]');
    const brvOk = brvGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const brvDef = brvGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    if (!brvOk && !brvDef) {
      showToast('Please make a decision for Backing Ring Vent Holes.', 'warning');
      return false;
    }

    if (swrDef || wrfDef || brvDef) {
      const reason = document.getElementById('reason-spacer-ring').value;
      if (!reason) {
        showToast('Please select a defect cause for Auxiliary Seals & Rings.', 'warning');
        document.getElementById('reason-spacer-ring').focus();
        return false;
      }
      if (reason === 'Other' && !document.getElementById('remarks-spacer-ring').value.trim()) {
        showToast('Please specify Spacer & BR remarks.', 'warning');
        document.getElementById('remarks-spacer-ring').focus();
        return false;
      }
    }
  } else if (step === 4) {
    // Machined Surface 'C'
    const mscGroup = document.querySelector('[data-comp="cap_surface_c"]');
    const mscOk = mscGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const mscDef = mscGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    if (!mscOk && !mscDef) {
      showToast('Please make a decision for Machined Surface \'C\'.', 'warning');
      return false;
    }

    // Cap Screws Threads
    const cstGroup = document.querySelector('[data-comp="capscrew_threads"]');
    const cstOk = cstGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const cstDef = cstGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    if (!cstOk && !cstDef) {
      showToast('Please make a decision for Cap Screws Threads.', 'warning');
      return false;
    }

    // Axle Holes Threads
    const ahtGroup = document.querySelector('[data-comp="axle_threads"]');
    const ahtOk = ahtGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const ahtDef = ahtGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    if (!ahtOk && !ahtDef) {
      showToast('Please make a decision for Axle Holes Threads.', 'warning');
      return false;
    }

    if (mscDef || cstDef || ahtDef) {
      const reason = document.getElementById('reason-fasteners').value;
      if (!reason) {
        showToast('Please select a defect cause for End Cap & Threads.', 'warning');
        document.getElementById('reason-fasteners').focus();
        return false;
      }
      if (reason === 'Other' && !document.getElementById('remarks-fasteners').value.trim()) {
        showToast('Please specify End Cap remarks.', 'warning');
        document.getElementById('remarks-fasteners').focus();
        return false;
      }
    }
  } else if (step === 5) {
    // Fasteners Prep
    const fpGroup = document.querySelector('[data-comp="threads_lubricated"]');
    const fpOk = fpGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const fpDef = fpGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    if (!fpOk && !fpDef) {
      showToast('Please verify Fasteners Prep.', 'warning');
      return false;
    }

    // Packing Check
    const pcGroup = document.querySelector('[data-comp="packing_check"]');
    const pcOk = pcGroup.querySelector('.toggle-btn.ok').classList.contains('active');
    const pcDef = pcGroup.querySelector('.toggle-btn.defect').classList.contains('active');
    if (!pcOk && !pcDef) {
      showToast('Please verify Packing Check.', 'warning');
      return false;
    }

    if (fpDef || pcDef) {
      const reason = document.getElementById('reason-prep').value;
      if (!reason) {
        showToast('Please select a defect cause for Prep Checklist.', 'warning');
        document.getElementById('reason-prep').focus();
        return false;
      }
      if (reason === 'Other' && !document.getElementById('remarks-prep').value.trim()) {
        showToast('Please specify Prep remarks.', 'warning');
        document.getElementById('remarks-prep').focus();
        return false;
      }
    }
  }
  return true;
}

function savePhase2Draft(ctrbId) {
  if (!ctrbId) return;
  const getToggleStatus = (compName) => {
    const grp = document.querySelector(`[data-comp="${compName}"]`);
    return grp && grp.querySelector('.toggle-btn.defect').classList.contains('active') ? 'defect' : 'ok';
  };
  const selects = document.querySelectorAll('.cup-reject-reason-select');
  const selectedReasons = Array.from(selects).map(s => s.value).filter(v => v !== "");
  const remarksVal = document.getElementById('cup-reject-remarks')?.value || '';
  const data = {
    cup: getToggleStatus('cup'),
    reasons_cup: selectedReasons,
    remarks_cup: remarksVal,
    workerId: document.getElementById('visual-worker-id')?.value || ''
  };
  localStorage.setItem('draft_phase2_' + ctrbId, JSON.stringify(data));
  updateVisualProgress();
}
window.savePhase2Draft = savePhase2Draft;

function loadPhase2Draft(ctrbId) {
  if (!ctrbId) return;
  const raw = localStorage.getItem('draft_phase2_' + ctrbId);
  if (!raw) {
    resetVisualToggles();
    const workerInput = document.getElementById('visual-worker-id');
    if (workerInput) workerInput.value = '';
    
    // Reset reasons container
    const reasonsContainer = document.getElementById('cup-reasons-container');
    if (reasonsContainer) {
      const rows = reasonsContainer.querySelectorAll('.reason-row');
      for (let i = 1; i < rows.length; i++) {
        rows[i].remove();
      }
      const firstSelect = reasonsContainer.querySelector('select');
      if (firstSelect) firstSelect.value = '';
    }

    const remarksEl = document.getElementById('cup-reject-remarks');
    if (remarksEl) remarksEl.value = '';
    const remarksGroup = document.getElementById('cup-reject-remarks-group');
    if (remarksGroup) remarksGroup.style.display = 'none';
    const rejectionUI = document.getElementById('cup-rejection-ui');
    if (rejectionUI) rejectionUI.style.display = 'none';
    updateVisualProgress();
    return;
  }
  try {
    const draft = JSON.parse(raw);
    const setToggleStatus = (comp, status) => {
      const gr = document.querySelector(`[data-comp="${comp}"]`);
      if (!gr) return;
      const ok = gr.querySelector('.toggle-btn.ok');
      const def = gr.querySelector('.toggle-btn.defect');
      if (status === 'ok') {
        if (ok) ok.classList.add('active');
        if (def) def.classList.remove('active');
      } else {
        if (def) def.classList.add('active');
        if (ok) ok.classList.remove('active');
      }
      
      const rejectionUI = document.getElementById('cup-rejection-ui');
      const scrapWarning = document.getElementById('cup-scrap-warning');
      const remarksGroup = document.getElementById('cup-reject-remarks-group');
      if (status === 'defect') {
        if (rejectionUI) rejectionUI.style.display = 'block';
        if (scrapWarning) scrapWarning.style.display = 'flex';
        if (remarksGroup) remarksGroup.style.display = 'block';
      } else {
        if (rejectionUI) rejectionUI.style.display = 'none';
        if (scrapWarning) scrapWarning.style.display = 'none';
        if (remarksGroup) remarksGroup.style.display = 'none';
      }
    };

    if (draft.cup) setToggleStatus('cup', draft.cup);

    // Load reasons
    const reasons = draft.reasons_cup || [];
    const reasonsContainer = document.getElementById('cup-reasons-container');
    if (reasonsContainer) {
      // Clear extra rows first
      const rows = reasonsContainer.querySelectorAll('.reason-row');
      for (let i = 1; i < rows.length; i++) {
        rows[i].remove();
      }
      const firstRow = rows[0];
      const firstSelect = firstRow ? firstRow.querySelector('select') : null;
      if (firstSelect) firstSelect.value = reasons[0] || '';
      
      for (let i = 1; i < reasons.length; i++) {
        const newRow = document.createElement('div');
        newRow.className = 'reason-row';
        newRow.style = 'display: flex; gap: 10px; align-items: center; margin-top: 10px;';
        newRow.innerHTML = `
            ${firstRow.querySelector('select').outerHTML}
            <button type="button" class="btn btn-danger btn-remove-reason" style="width: 50px; height: 54px; font-weight: bold;">X</button>
        `;
        const select = newRow.querySelector('select');
        select.value = reasons[i];
        
        newRow.querySelector('.btn-remove-reason').addEventListener('click', function() {
            this.parentElement.remove();
            if (typeof window.evaluateCupFinalizeState === 'function') window.evaluateCupFinalizeState();
        });
        select.addEventListener('change', () => {
            if (typeof window.evaluateCupFinalizeState === 'function') window.evaluateCupFinalizeState();
        });
        reasonsContainer.appendChild(newRow);
      }
    }

    const remarksEl = document.getElementById('cup-reject-remarks');
    if (remarksEl) {
      remarksEl.value = draft.remarks_cup || '';
    }

    if (draft.workerId && document.getElementById('visual-worker-id')) {
      document.getElementById('visual-worker-id').value = draft.workerId;
    }
    updateVisualProgress();
  } catch (e) {
    console.error(e);
  }
}
window.loadPhase2Draft = loadPhase2Draft;

function updateBulkCountersUI() {
  // Pipeline calculations (use SQL 5-year summaryStats when available)
  const stats = state && state.summaryStats;
  const totalRegistered = stats ? stats.totalJobs : (state.ctrbs || []).length;
  const totalSpacers = totalRegistered * 1;
  const totalSeals = totalRegistered * 2;

  let acceptedSpacers = 0;
  let rejectedSpacers = 0;

  if (stats && stats.bulkSpacers) {
    acceptedSpacers = stats.bulkSpacers.accepted || 0;
    rejectedSpacers = stats.bulkSpacers.rejected || 0;
  } else if (Array.isArray(state.bulkInventoryLogs)) {
    state.bulkInventoryLogs.forEach(log => {
      acceptedSpacers += (log.acceptedSpacers || 0);
      rejectedSpacers += (log.rejectedSpacers || 0);
    });
  }

  const syncedSpacers = acceptedSpacers + rejectedSpacers;
  const remSpacers = Math.max(0, totalSpacers - syncedSpacers);

  const elCtrbs = document.getElementById('pipeline-total-ctrbs');
  const elTotalSpacers = document.getElementById('pipeline-total-spacers');
  const elTotalSeals = document.getElementById('pipeline-total-seals');

  const elRemSpacers = document.getElementById('pipeline-remaining-spacers');
  const elRemSeals = document.getElementById('pipeline-remaining-seals');

  const elInspectedSpacers = document.getElementById('bulk-inspected-spacers');
  const elAcceptedSpacers = document.getElementById('bulk-accepted-spacers');
  const elRejectedSpacers = document.getElementById('bulk-rejected-spacers');

  if (elCtrbs) elCtrbs.innerText = totalRegistered;
  if (elTotalSpacers) elTotalSpacers.innerText = totalSpacers;
  if (elTotalSeals) elTotalSeals.innerText = totalSeals;

  if (elRemSpacers) elRemSpacers.innerText = `Remaining: ${remSpacers}`;
  if (elRemSeals) elRemSeals.innerText = 'Must-Change (2 per CTRB)';

  if (elInspectedSpacers) elInspectedSpacers.innerText = syncedSpacers;
  if (elAcceptedSpacers) elAcceptedSpacers.innerText = acceptedSpacers;
  if (elRejectedSpacers) elRejectedSpacers.innerText = rejectedSpacers;
}
window.updateBulkCountersUI = updateBulkCountersUI;

function initVisualWizardEvents() {
  const submitBtn = document.getElementById('btn-finalize-cup');
  if (submitBtn) {
    submitBtn.addEventListener('click', () => {
      // Validate Cup step first
      if (!validateVisualStep(1)) {
        return;
      }

      // Check overall Cup decision
      const cupGroup = document.querySelector('[data-comp="cup"]');
      const cupRejected = cupGroup.querySelector('.toggle-btn.defect').classList.contains('active');

      if (cupRejected) {
        const confirmScrap = confirm("Are you sure this is rejected?");
        if (!confirmScrap) return;
      } else {
        const confirmSubmit = confirm("Confirm submission of visual inspection checks?");
        if (!confirmSubmit) return;
      }

      submitVisualInspection();
    });
  }

  // Set up global listener to show/hide remarks fields when "Other" is chosen
  document.addEventListener('change', (e) => {
    if (e.target && (e.target.id.startsWith('reason-') || e.target.classList.contains('defect-reason-select') || e.target.closest('.defect-reason-select'))) {
      const card = e.target.closest('.checklist-card');
      if (card) {
        const remarksInput = card.querySelector('input[type="text"].form-control');
        if (remarksInput) {
          const hasOther = Array.from(card.querySelectorAll('input[id^="reason-"]')).some(inp => inp.value === 'Other');
          remarksInput.style.display = hasOther ? 'block' : 'none';
          if (!hasOther) remarksInput.value = '';
        }
      }
    }
  });

  // Set up auto-save triggers on change and input inside Phase 2 form
  const wrapper = document.getElementById('visual-inspection-wrapper');
  if (wrapper) {
    const triggerSave = () => {
      const ctrbId = visualSelect.value;
      if (ctrbId) {
        savePhase2Draft(ctrbId);
      }
    };
    wrapper.addEventListener('input', triggerSave);
    wrapper.addEventListener('change', triggerSave);
    
    // Also trigger save on toggle button clicks
    wrapper.addEventListener('click', (e) => {
      if (e.target && (e.target.classList.contains('toggle-btn') || e.target.closest('.toggle-btn'))) {
        // Run after the toggle handler class toggles
        setTimeout(triggerSave, 50);
      }
    });
    
    // Trigger save when worker ID is entered
    const workerInput = document.getElementById('visual-worker-id');
    if (workerInput) {
      workerInput.addEventListener('input', triggerSave);
    }
  }
}

visualSelect.addEventListener('change', () => {
  const ctrbNo = visualSelect.value;
  if (!ctrbNo) {
    visualWrapper.style.display = 'none';
    document.getElementById('visual-job-info-card').style.display = 'none';
    return;
  }
  visualWrapper.style.display = 'block';
  
  const ctrb = getActiveJob(ctrbNo);
  if (ctrb) {
    document.getElementById('visual-job-info-card').style.display = 'block';
    document.getElementById('visual-info-id-job').innerText = `${ctrb.ctrbId} / JOB ${ctrb.jobNo}`;
    document.getElementById('visual-info-make').innerText = ctrb.make;
    document.getElementById('visual-info-mfg').innerText = `${ctrb.mfgMonth.toString().padStart(2, '0')}/${ctrb.mfgYear}`;
    document.getElementById('visual-info-class').innerText = `Class ${ctrb.ctrbClass || 'E'}`;
    document.getElementById('visual-info-purpose').innerText = ctrb.purpose || 'Overhaul';
    document.getElementById('visual-info-receipt').innerText = ctrb.dismantleDate || '';
    safeCreateIcons();
  } else {
    document.getElementById('visual-job-info-card').style.display = 'none';
  }

  loadPhase2Draft(ctrbNo);
  minimizeVisualSection();
});

function resetVisualToggles() {
  document.querySelectorAll('#visual-inspection-wrapper .status-toggle-group').forEach(group => {
    const okBtn = group.querySelector('.toggle-btn.ok');
    const defectBtn = group.querySelector('.toggle-btn.defect');
    if (okBtn) okBtn.classList.add('active');
    if (defectBtn) defectBtn.classList.remove('active');
  });
  
  document.querySelectorAll('#visual-inspection-wrapper select').forEach(sel => {
    sel.value = '';
    sel.style.display = '';
  });

  document.querySelectorAll('#visual-inspection-wrapper input[type="text"]').forEach(inp => {
    inp.style.display = 'none';
    inp.value = '';
  });

  document.querySelectorAll('#visual-inspection-wrapper input[type="number"]').forEach(inp => {
    inp.value = '';
  });

  document.querySelectorAll('#visual-inspection-wrapper input[type="checkbox"]').forEach(chk => {
    chk.checked = false;
  });

  const vlPg = document.getElementById('visual-cone-left-pocket-gap');
  if (vlPg) {
    vlPg.value = 'Accept';
    const cont = vlPg.nextElementSibling;
    if (cont && cont.classList.contains('toggle-grid')) {
      cont.querySelectorAll('.btn-toggle').forEach(b => {
        if (b.getAttribute('data-value') === 'Accept') b.classList.add('active');
        else b.classList.remove('active');
      });
    }
  }
  const vlFg = document.getElementById('visual-cone-left-flange-gap');
  if (vlFg) {
    vlFg.value = 'Accept';
    const cont = vlFg.nextElementSibling;
    if (cont && cont.classList.contains('toggle-grid')) {
      cont.querySelectorAll('.btn-toggle').forEach(b => {
        if (b.getAttribute('data-value') === 'Accept') b.classList.add('active');
        else b.classList.remove('active');
      });
    }
  }
  const vrPg = document.getElementById('visual-cone-right-pocket-gap');
  if (vrPg) {
    vrPg.value = 'Accept';
    const cont = vrPg.nextElementSibling;
    if (cont && cont.classList.contains('toggle-grid')) {
      cont.querySelectorAll('.btn-toggle').forEach(b => {
        if (b.getAttribute('data-value') === 'Accept') b.classList.add('active');
        else b.classList.remove('active');
      });
    }
  }
  const vrFg = document.getElementById('visual-cone-right-flange-gap');
  if (vrFg) {
    vrFg.value = 'Accept';
    const cont = vrFg.nextElementSibling;
    if (cont && cont.classList.contains('toggle-grid')) {
      cont.querySelectorAll('.btn-toggle').forEach(b => {
        if (b.getAttribute('data-value') === 'Accept') b.classList.add('active');
        else b.classList.remove('active');
      });
    }
  }

  // Hide warnings and cause wrappers
  const warn = document.getElementById('cup-scrap-warning');
  if (warn) warn.style.display = 'none';
  const wrappers = [
    'rejection-cause-cup-wrapper',
    'rejection-cause-cone-left-wrapper',
    'rejection-cause-cone-right-wrapper',
    'rejection-cause-spacer-direct-wrapper',
    'rejection-cause-spacer-wrapper',
    'rejection-cause-fasteners-wrapper'
  ];
  wrappers.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
}

function setCompStatus(btn, status, type = '') {
  const group = btn.closest('.status-toggle-group');
  const okBtn = group.querySelector('.toggle-btn.ok');
  const defectBtn = group.querySelector('.toggle-btn.defect');

  if (status === 'ok') {
    if (okBtn) okBtn.classList.add('active');
    if (defectBtn) defectBtn.classList.remove('active');
  } else {
    if (defectBtn) defectBtn.classList.add('active');
    if (okBtn) okBtn.classList.remove('active');
  }

  const isDefect = defectBtn && defectBtn.classList.contains('active');
  const compName = type || (group ? group.getAttribute('data-comp') : '');

  if (compName === 'cup') {
    const rejectionUI = document.getElementById('cup-rejection-ui');
    const scrapWarning = document.getElementById('cup-scrap-warning');
    const remarksGroup = document.getElementById('cup-reject-remarks-group');
    if (isDefect) {
      if (rejectionUI) rejectionUI.style.display = 'block';
      if (scrapWarning) scrapWarning.style.display = 'flex';
      if (remarksGroup) remarksGroup.style.display = 'block';
    } else {
      if (rejectionUI) rejectionUI.style.display = 'none';
      if (scrapWarning) scrapWarning.style.display = 'none';
      if (remarksGroup) remarksGroup.style.display = 'none';
      // Reset selections
      const selectEl = document.getElementById('cup-reject-reasons');
      if (selectEl) {
        Array.from(selectEl.options).forEach(opt => opt.selected = false);
      }
      const remarksEl = document.getElementById('cup-reject-remarks');
      if (remarksEl) remarksEl.value = '';
    }
  }

  // Trigger auto save if available
  const ctrbNo = visualSelect.value;
  if (ctrbNo && typeof savePhase2Draft === 'function') {
    savePhase2Draft(ctrbNo);
  }
}

function submitVisualInspection() {
  const ctrbNo = visualSelect.value;
  const workerId = visualWorkerInput.value.trim();

  if (!ctrbNo) return;
  if (!workerId) {
    showToast('Please enter the Visual Inspector Workman ID.', 'warning');
    visualWorkerInput.focus();
    return;
  }

  const ctrb = getActiveJob(ctrbNo);
  if (!ctrb) return;

  // Retrieve Decisions and Reasons
  const getToggleStatus = (compName) => {
    const grp = document.querySelector(`[data-comp="${compName}"]`);
    return grp && grp.querySelector('.toggle-btn.defect').classList.contains('active') ? 'defect' : 'ok';
  };

  const visualDetails = {
    cup: getToggleStatus('cup'),
    cone_left: 'ok',
    cone_right: 'ok',
    spacer: 'ok',
    seal_wear_ring: 'ok',
    wear_ring_fit: 'ok',
    backing_ring_vent: 'ok',
    cap_surface_c: 'ok',
    capscrew_threads: 'ok',
    axle_threads: 'ok',
    threads_lubricated: 'ok',
    packing_check: 'ok',
    cone_left_pocket_gap: 'Accept',
    cone_left_flange_gap: 'Accept',
    cone_right_pocket_gap: 'Accept',
    cone_right_flange_gap: 'Accept',
    cup_reason: getToggleStatus('cup') === 'defect' ? Array.from(document.querySelectorAll('.cup-reject-reason-select') || []).map(o => o.value).filter(v => v !== "").join(', ') : '',
    cup_remarks: getToggleStatus('cup') === 'defect' ? document.getElementById('cup-reject-remarks')?.value.trim() : '',
    renew_grease_seals: true,
    renew_locking_plate: true,
    renew_rubber_gasket: true
  };

  ctrb.visualDetails = visualDetails;
  ctrb.visualWorkerId = workerId;

  const isCupRejected = visualDetails.cup === 'defect';
  const rejectionsToLog = [];

  // Log cup rejection if any
  if (isCupRejected) {
    const reasonText = visualDetails.cup_reason + (visualDetails.cup_remarks ? ` (${visualDetails.cup_remarks})` : '');
    rejectionsToLog.push({
      component: 'Outer Ring (Cup)',
      defect: `${reasonText} (Scrapped by ${workerId})`,
      defectivePart: 'Cup',
      defectReason: visualDetails.cup_reason,
      remarks: visualDetails.cup_remarks,
      quantity: 1
    });
  }

  // Write rejections to database / state
  rejectionsToLog.forEach(item => {
    const rej = {
      id: 'rej-' + Date.now() + Math.random().toString(36).substr(2, 4),
      date: new Date().toISOString().split('T')[0],
      ctrbNo: ctrb.ctrbNo,
      make: ctrb.make,
      component: item.component,
      defect: item.defect,
      phase: 'Visual',
      jobId: ctrb.jobId,
      ctrbId: ctrb.ctrbId || ctrb.ctrbNo,
      jobNo: ctrb.jobNo,
      quantity: 1,
      defectivePart: item.defectivePart,
      defectReason: item.defectReason,
      remarks: item.remarks,
      operatorId: workerId
    };
    state.rejections.push(rej);
    apiJson('/api/rejections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rej)
    }).catch(err => {
      console.error('Failed to sync visual rejection:', err);
      showToast(`Rejection sync error: ${err.message}`, 'danger');
    });
  });

  // Determine final status
  const previousStatus = ctrb.status;
  if (isCupRejected) {
    ctrb.status = 'visual_rejected';
  } else {
    ctrb.status = 'visual_passed';
  }

  saveToStorage();
  apiJson('/api/jobs/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(ctrb)
  })
  .then(() => {
    if (isCupRejected) {
      showToast(`CTRB Cup ${ctrb.ctrbId || ctrb.ctrbNo} rejected. CTRB identity permanently scrapped.`, 'danger');
    } else {
      showToast(`CTRB ${ctrb.ctrbId || ctrb.ctrbNo} successfully passed visual checks.`, 'success');
    }
    updateDashboardMetrics();
    renderQueues();
    populateDropdowns();
    renderDailyTally();

    // Redirect to next module or rejections database
    if (isCupRejected) {
      showSection('rejections');
    } else {
      goToCTRBOverhaulPhase('visual_passed', ctrb.ctrbNo);
    }
  })
  .catch(err => {
    ctrb.status = previousStatus;
    saveToStorage();
    console.error('Failed to save cup inspection:', err);
    showToast(`Failed to save cup inspection: ${err.message}`, 'danger');
  });

  // Reset UI
  visualWrapper.style.display = 'none';
  document.getElementById('visual-job-info-card').style.display = 'none';
  visualSelect.value = '';
  visualWorkerInput.value = '';
  localStorage.removeItem('draft_phase2_' + ctrbNo);
}

// ==========================================
// PHASE 2.5: BAKER ROUNDNESS INSPECTION & CONE SELECTION
// ==========================================

const bakerSelect = document.getElementById('baker-ctrb-select');
const bakerWorkerInput = document.getElementById('baker-worker-id');
const bakerWrapper = document.getElementById('baker-wizard-wrapper');

let currentBakerStep = 1;
let bakerCupResult = ''; // 'passed' | 'rejected'
let cone1Attempts = [];
let cone2Attempts = [];
let cone1Passed = false;
let cone2Passed = false;

function setBakerWizardStep(step) {
  currentBakerStep = step;
  
  // Hide all step divs
  document.querySelectorAll('.b-wizard-step').forEach(el => {
    el.style.display = 'none';
  });
  
  // Show active step
  const activeStepEl = document.getElementById(`bwizard-step-${step}`);
  if (activeStepEl) activeStepEl.style.display = 'block';

  // Update progress bar
  const progressFill = document.getElementById('baker-progress-fill');
  if (progressFill) {
    progressFill.style.width = `${step * 25}%`;
  }

  // Update labels style
  for (let i = 1; i <= 4; i++) {
    const lbl = document.getElementById(`bstep-lbl-${i}`);
    if (lbl) {
      if (i === step) {
        lbl.style.fontWeight = '600';
        lbl.style.color = 'var(--accent-color)';
      } else {
        lbl.style.fontWeight = 'normal';
        lbl.style.color = 'var(--text-secondary)';
      }
    }
  }

  // Next buttons enabled state check
  if (step === 2) {
    document.getElementById('btn-bnext-2').disabled = !cone1Passed;
  } else if (step === 3) {
    document.getElementById('btn-bnext-3').disabled = !cone2Passed;
  }
}

function setBakerCupStatus(status) {
  bakerCupResult = status;
  const passBtn = document.getElementById('btn-bcup-pass');
  const rejectBtn = document.getElementById('btn-bcup-reject');
  
  if (status === 'passed') {
    passBtn.classList.add('active');
    rejectBtn.classList.remove('active');
  } else {
    rejectBtn.classList.add('active');
    passBtn.classList.remove('active');
    
    // Immediate prompt alert for rejection
    const confirmReject = confirm("The Cup has failed Baker Roundness check. This CTRB identity will be permanently scrapped. Confirm submission?");
    if (confirmReject) {
      submitBakerCupRejection();
    } else {
      // Reset toggles
      passBtn.classList.remove('active');
      rejectBtn.classList.remove('active');
      bakerCupResult = '';
    }
  }
}

function submitBakerCupRejection() {
  const ctrbNo = bakerSelect.value;
  const workerId = bakerWorkerInput.value.trim();
  if (!workerId) {
    showToast('Please enter the JE/SSE Inspector ID.', 'warning');
    bakerWorkerInput.focus();
    // Reset toggle
    document.getElementById('btn-bcup-reject').classList.remove('active');
    bakerCupResult = '';
    return;
  }

  const ctrb = getActiveJob(ctrbNo);
  if (!ctrb) return;
  
  const cupSource = 'Original';

  ctrb.status = 'baker_rejected';
  ctrb.visualWorkerId = workerId; // Treat workerId as inspector for this phase
  
  const bakerDetails = {
    cup: {
      result: "rejected",
      source: cupSource,
      testedAt: new Date().toISOString(),
      operatorId: workerId,
      measurementData: null
    },
    conePosition1: { attempts: [] },
    conePosition2: { attempts: [] },
    completedAt: new Date().toISOString(),
    operatorId: workerId
  };
  ctrb.bakerDetails = bakerDetails;
  
  // Log rejection
  const rej = {
    id: 'rej-' + Date.now(),
    date: new Date().toISOString().split('T')[0],
    ctrbNo: ctrb.ctrbNo,
    make: ctrb.make,
    component: 'Outer Ring (Cup)',
    defect: 'Roundness / Dimensional Incorrectness (Baker Roundness Rejection)',
    phase: 'Baker Roundness',
    jobId: ctrb.jobId,
    ctrbId: ctrb.ctrbId || ctrb.ctrbNo,
    jobNo: ctrb.jobNo,
    quantity: 1,
    defectivePart: 'Cup',
    defectReason: 'Roundness / Dimensional Incorrectness',
    remarks: 'Baker Rejection',
    operatorId: workerId,
    componentSource: cupSource
  };
  
  state.rejections.push(rej);
  
  // Sync
  apiJson('/api/rejections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(rej)
  }).catch(err => {
    console.error('Baker cup rejection sync error:', err);
    showToast(`Rejection sync error: ${err.message}`, 'danger');
  });
  
  saveToStorage();
  
  apiJson('/api/jobs/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(ctrb)
  })
  .then(() => {
    updateDashboardMetrics();
    renderQueues();
    populateDropdowns();
    renderDailyTally();
  })
  .catch(err => {
    console.error('Baker cup job update error:', err);
    showToast(`Failed to sync Baker cup rejection: ${err.message}`, 'danger');
  });
  
  showToast(`CTRB Cup ${ctrb.ctrbId || ctrb.ctrbNo} permanently rejected at Baker Roundness check.`, 'danger');
  
  // Reset UI
  bakerWrapper.style.display = 'none';
  document.getElementById('baker-job-info-card').style.display = 'none';
  bakerSelect.value = '';
  bakerWorkerInput.value = '';
}

function populateRefurbishedConesDropdown(pos) {
  const selectEl = document.getElementById(`cone${pos}-refurbished-select`);
  if (!selectEl) return;

  selectEl.innerHTML = '<option value="">-- Select Passed Cone --</option>';

  const passedCones = (state.coneInspectionLogs || []).filter(c => c.status === 'accepted');

  passedCones.forEach(cone => {
    const formattedMonth = cone.mfgMonth.toString().padStart(2, '0');
    const optionText = `ID: ${cone.id} | Make: ${cone.make} (${formattedMonth}/${cone.mfgYear})`;
    const opt = document.createElement('option');
    opt.value = cone.id;
    opt.setAttribute('data-make', cone.make);
    opt.setAttribute('data-month', cone.mfgMonth);
    opt.setAttribute('data-year', cone.mfgYear);
    opt.innerText = optionText;
    selectEl.appendChild(opt);
  });
}
window.populateRefurbishedConesDropdown = populateRefurbishedConesDropdown;

function handleConeSourceChange(pos) {
  const sourceVal = document.getElementById(`cone${pos}-source`).value;
  const newInputs = document.getElementById(`cone${pos}-new-inputs`);
  const refurbInputs = document.getElementById(`cone${pos}-refurbished-inputs`);
  const selectEl = document.getElementById(`cone${pos}-refurbished-select`);
  const infoEl = document.getElementById(`cone${pos}-refurbished-info`);

  // Clear inputs first
  document.getElementById(`cone${pos}-make`).value = '';
  setToggleValue(`cone${pos}-mfg-month`, '');
  document.getElementById(`cone${pos}-mfg-year`).value = '';
  document.getElementById(`cone${pos}-compat-alert`).style.display = 'none';
  document.getElementById(`cone${pos}-baker-decision-row`).style.display = 'none';

  if (sourceVal === 'New') {
    if (newInputs) newInputs.style.display = 'block';
    if (refurbInputs) refurbInputs.style.display = 'none';
  } else if (sourceVal === 'Refurbished') {
    if (newInputs) newInputs.style.display = 'none';
    if (refurbInputs) refurbInputs.style.display = 'block';
    populateRefurbishedConesDropdown(pos);
    if (selectEl) selectEl.value = '';
    if (infoEl) infoEl.style.display = 'none';
  } else {
    if (newInputs) newInputs.style.display = 'none';
    if (refurbInputs) refurbInputs.style.display = 'none';
  }
  triggerAutoCompatCheck(pos);
}
window.handleConeSourceChange = handleConeSourceChange;

function handleRefurbishedSelectChange(pos) {
  const selectEl = document.getElementById(`cone${pos}-refurbished-select`);
  const infoEl = document.getElementById(`cone${pos}-refurbished-info`);
  
  if (!selectEl) return;
  const selectedOpt = selectEl.options[selectEl.selectedIndex];
  
  if (selectedOpt && selectedOpt.value) {
    const make = selectedOpt.getAttribute('data-make');
    const month = selectedOpt.getAttribute('data-month');
    const year = selectedOpt.getAttribute('data-year');

    // Programmatically populate fields
    const makeInput = document.getElementById(`cone${pos}-make`);
    if (makeInput) {
      let found = false;
      for (let i = 0; i < makeInput.options.length; i++) {
        if (makeInput.options[i].value.toLowerCase() === make.toLowerCase()) {
          makeInput.selectedIndex = i;
          found = true;
          break;
        }
      }
      if (!found) {
        makeInput.value = make;
      }
    }
    
    // Set input directly to avoid premature change dispatch
    const mInput = document.getElementById(`cone${pos}-mfg-month`);
    if (mInput) mInput.value = month;
    const mGrid = document.querySelector(`[data-input-id="cone${pos}-mfg-month"]`);
    if (mGrid) {
      mGrid.querySelectorAll('.btn-toggle').forEach(btn => {
        if (btn.getAttribute('data-value') === month.toString()) {
          btn.classList.add('active');
        } else {
          btn.classList.remove('active');
        }
      });
    }

    document.getElementById(`cone${pos}-mfg-year`).value = year;

    if (infoEl) {
      infoEl.style.display = 'block';
      infoEl.innerHTML = `<strong>Selected Refurbished Cone Attributes:</strong><br>Make: ${make} | Mfg Date: ${month.toString().padStart(2, '0')}/${year}`;
    }
  } else {
    document.getElementById(`cone${pos}-make`).value = '';
    const mInput = document.getElementById(`cone${pos}-mfg-month`);
    if (mInput) mInput.value = '';
    const mGrid = document.querySelector(`[data-input-id="cone${pos}-mfg-month"]`);
    if (mGrid) {
      mGrid.querySelectorAll('.btn-toggle').forEach(btn => btn.classList.remove('active'));
    }
    document.getElementById(`cone${pos}-mfg-year`).value = '';
    if (infoEl) infoEl.style.display = 'none';
  }
  triggerAutoCompatCheck(pos);
}
window.handleRefurbishedSelectChange = handleRefurbishedSelectChange;

function triggerAutoCompatCheck(pos) {
  const sourceEl = document.getElementById(`cone${pos}-source`);
  const sourceVal = sourceEl ? sourceEl.value : '';
  if (!sourceVal) return;

  const makeVal = document.getElementById(`cone${pos}-make`).value;
  const mInput = document.getElementById(`cone${pos}-mfg-month`).value;
  const yInput = document.getElementById(`cone${pos}-mfg-year`).value.trim();

  if (makeVal && mInput && yInput) {
    checkConeCompatibility(pos);
  } else {
    const alertEl = document.getElementById(`cone${pos}-compat-alert`);
    const decisionRow = document.getElementById(`cone${pos}-baker-decision-row`);
    if (alertEl) alertEl.style.display = 'none';
    if (decisionRow) decisionRow.style.display = 'none';
  }
}
window.triggerAutoCompatCheck = triggerAutoCompatCheck;

function checkConeCompatibility(pos) {
  const ctrbNo = bakerSelect.value;
  const ctrb = getActiveJob(ctrbNo);
  if (!ctrb) return;

  const sourceEl = document.getElementById(`cone${pos}-source`);
  const coneSource = sourceEl ? sourceEl.value : '';
  if (!coneSource) {
    showToast(`Please select Cone ${pos} Component Source first.`, 'warning');
    if (sourceEl) sourceEl.focus();
    return;
  }

  const makeEl = document.getElementById(`cone${pos}-make`);
  const coneMake = makeEl ? makeEl.value : '';
  if (!coneMake) {
    showToast(`Please select Cone ${pos} Make first.`, 'warning');
    if (makeEl) makeEl.focus();
    return;
  }

  const mInput = document.getElementById(`cone${pos}-mfg-month`).value;
  const yInput = document.getElementById(`cone${pos}-mfg-year`).value.trim();
  const alertEl = document.getElementById(`cone${pos}-compat-alert`);
  const decisionRow = document.getElementById(`cone${pos}-baker-decision-row`);

  if (!mInput || !yInput) {
    showToast('Please select Month and enter Year for the Cone candidate.', 'warning');
    return;
  }

  const coneMonth = parseInt(mInput, 10);
  const coneYear = parseInt(yInput, 10);
  const cupMonth = parseInt(ctrb.mfgMonth, 10);
  const cupYear = parseInt(ctrb.mfgYear, 10);
  const cupMake = ctrb.make;

  // Rule 1: Make Match
  const makeMatches = (coneMake.toLowerCase() === cupMake.toLowerCase());

  // Rule 2: Year difference <= 5
  const yearDiff = Math.abs(coneYear - cupYear);
  const ageCompatible = (yearDiff <= 5);

  let errors = [];
  if (!makeMatches) {
    errors.push("Make should be same as Cup");
  }
  if (!ageCompatible) {
    errors.push("Age should be within 5 years of Cup");
  }

  alertEl.style.display = 'block';
  if (errors.length > 0) {
    // Red error style (blocking)
    alertEl.style.backgroundColor = 'rgba(239,68,68,0.05)';
    alertEl.style.border = '1px solid rgba(239,68,68,0.3)';
    alertEl.style.color = '#991b1b';
    alertEl.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px;">
        <div>
          ⚠️ ERROR:<br>
          ${errors.map(err => `• ${err}`).join('<br>')}
        </div>
        <button type="button" onclick="document.getElementById('cone${pos}-compat-alert').style.display='none'" style="background:none; border:none; color:var(--text-muted); cursor:pointer; font-size:1.1rem; padding:0 4px; line-height:1;">&times;</button>
      </div>
    `;
    decisionRow.style.display = 'none'; // Hide decision row on error
  } else {
    // Green success style
    alertEl.style.backgroundColor = 'rgba(16,185,129,0.05)';
    alertEl.style.border = '1px solid rgba(16,185,129,0.2)';
    alertEl.style.color = '#a7f3d0';
    alertEl.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px;">
        <div>
          ✓ COMPATIBLE CONE<br><span style="font-weight:normal; font-size:0.78rem;">Candidate matches Brand (${coneMake}) and is within ±5 years from Cup. Ready for Baker testing.</span>
        </div>
        <button type="button" onclick="document.getElementById('cone${pos}-compat-alert').style.display='none'" style="background:none; border:none; color:var(--text-muted); cursor:pointer; font-size:1.1rem; padding:0 4px; line-height:1;">&times;</button>
      </div>
    `;
    decisionRow.style.display = 'block';
  }
}

function setBakerConeStatus(pos, status) {
  const mInput = document.getElementById(`cone${pos}-mfg-month`).value;
  const yInput = document.getElementById(`cone${pos}-mfg-year`).value.trim();
  const workerId = bakerWorkerInput.value.trim();
  if (!workerId) {
    showToast('Please enter the JE/SSE Inspector ID.', 'warning');
    bakerWorkerInput.focus();
    return;
  }
  const ctrbNo = bakerSelect.value;
  const ctrb = getActiveJob(ctrbNo);
  
  if (!ctrb || !mInput || !yInput) return;
  
  const m = parseInt(mInput, 10);
  const y = parseInt(yInput, 10);
  
  const sourceEl = document.getElementById(`cone${pos}-source`);
  const coneSource = sourceEl ? sourceEl.value : '';

  const makeEl = document.getElementById(`cone${pos}-make`);
  const coneMake = makeEl ? makeEl.value : '';

  const makeMatches = (coneMake.toLowerCase() === ctrb.make.toLowerCase());
  const yearDiff = Math.abs(y - parseInt(ctrb.mfgYear, 10));
  const ageCompatible = (yearDiff <= 5);
  const compatibility = (makeMatches && ageCompatible) ? "valid" : "warning";

  const attempts = pos === 1 ? cone1Attempts : cone2Attempts;
  const attemptNo = attempts.length + 1;
  const newAttempt = {
    attempt: attemptNo,
    make: coneMake,
    mfgMonth: m,
    mfgYear: y,
    source: coneSource,
    compatibility: compatibility,
    bakerResult: status,
    testedAt: new Date().toISOString(),
    operatorId: workerId
  };

  if (pos === 1) {
    cone1Attempts.push(newAttempt);
    cone1Passed = (status === 'passed');
    renderConeHistory(1);
    document.getElementById('btn-bnext-2').disabled = !cone1Passed;
  } else {
    cone2Attempts.push(newAttempt);
    cone2Passed = (status === 'passed');
    renderConeHistory(2);
    document.getElementById('btn-bnext-3').disabled = !cone2Passed;
  }

  // Reset decision row buttons active state visual cues
  const passBtn = document.getElementById(`btn-bcone${pos}-pass`);
  const rejectBtn = document.getElementById(`btn-bcone${pos}-reject`);
  if (status === 'passed') {
    passBtn.classList.add('active');
    rejectBtn.classList.remove('active');
    showToast(`Cone Position ${pos} successfully ACCEPTED.`, 'success');
  } else {
    rejectBtn.classList.add('active');
    passBtn.classList.remove('active');
    showToast(`Cone Position ${pos} candidate REJECTED. Logged in attempts list. Select another Cone.`, 'danger');
    
    // Log defect/rejection record
    const rej = {
      id: 'rej-' + Date.now() + Math.random().toString(36).substr(2, 4),
      date: new Date().toISOString().split('T')[0],
      ctrbNo: ctrb.ctrbNo,
      make: ctrb.make,
      component: 'Cone Assembly',
      defect: `Roundness / Dimensional Incorrectness (Baker Cone Rejection Position ${pos})`,
      phase: 'Baker Roundness',
      jobId: ctrb.jobId,
      ctrbId: ctrb.ctrbId || ctrb.ctrbNo,
      jobNo: ctrb.jobNo,
      quantity: 1,
      defectivePart: 'Cone',
      defectReason: 'Roundness / Dimensional Incorrectness',
      remarks: `Baker Position ${pos} Failure`,
      operatorId: workerId,
      componentSource: coneSource
    };
    state.rejections.push(rej);
    apiJson('/api/rejections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rej)
    }).catch(err => {
      console.error('Baker cone rejection sync error:', err);
      showToast(`Rejection sync error: ${err.message}`, 'danger');
    });
    saveToStorage();
    
    // Reset the input fields so they can enter next one
    document.getElementById(`cone${pos}-mfg-month`).value = '';
    document.getElementById(`cone${pos}-mfg-year`).value = '';
    if (makeEl) makeEl.value = '';
    if (sourceEl) sourceEl.value = '';
    
    // Reset toggle grids visually
    if (sourceEl) {
      const parent = sourceEl.nextElementSibling;
      if (parent && parent.classList.contains('toggle-grid')) {
        parent.querySelectorAll('.btn-toggle').forEach(b => b.classList.remove('active'));
      }
    }
    const monthInputEl = document.getElementById(`cone${pos}-mfg-month`);
    if (monthInputEl) {
      const parent = monthInputEl.nextElementSibling;
      if (parent && parent.classList.contains('toggle-grid')) {
        parent.querySelectorAll('.btn-toggle').forEach(b => b.classList.remove('active'));
      }
    }
    
    document.getElementById(`cone${pos}-compat-alert`).style.display = 'none';
    document.getElementById(`cone${pos}-baker-decision-row`).style.display = 'none';
    passBtn.classList.remove('active');
    rejectBtn.classList.remove('active');
  }
}

function renderConeHistory(pos) {
  const attempts = pos === 1 ? cone1Attempts : cone2Attempts;
  const container = document.getElementById(`cone${pos}-history-card`);
  const listEl = document.getElementById(`cone${pos}-history-list`);

  if (!container || !listEl) return;

  if (attempts.length === 0) {
    container.style.display = 'none';
    return;
  }

  container.style.display = 'block';
  listEl.innerHTML = attempts.map(a => `
    <div style="background: rgba(255,255,255,0.02); border: 1px solid var(--border-color); padding: 8px 12px; border-radius: 6px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
      <span>Attempt #${a.attempt}: <strong>${a.mfgMonth.toString().padStart(2,'0')}/${a.mfgYear}</strong> (${(a.source || 'UNKNOWN').toUpperCase()})</span>
      <span class="badge ${a.bakerResult === 'passed' ? 'badge-success' : (a.bakerResult === 'incompatible' ? 'badge-info' : 'badge-danger')}" style="font-size:0.7rem; font-weight:700;">
        ${a.bakerResult === 'passed' ? 'ACCEPTED' : (a.bakerResult === 'incompatible' ? 'INCOMPATIBLE' : 'REJECTED')}
      </span>
    </div>
  `).join('');
}

function submitBakerInspection() {
  const ctrbNo = bakerSelect.value;
  const workerId = bakerWorkerInput.value.trim();
  
  if (!ctrbNo) return;
  if (!workerId) {
    showToast('Please enter the JE/SSE Inspector ID.', 'warning');
    bakerWorkerInput.focus();
    return;
  }

  const ctrb = getActiveJob(ctrbNo);
  if (!ctrb) return;

  // Verify completion constraints
  if (bakerCupResult !== 'passed') {
    showToast('Cup roundness inspection must be PASSED to proceed.', 'warning');
    setBakerWizardStep(1);
    return;
  }
  if (!cone1Passed) {
    showToast('Cone Position 1 candidate must be accepted.', 'warning');
    setBakerWizardStep(2);
    return;
  }
  if (!cone2Passed) {
    showToast('Cone Position 2 candidate must be accepted.', 'warning');
    setBakerWizardStep(3);
    return;
  }

  const cupSource = 'Original';

  const bakerDetails = {
    cup: {
      result: "passed",
      source: cupSource,
      testedAt: new Date().toISOString(),
      operatorId: workerId,
      measurementData: null
    },
    conePosition1: { attempts: cone1Attempts },
    conePosition2: { attempts: cone2Attempts },
    completedAt: new Date().toISOString(),
    operatorId: workerId
  };

  ctrb.bakerDetails = bakerDetails;
  ctrb.status = 'baker_passed';
  ctrb.visualWorkerId = workerId; // Store worker ID

  saveToStorage();

  apiJson('/api/jobs/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(ctrb)
  })
  .then(() => {
    updateDashboardMetrics();
    renderQueues();
    populateDropdowns();
    renderDailyTally();
  })
  .catch(err => {
    console.error('Baker pass job update error:', err);
    showToast(`Failed to sync Baker approval: ${err.message}`, 'danger');
  });

  showToast(`CTRB ${ctrb.ctrbId || ctrb.ctrbNo} successfully passed Baker inspection stages.`, 'success');

  // Reset UI
  bakerWrapper.style.display = 'none';
  document.getElementById('baker-job-info-card').style.display = 'none';
  bakerSelect.value = '';
  bakerWorkerInput.value = '';
}

function initBakerWizardEvents() {
  const next1 = document.getElementById('btn-bnext-1');
  if (next1) {
    next1.addEventListener('click', () => {
      if (bakerCupResult !== 'passed') {
        showToast('Cup Roundness check must be passed before selecting Cones.', 'warning');
        return;
      }
      setBakerWizardStep(2);
    });
  }

  const next2 = document.getElementById('btn-bnext-2');
  if (next2) next2.addEventListener('click', () => setBakerWizardStep(3));

  const next3 = document.getElementById('btn-bnext-3');
  if (next3) {
    next3.addEventListener('click', () => {
      // Populates the summary review screen values
      const cone1PassedAttempt = cone1Attempts.find(a => a.bakerResult === 'passed');
      const cone2PassedAttempt = cone2Attempts.find(a => a.bakerResult === 'passed');
      
      document.getElementById('summary-cone1-mfg').innerText = cone1PassedAttempt ? `${cone1PassedAttempt.mfgMonth.toString().padStart(2,'0')}/${cone1PassedAttempt.mfgYear}` : '--';
      document.getElementById('summary-cone2-mfg').innerText = cone2PassedAttempt ? `${cone2PassedAttempt.mfgMonth.toString().padStart(2,'0')}/${cone2PassedAttempt.mfgYear}` : '--';
      
      const totalConeRejections = cone1Attempts.filter(a => a.bakerResult === 'rejected').length + 
                                  cone2Attempts.filter(a => a.bakerResult === 'rejected').length;
      document.getElementById('summary-cone-rejections').innerText = totalConeRejections;

      setBakerWizardStep(4);
    });
  }

  const back2 = document.getElementById('btn-bback-2');
  if (back2) back2.addEventListener('click', () => setBakerWizardStep(1));

  const back3 = document.getElementById('btn-bback-3');
  if (back3) back3.addEventListener('click', () => setBakerWizardStep(2));

  const back4 = document.getElementById('btn-bback-4');
  if (back4) back4.addEventListener('click', () => setBakerWizardStep(3));

  const check1 = document.getElementById('btn-cone1-check');
  if (check1) check1.addEventListener('click', () => checkConeCompatibility(1));

  const check2 = document.getElementById('btn-cone2-check');
  if (check2) check2.addEventListener('click', () => checkConeCompatibility(2));

  const submitBtn = document.getElementById('btn-bsubmit');
  if (submitBtn) {
    submitBtn.addEventListener('click', () => {
      const confirmComplete = confirm("Complete Baker inspection & save parameters?");
      if (confirmComplete) {
        submitBakerInspection();
      }
    });
  }

  const c1source = document.getElementById('cone1-source');
  if (c1source) {
    c1source.addEventListener('change', () => handleConeSourceChange(1));
  }
  const c2source = document.getElementById('cone2-source');
  if (c2source) {
    c2source.addEventListener('change', () => handleConeSourceChange(2));
  }

  const c1refurbSelect = document.getElementById('cone1-refurbished-select');
  if (c1refurbSelect) {
    c1refurbSelect.addEventListener('change', () => handleRefurbishedSelectChange(1));
  }
  const c2refurbSelect = document.getElementById('cone2-refurbished-select');
  if (c2refurbSelect) {
    c2refurbSelect.addEventListener('change', () => handleRefurbishedSelectChange(2));
  }

  // Auto compatibility listeners for Position 1
  ['cone1-make', 'cone1-mfg-month', 'cone1-mfg-year'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('change', () => triggerAutoCompatCheck(1));
      el.addEventListener('input', () => triggerAutoCompatCheck(1));
    }
  });

  // Auto compatibility listeners for Position 2
  ['cone2-make', 'cone2-mfg-month', 'cone2-mfg-year'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('change', () => triggerAutoCompatCheck(2));
      el.addEventListener('input', () => triggerAutoCompatCheck(2));
    }
  });

  // 1. Toggle Button
  const newCupToggle = document.getElementById('btn-baker-new-cup-toggle');
  const formContainer = document.getElementById('baker-new-cup-form-container');
  if (newCupToggle && formContainer) {
    newCupToggle.addEventListener('click', () => {
      if (formContainer.style.display === 'none') {
        formContainer.style.display = 'block';
        newCupToggle.innerHTML = `<i data-lucide="minus-circle" style="width: 14px; height: 14px; margin-right:4px; vertical-align:middle;"></i> Hide New Cup`;
        if (window.safeCreateIcons) window.safeCreateIcons();
      } else {
        formContainer.style.display = 'none';
        newCupToggle.innerHTML = `<i data-lucide="plus-circle" style="width: 14px; height: 14px; margin-right:4px; vertical-align:middle;"></i> Use New Cup`;
        if (window.safeCreateIcons) window.safeCreateIcons();
      }
    });
  }

  // 2. Cancel Button
  const newCupCancel = document.getElementById('btn-baker-new-cup-cancel');
  if (newCupCancel && formContainer) {
    newCupCancel.addEventListener('click', () => {
      formContainer.style.display = 'none';
      if (newCupToggle) {
        newCupToggle.innerHTML = `<i data-lucide="plus-circle" style="width: 14px; height: 14px; margin-right:4px; vertical-align:middle;"></i> Use New Cup`;
        if (window.safeCreateIcons) window.safeCreateIcons();
      }
      // Reset inputs
      document.getElementById('baker-new-make').value = '';
      document.getElementById('baker-new-month').value = '';
      document.getElementById('baker-new-year').value = '';
      document.getElementById('baker-new-serial').value = '';
      document.getElementById('baker-new-class').value = 'E';
    });
  }

  // 3. Submit Button
  const newCupSubmit = document.getElementById('btn-baker-new-cup-submit');
  if (newCupSubmit) {
    newCupSubmit.addEventListener('click', () => {
      const make = document.getElementById('baker-new-make').value;
      const monthInput = document.getElementById('baker-new-month').value;
      const yearInput = document.getElementById('baker-new-year').value;
      const serialNo = document.getElementById('baker-new-serial').value.trim();
      const bearingClass = document.getElementById('baker-new-class').value;
      const workerId = document.getElementById('baker-worker-id').value.trim();

      if (!workerId) {
        showToast('Please enter the JE/SSE Inspector ID first.', 'warning');
        document.getElementById('baker-worker-id').focus();
        return;
      }
      if (!make) {
        showToast('Please select the Make.', 'warning');
        return;
      }
      const month = parseInt(monthInput, 10);
      if (isNaN(month) || month < 1 || month > 12) {
        showToast('Please enter a valid Month (1-12).', 'warning');
        return;
      }
      const year = parseInt(yearInput, 10);
      if (isNaN(year) || year < 1990 || year > 2035) {
        showToast('Please enter a valid Year (e.g. 2023).', 'warning');
        return;
      }
      if (!serialNo) {
        showToast('Please enter the Serial Number.', 'warning');
        return;
      }

      // Check future date
      const now = new Date();
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth() + 1;
      if (year > currentYear || (year === currentYear && month > currentMonth)) {
        showToast('Manufacturing date cannot be in the future.', 'warning');
        return;
      }

      // Format legacyNo and ctrbId
      const makeCode = make.charAt(0).toUpperCase();
      const mStr = month.toString().padStart(2, '0');
      const yStr = year.toString().slice(-2);
      const sStr = serialNo.toString().padStart(6, '0').slice(-6);
      const ctrbId = `${makeCode}-${mStr}${yStr}-${sStr}`;
      const legacyNo = `${mStr}-${yStr}-${serialNo}`;

      // Check duplicate locally
      const duplicateLocal = state.ctrbs.find(c => c.ctrbId === ctrbId && c.status !== 'mounted' && c.status !== 'visual_rejected' && c.status !== 'baker_rejected');
      if (duplicateLocal) {
        showToast(`CTRB ${ctrbId} is already active in the workshop.`, 'danger');
        return;
      }

      // Count existing jobs in history to compute jobNo (jobs only, not master logs)
      const existingJobs = state.ctrbs.filter(c => c.ctrbId === ctrbId);
      const maxJobNo = existingJobs.reduce((max, j) => Math.max(max, Number(j.jobNo) || 0), 0);
      const nextJobNo = maxJobNo + 1;

      // Calculations for Age
      const ageMonths = (currentYear - year) * 12 + (currentMonth - month);

      const receiptDate = now.toISOString().split('T')[0];

      const payload = {
        ctrbId,
        jobNo: nextJobNo,
        purpose: 'New Cup Registered at Baker',
        receiptDate,
        bearingClass,
        make,
        mfgMonth: month,
        mfgYear: year,
        serialNo,
        ageMonths,
        workerId
      };

      apiJson('/api/jobs/register-new-cup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      .then(data => {
        // Successful registration — only add master if not already present
        const masterExists = state.ctrbLogs.some(l => l.ctrbId === ctrbId);
        if (!masterExists) {
          const newMaster = {
            ctrbId: ctrbId,
            ctrbNo: legacyNo,
            make: make,
            mfgMonth: month,
            mfgYear: year,
            serialNo: serialNo,
            ctrbClass: bearingClass,
            regDate: receiptDate,
            status: 'active'
          };
          state.ctrbLogs.push(newMaster);
        }

        const newJob = {
          jobId: `${ctrbId}/JOB-${nextJobNo}`,
          jobNo: nextJobNo,
          ctrbId: ctrbId,
          ctrbNo: legacyNo,
          make: make,
          ctrbClass: bearingClass,
          dismantleDate: receiptDate,
          mfgMonth: month,
          mfgYear: year,
          ageMonths: ageMonths,
          status: 'visual_passed',
          dismantleRemarks: 'New Cup Registered at Baker',
          dismantleWorkerId: workerId,
          createdTimestamp: Date.now(),
          purpose: 'New Cup Registered at Baker',
          visualDetails: {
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
          }
        };
        state.ctrbs.push(newJob);
        saveToStorage();

        showToast(`Successfully registered New Cup and created Job ${nextJobNo}!`, 'success');

        // Reset registration form
        formContainer.style.display = 'none';
        if (newCupToggle) {
          newCupToggle.innerHTML = `<i data-lucide="plus-circle" style="width: 14px; height: 14px; margin-right:4px; vertical-align:middle;"></i> Use New Cup`;
          if (window.safeCreateIcons) window.safeCreateIcons();
        }
        document.getElementById('baker-new-make').value = '';
        document.getElementById('baker-new-month').value = '';
        document.getElementById('baker-new-year').value = '';
        document.getElementById('baker-new-serial').value = '';
        document.getElementById('baker-new-class').value = 'E';

        // Refresh dropdowns and auto select
        populateDropdowns();
        
        // Select the newly registered CTRB in Baker Select and open active job
        const bakerSelect = document.getElementById('baker-ctrb-select');
        if (bakerSelect) {
          bakerSelect.value = newJob.jobId;
          bakerSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }

        // Click the corresponding toggle button in deck-baker-ctrb to activate UI styling
        const deckBtn = document.querySelector(`#deck-baker-ctrb button[data-value="${newJob.jobId}"]`);
        if (deckBtn) {
          deckBtn.classList.add('active');
        }
      })
      .catch(err => {
        showToast('Registration failed or server offline.', 'danger');
      });
    });
  }
}

if (bakerSelect) {
  bakerSelect.addEventListener('change', () => {
    const ctrbNo = bakerSelect.value;
    if (!ctrbNo) {
      bakerWrapper.style.display = 'none';
      document.getElementById('baker-job-info-card').style.display = 'none';
      return;
    }
    bakerWrapper.style.display = 'block';

    const ctrb = getActiveJob(ctrbNo);
    if (ctrb) {
      document.getElementById('baker-job-info-card').style.display = 'block';
      document.getElementById('baker-info-id-job').innerText = `${ctrb.ctrbId} / JOB ${ctrb.jobNo}`;
      document.getElementById('baker-info-make').innerText = ctrb.make;
      document.getElementById('baker-info-mfg').innerText = `${ctrb.mfgMonth.toString().padStart(2, '0')}/${ctrb.mfgYear}`;
      document.getElementById('baker-info-class').innerText = `Class ${ctrb.ctrbClass || 'E'}`;
      document.getElementById('baker-info-purpose').innerText = ctrb.purpose || 'Overhaul';
      document.getElementById('baker-info-receipt').innerText = ctrb.dismantleDate || '';
      document.getElementById('baker-info-visual-status').innerText = ctrb.status === 'visual_passed' ? 'PASSED' : ctrb.status;
      
      // Allowed date range string display
      const cupMonth = parseInt(ctrb.mfgMonth, 10);
      const cupYear = parseInt(ctrb.mfgYear, 10);
      const earliestStr = formatMfgMonthYear(cupMonth, cupYear - 5);
      const latestStr = formatMfgMonthYear(cupMonth, cupYear + 5);
      const rangeText = `${earliestStr} — ${latestStr}`;
      document.getElementById('baker-cone1-allowed-range').innerText = rangeText;
      document.getElementById('baker-cone2-allowed-range').innerText = rangeText;
      
      safeCreateIcons();
    } else {
      document.getElementById('baker-job-info-card').style.display = 'none';
    }

    // Reset variables and views
    bakerCupResult = '';
    cone1Attempts = [];
    cone2Attempts = [];
    cone1Passed = false;
    cone2Passed = false;

    document.getElementById('btn-bcup-pass').classList.remove('active');
    document.getElementById('btn-bcup-reject').classList.remove('active');
    if (document.getElementById('baker-cup-source')) document.getElementById('baker-cup-source').value = 'Original';
    setToggleValue('cone1-source', '');
    setToggleValue('cone2-source', '');
    setToggleValue('cone1-mfg-month', '');
    document.getElementById('cone1-mfg-year').value = '';
    setToggleValue('cone2-mfg-month', '');
    document.getElementById('cone2-mfg-year').value = '';
    if (document.getElementById('cone1-refurbished-select')) document.getElementById('cone1-refurbished-select').value = '';
    if (document.getElementById('cone2-refurbished-select')) document.getElementById('cone2-refurbished-select').value = '';
    if (document.getElementById('cone1-new-inputs')) document.getElementById('cone1-new-inputs').style.display = 'none';
    if (document.getElementById('cone2-new-inputs')) document.getElementById('cone2-new-inputs').style.display = 'none';
    if (document.getElementById('cone1-refurbished-inputs')) document.getElementById('cone1-refurbished-inputs').style.display = 'none';
    if (document.getElementById('cone2-refurbished-inputs')) document.getElementById('cone2-refurbished-inputs').style.display = 'none';
    if (document.getElementById('cone1-refurbished-info')) document.getElementById('cone1-refurbished-info').style.display = 'none';
    if (document.getElementById('cone2-refurbished-info')) document.getElementById('cone2-refurbished-info').style.display = 'none';
    document.getElementById('cone1-compat-alert').style.display = 'none';
    document.getElementById('cone2-compat-alert').style.display = 'none';
    document.getElementById('cone1-baker-decision-row').style.display = 'none';
    document.getElementById('cone2-baker-decision-row').style.display = 'none';
    if (document.getElementById('cone1-history-card')) document.getElementById('cone1-history-card').style.display = 'none';
    if (document.getElementById('cone2-history-card')) document.getElementById('cone2-history-card').style.display = 'none';
    document.getElementById('btn-bcone1-pass').classList.remove('active');
    document.getElementById('btn-bcone1-reject').classList.remove('active');
    document.getElementById('btn-bcone2-pass').classList.remove('active');
    document.getElementById('btn-bcone2-reject').classList.remove('active');

    setBakerWizardStep(1);
  });
}

function formatMfgMonthYear(month, year) {
  return `${month.toString().padStart(2, '0')}/${year}`;
}

// ==========================================
// PHASE 3: MANUAL DIMENSION CHECK STATUSES ONLY
// ==========================================

const dimensionSelect = document.getElementById('dimension-ctrb-select');
const dimensionWorkerInput = document.getElementById('dimension-worker-id');
const dimensionWrapper = document.getElementById('dimension-inputs-wrapper');

dimensionSelect.addEventListener('change', () => {
  const ctrbNo = dimensionSelect.value;
  if (!ctrbNo) {
    dimensionWrapper.style.display = 'none';
    return;
  }
  dimensionWrapper.style.display = 'block';
  
  // Keep values reset but auto-fill sign-offs
  const activeSession = localStorage.getItem('ctrb_tracker_session');
  if (activeSession) autoFillUserFields(JSON.parse(activeSession));

  const ctrb = getActiveJob(ctrbNo);
  if (ctrb) {
    const limits = getLimits(ctrb.ctrbClass, ctrb.make);
    const cbL = document.getElementById('lbl-cone-bore-l');
    const cbR = document.getElementById('lbl-cone-bore-r');
    const cOD = document.getElementById('lbl-cup-od');
    const cCB = document.getElementById('lbl-cup-cb');
    const gWt = document.getElementById('lbl-grease-weight');

    if (cbL) cbL.innerText = `(Max ${limits.coneBoreMax})`;
    if (cbR) cbR.innerText = `(Max ${limits.coneBoreMax})`;
    if (cOD) cOD.innerText = `(Min ${limits.cupODMin})`;
    if (cCB) cCB.innerText = `(${limits.cupCBMin} - ${limits.cupCBMax})`;
    if (gWt) gWt.innerText = `(${limits.greaseMin} - ${limits.greaseMax} g)`;
    
    // Lookup matching automated measurements
    const serial = ctrb.ctrbNo.trim().split('-').pop();
    const baker = state.bakerMeasurements ? state.bakerMeasurements.find(m => m.uniqueNo === serial) : null;
    const readingsBox = document.getElementById('baker-automated-readings-box');

    if (baker && readingsBox) {
      document.getElementById('auto-baker-cup-cb').innerText = `${baker.cupCb1 || '--'} / ${baker.cupCb2 || '--'}`;
      document.getElementById('auto-baker-cup-od').innerText = `${baker.cupOd1 || '--'} / ${baker.cupOd2 || '--'}`;
      document.getElementById('auto-baker-cone1-bore').innerText = baker.cone1Bore || '--';
      document.getElementById('auto-baker-cone2-bore').innerText = baker.cone2Bore || '--';
      readingsBox.style.display = 'block';

      // Auto-determine and pre-fill select fields
      if (baker.cupOd1 !== null && baker.cupOd2 !== null) {
        const isCupODAccept = baker.cupOd1 >= limits.cupODMin && baker.cupOd2 >= limits.cupODMin;
        setToggleValue('sheet-cup-od-status', isCupODAccept ? 'Accept' : 'Reject');
      }
      if (baker.cupCb1 !== null && baker.cupCb2 !== null) {
        const isCupCBAccept = baker.cupCb1 >= limits.cupCBMin && baker.cupCb1 <= limits.cupCBMax &&
                              baker.cupCb2 >= limits.cupCBMin && baker.cupCb2 <= limits.cupCBMax;
        setToggleValue('sheet-cup-cb-status', isCupCBAccept ? 'Accept' : 'Reject');
      }
      if (baker.cone1Bore !== null) {
        const isCone1Accept = baker.cone1Bore <= limits.coneBoreMax;
        setToggleValue('sheet-cone-bore-l-status', isCone1Accept ? 'Accept' : 'Reject');
      }
      if (baker.cone2Bore !== null) {
        const isCone2Accept = baker.cone2Bore <= limits.coneBoreMax;
        setToggleValue('sheet-cone-bore-r-status', isCone2Accept ? 'Accept' : 'Reject');
      }
    } else if (readingsBox) {
      readingsBox.style.display = 'none';
      // Reset select values to default Accept if no automated readings found
      setToggleValue('sheet-cup-od-status', 'Accept');
      setToggleValue('sheet-cup-cb-status', 'Accept');
      setToggleValue('sheet-cone-bore-l-status', 'Accept');
      setToggleValue('sheet-cone-bore-r-status', 'Accept');
    }

    // Clear and reset values
    const playInput = document.getElementById('sheet-play-value');
    const greaseInput = document.getElementById('sheet-grease-value');
    if (playInput) playInput.value = '';
    if (greaseInput) greaseInput.value = '';
    
    const playStatus = document.getElementById('play-val-status');
    const greaseStatus = document.getElementById('grease-val-status');
    if (playStatus) playStatus.style.display = 'none';
    if (greaseStatus) greaseStatus.style.display = 'none';
  }
});

function validateManualInputs() {
  const ctrbNo = dimensionSelect.value;
  if (!ctrbNo) return;
  const ctrb = getActiveJob(ctrbNo);
  if (!ctrb) return;

  const limits = getLimits(ctrb.ctrbClass, ctrb.make);

  // Play Validation
  const playInput = document.getElementById('sheet-play-value');
  const playStatus = document.getElementById('play-val-status');
  const playDevice = document.getElementById('lateral-play-device').value;
  
  if (playInput && playInput.value !== '') {
    const val = parseFloat(playInput.value);
    const min = playDevice === 'hand' ? 0.51 : 0.58;
    const max = playDevice === 'hand' ? 0.66 : 0.74;
    
    if (val >= min && val <= max) {
      playStatus.innerText = 'Accept';
      playStatus.style.backgroundColor = 'var(--success)';
      playStatus.style.color = '#fff';
    } else {
      playStatus.innerText = 'Reject';
      playStatus.style.backgroundColor = 'var(--danger)';
      playStatus.style.color = '#fff';
    }
    playStatus.style.display = 'inline-block';
  } else if (playStatus) {
    playStatus.style.display = 'none';
  }

  // Grease Validation
  const greaseInput = document.getElementById('sheet-grease-value');
  const greaseStatus = document.getElementById('grease-val-status');
  
  if (greaseInput && greaseInput.value !== '') {
    const val = parseFloat(greaseInput.value);
    
    if (val >= limits.greaseMin && val <= limits.greaseMax) {
      greaseStatus.innerText = 'Accept';
      greaseStatus.style.backgroundColor = 'var(--success)';
      greaseStatus.style.color = '#fff';
    } else {
      greaseStatus.innerText = 'Reject';
      greaseStatus.style.backgroundColor = 'var(--danger)';
      greaseStatus.style.color = '#fff';
    }
    greaseStatus.style.display = 'inline-block';
  } else if (greaseStatus) {
    greaseStatus.style.display = 'none';
  }
}

// Bind manual inputs listeners
document.addEventListener('DOMContentLoaded', () => {
  const pVal = document.getElementById('sheet-play-value');
  const gVal = document.getElementById('sheet-grease-value');
  const lpDev = document.getElementById('lateral-play-device');
  
  if (pVal) pVal.addEventListener('input', validateManualInputs);
  if (gVal) gVal.addEventListener('input', validateManualInputs);
  if (lpDev) lpDev.addEventListener('change', validateManualInputs);
  if (dimensionSelect) dimensionSelect.addEventListener('change', validateManualInputs);
});

document.getElementById('dimension-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const ctrbNo = dimensionSelect.value;
  const workerId = dimensionWorkerInput.value.trim();

  if (!ctrbNo) return;
  if (!workerId) {
    showToast('Please enter the JE/SSE Inspector ID.', 'warning');
    dimensionWorkerInput.focus();
    return;
  }

  const ctrb = getActiveJob(ctrbNo);
  if (!ctrb) return;

  const cupODStatus = document.getElementById('sheet-cup-od-status').value;
  const cupCBStatus = document.getElementById('sheet-cup-cb-status').value;

  const coneBoreLStatus = document.getElementById('sheet-cone-bore-l-status').value;
  const coneBoreRStatus = document.getElementById('sheet-cone-bore-r-status').value;

  const sealRingStatus = document.getElementById('sheet-seal-ring-status').value;
  const spacerParallelStatus = document.getElementById('sheet-spacer-parallel-status').value;

  // Read play and grease input values
  const playValStr = document.getElementById('sheet-play-value').value;
  const greaseValStr = document.getElementById('sheet-grease-value').value;

  if (playValStr === '' || greaseValStr === '') {
    showToast('Please enter numerical measurements for lateral play and grease weight.', 'warning');
    return;
  }

  const playVal = parseFloat(playValStr);
  const greaseVal = parseFloat(greaseValStr);
  const greaseMake = document.getElementById('grease-make').value;
  const playDevice = document.getElementById('lateral-play-device').value;
  const remark = document.getElementById('sheet-remark').value.trim();

  // Evaluate live validation status codes
  const playMin = playDevice === 'hand' ? 0.51 : 0.58;
  const playMax = playDevice === 'hand' ? 0.66 : 0.74;
  const playStatus = (playVal >= playMin && playVal <= playMax) ? 'Accept' : 'Reject';

  const limits = getLimits(ctrb.ctrbClass, ctrb.make);
  const greaseStatus = (greaseVal >= limits.greaseMin && greaseVal <= limits.greaseMax) ? 'Accept' : 'Reject';

  const signatures = {
    assembled: document.getElementById('sign-assembled').value.trim(),
    cupChecked: document.getElementById('sign-cup-checked').value.trim(),
    coneChecked: document.getElementById('sign-cone-checked').value.trim(),
    gauging: document.getElementById('sign-gauging').value.trim(),
    matching: document.getElementById('sign-matching').value.trim(),
    greasing: document.getElementById('sign-greasing').value.trim(),
    sealPress: document.getElementById('sign-seal-press').value.trim(),
    sseJe: document.getElementById('sign-sse-je').value.trim()
  };

  const coneBoreStatus = (coneBoreLStatus === 'Accept' && coneBoreRStatus === 'Accept') ? 'Accept' : 'Reject';

  let isRejected = [
    cupODStatus, cupCBStatus,
    coneBoreLStatus, coneBoreRStatus, sealRingStatus,
    spacerParallelStatus, playStatus, greaseStatus
  ].some(status => status === 'Reject');

  const sheetDetails = {
    cupODL: cupODStatus === 'Accept' ? limits.cupODMin : limits.cupODMin - 1,
    cupODR: cupODStatus === 'Accept' ? limits.cupODMin : limits.cupODMin - 1,
    cupCBL: cupCBStatus === 'Accept' ? (limits.cupCBMin + limits.cupCBMax)/2 : limits.cupCBMin - 1,
    cupCBR: cupCBStatus === 'Accept' ? (limits.cupCBMin + limits.cupCBMax)/2 : limits.cupCBMin - 1,
    coneBore: coneBoreStatus === 'Accept' ? limits.coneBoreMax - 0.01 : limits.coneBoreMax + 0.05,
    conePocketGap: "",
    coneFlangeGap: "",
    spacerParallel: "",
    lateralPlay: playVal,
    greaseWeight: greaseVal,

    cupODLStatus: cupODStatus,
    cupODRStatus: cupODStatus,
    cupCBLStatus: cupCBStatus,
    cupCBRStatus: cupCBStatus,
    cupDefectsLStatus: 'Accept',
    cupDefectsRStatus: 'Accept',
    
    coneBoreStatus,
    coneBoreLStatus,
    coneBoreRStatus,
    
    conePocketGapStatus: 'Accept',
    coneFlangeGapStatus: 'Accept',
    coneDefectsStatus: 'Accept',
    sealRingStatus,
    spacerParallelStatus,
    playStatus,
    greaseStatus,
    greaseMake,
    playDevice,
    remark,
    date: new Date().toISOString().split('T')[0]
  };

  if (isRejected) {
    const confirmReject = confirm(`The manual sheet contains REJECTED checklists. Confirm scrap under JE/SSE ${signatures.sseJe}?`);
    if (confirmReject) {
      ctrb.status = 'visual_rejected';
      ctrb.dimensionWorkerId = workerId;
      ctrb.sheetDetails = sheetDetails;
      ctrb.signatures = signatures;

      const rej = {
        id: 'rej-' + Date.now(),
        date: new Date().toISOString().split('T')[0],
        ctrbNo: ctrb.ctrbNo,
        make: ctrb.make,
        component: 'Outer Ring (Cup)',
        defect: `Inspection R/CTRB/OVERHAUL/01 Checked Reject. SSE: ${signatures.sseJe}`,
        phase: 'Dimension',
        jobId: ctrb.jobId || '',
        ctrbId: ctrb.ctrbId || ctrb.ctrbNo,
        jobNo: ctrb.jobNo || 1,
        quantity: 1,
        defectivePart: 'Cup',
        defectReason: 'Dimensional Non-Conformance',
        remarks: `SSE: ${signatures.sseJe}`,
        operatorId: workerId
      };
      state.rejections.push(rej);
      apiJson('/api/rejections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rej)
      }).catch(err => {
        console.error('Failed to sync dimension rejection:', err);
        showToast(`Rejection sync error: ${err.message}`, 'danger');
      });

      saveToStorage();
      apiJson('/api/jobs/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ctrb)
      }).catch(err => {
        console.error('Failed to update rejected dimension job:', err);
        showToast(`Job update error: ${err.message}`, 'danger');
      });

      showToast(`Worksheet R/CTRB/OVERHAUL/01 rejected by SSE ${signatures.sseJe}.`, 'danger');
      dimensionWrapper.style.display = 'none';
      dimensionSelect.value = '';
      dimensionWorkerInput.value = '';
    }
    return;
  }

  ctrb.status = 'dimension_passed';
  ctrb.dimensionWorkerId = workerId;
  ctrb.sheetDetails = sheetDetails;
  ctrb.signatures = signatures;

  saveToStorage();
  apiJson('/api/jobs/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(ctrb)
  }).catch(err => {
    console.error('Failed to save dimension job:', err);
    showToast(`Failed to sync dimension approval: ${err.message}`, 'danger');
  });

  showToast(`Worksheet R/CTRB/OVERHAUL/01 approved and logged by SSE ${signatures.sseJe}.`, 'success');
  
  dimensionWrapper.style.display = 'none';
  dimensionSelect.value = '';
  dimensionWorkerInput.value = '';
});

// ==========================================
// PHASE 5: DATASHEET UPLOAD & MERGE LOGIC
// ==========================================

const bakerFileInput = document.getElementById('baker-file-input');
const uploadZone = document.getElementById('upload-csv-zone');

if (uploadZone && bakerFileInput) {
  ['dragenter', 'dragover'].forEach(eventName => {
    uploadZone.addEventListener(eventName, (e) => {
      e.preventDefault();
      uploadZone.classList.add('dragover');
    }, false);
  });

  ['dragleave', 'drop'].forEach(eventName => {
    uploadZone.addEventListener(eventName, (e) => {
      e.preventDefault();
      uploadZone.classList.remove('dragover');
    }, false);
  });

  uploadZone.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    const files = dt.files;
    if (files.length > 0) {
      bakerFileInput.files = files;
      handleEodXLSXFile(files[0]);
    }
  });

  bakerFileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) {
      handleEodXLSXFile(e.target.files[0]);
    }
  });
}

function handleEodXLSXFile(file) {
  const reader = new FileReader();
  reader.onload = function(e) {
    const data = new Uint8Array(e.target.result);
    try {
      const workbook = XLSX.read(data, { type: 'array' });
      parseAndMergeEodXLSX(workbook);
    } catch (err) {
      showToast('Error reading Excel workbook. Ensure file is a valid XLSX.', 'danger');
    }
  };
  reader.readAsArrayBuffer(file);
}

function parseAndMergeEodXLSX(workbook) {
  let matchedCount = 0;

  // We parse the first sheet in the uploaded daily workbook
  if (workbook.SheetNames.length === 0) {
    showToast('Uploaded workbook contains no sheets.', 'danger');
    return;
  }

  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1 });

  if (!aoa || aoa.length < 4) {
    showToast('Invalid spreadsheet format. Empty or insufficient rows.', 'danger');
    return;
  }

  // 1. Scan Row 1 & Row 2 for Top Meta Headers (Index 0 and 1)
  let partNo = "", partName = "", fromVal = "", toVal = "";
  let opHeader = "", shift = "", reportDate = "", fixture = "";

  const r1 = aoa[0] || [];
  for (let i = 0; i < r1.length; i++) {
    const v = String(r1[i]).trim().toLowerCase();
    if (v.includes("part no")) partNo = String(r1[i + 1] || "");
    else if (v.includes("part name")) partName = String(r1[i + 1] || "");
    else if (v.includes("from")) fromVal = String(r1[i + 1] || "");
    else if (v.includes("to")) toVal = String(r1[i + 1] || "");
  }

  const r2 = aoa[1] || [];
  for (let i = 0; i < r2.length; i++) {
    const v = String(r2[i]).trim().toLowerCase();
    if (v.includes("operator")) opHeader = String(r2[i + 1] || "");
    else if (v.includes("shift")) shift = String(r2[i + 1] || "");
    else if (v.includes("report date")) reportDate = String(r2[i + 1] || "");
    else if (v.includes("fixture")) fixture = String(r2[i + 1] || "");
  }

  // 2. Scan Rows 2 to 6 to find the Table Header Row containing "Unique No."
  let headerRowIdx = -1;
  for (let r = 2; r < Math.min(10, aoa.length); r++) {
    const row = aoa[r] || [];
    if (row.some(cell => String(cell).trim().toLowerCase().includes("unique no"))) {
      headerRowIdx = r;
      break;
    }
  }

  if (headerRowIdx === -1) {
    showToast('Failed to locate "Unique No." column header row.', 'danger');
    return;
  }

  // 3. Map columns sequentially while tracking duplicate headers ("Make", "MMYY")
  const headerRow = aoa[headerRowIdx];
  let colMap = {};
  let makeIndices = [];
  let mmyyIndices = [];

  headerRow.forEach((cell, idx) => {
    if (cell === null || cell === undefined) return;
    const val = String(cell).trim().toLowerCase();
    
    if (val.includes("unique no")) colMap.uniqueNo = idx;
    else if (val === "make") makeIndices.push(idx);
    else if (val === "mmyy") mmyyIndices.push(idx);
    else if (val === "sr.") colMap.sr = idx;
    else if (val === "date") colMap.date = idx;
    else if (val === "batch") colMap.batch = idx;
    else if (val === "operator") colMap.operator = idx;
    
    else if (val === "cup cb-1") colMap.cupCB1 = idx;
    else if (val === "cup cb-1 ova") colMap.cupCB1Ova = idx;
    else if (val === "cup od-1") colMap.cupOD1 = idx;
    else if (val === "cup od-1 ova") colMap.cupOD1Ova = idx;
    
    else if (val === "cup cb-2") colMap.cupCB2 = idx;
    else if (val === "cup cb-2 ova") colMap.cupCB2Ova = idx;
    else if (val === "cup od-2") colMap.cupOD2 = idx;
    else if (val === "cup od-2 ova") colMap.cupOD2Ova = idx;
    
    else if (val === "cone-1 upr id") colMap.cone1UprID = idx;
    else if (val === "cone-1 upr id ova") colMap.cone1UprIDOva = idx;
    else if (val === "cone-1 lwr id") colMap.cone1LwrID = idx;
    else if (val === "cone-1 lwr id ova") colMap.cone1LwrIDOva = idx;
    
    else if (val === "cone-2 upr id") colMap.cone2UprID = idx;
    else if (val === "cone-2 upr id ova") colMap.cone2UprIDOva = idx;
    else if (val === "cone-2 lwr id") colMap.cone2LwrID = idx;
    else if (val === "cone-2 lwr id ova") colMap.cone2LwrIDOva = idx;
    
    else if (val === "remarks") colMap.remarks = idx;
  });

  colMap.cupMake = makeIndices[0] !== undefined ? makeIndices[0] : -1;
  colMap.cone1Make = makeIndices[1] !== undefined ? makeIndices[1] : -1;
  colMap.cone2Make = makeIndices[2] !== undefined ? makeIndices[2] : -1;
  colMap.cupMMYY = mmyyIndices[0] !== undefined ? mmyyIndices[0] : -1;
  colMap.cone1MMYY = mmyyIndices[1] !== undefined ? mmyyIndices[1] : -1;
  colMap.cone2MMYY = mmyyIndices[2] !== undefined ? mmyyIndices[2] : -1;

  if (colMap.uniqueNo === undefined) {
    showToast('Could not map Unique No. column in table.', 'danger');
    return;
  }

  // 4. Iterate over rows to update CTRBs in local state
  for (let r = headerRowIdx + 1; r < aoa.length; r++) {
    const row = aoa[r];
    if (!row || row.length === 0) continue;

    const uniqueNoVal = String(row[colMap.uniqueNo] || '').trim();
    if (!uniqueNoVal) continue;

    let ctrb = getActiveJob(uniqueNoVal);
    
    const getVal = (colIdx) => (colIdx !== undefined && colIdx !== -1 && row[colIdx] !== undefined) ? parseFloat(row[colIdx]) : null;
    const getStr = (colIdx) => (colIdx !== undefined && colIdx !== -1 && row[colIdx] !== undefined) ? String(row[colIdx]).trim() : '';

    if (!ctrb) {
      // Auto-register unregistered bearings directly from EOD sheet row
      let mfgMonth = 1;
      let mfgYear = 2026;
      const mmyyStr = getStr(colMap.cupMMYY);
      if (mmyyStr && mmyyStr.length === 4) {
        mfgMonth = parseInt(mmyyStr.substring(0, 2)) || 1;
        mfgYear = 2000 + (parseInt(mmyyStr.substring(2, 4)) || 26);
      }
      
      const dismantleDate = getStr(colMap.date) || new Date().toISOString().split('T')[0];
      let ageMonths = 0;
      try {
        const dDate = new Date(dismantleDate);
        ageMonths = (dDate.getFullYear() - mfgYear) * 12 + (dDate.getMonth() + 1 - mfgMonth);
      } catch (err) {
        ageMonths = 0;
      }

      ctrb = {
        ctrbNo: uniqueNoVal,
        make: getStr(colMap.cupMake) || "NBC",
        ctrbClass: uniqueNoVal.toLowerCase().includes('k') ? "K" : "E",
        dismantleDate: dismantleDate,
        mfgMonth,
        mfgYear,
        ageMonths: ageMonths >= 0 ? ageMonths : 0,
        status: 'dismantled',
        dismantleRemarks: "Auto-registered via daily inspection sheet upload",
        dismantleWorkerId: getStr(colMap.operator) || "UPLOAD_AUTO",
        visualWorkerId: getStr(colMap.operator) || "UPLOAD_AUTO",
        dimensionWorkerId: getStr(colMap.operator) || "UPLOAD_AUTO",
        mountingWorkerId: null,
        visualDetails: {
          cup_surface: "ok", cup_raceways: "ok", cup_wear_band: "ok",
          cone_left: "ok", cone_right: "ok",
          seal_wear_ring: "ok", wear_ring_fit: "ok", backing_ring_vent: "ok",
          cap_surface_c: "ok", capscrew_threads: "ok", axle_threads: "ok",
          threads_lubricated: "ok", packing_check: "ok"
        },
        mountingDetails: null
      };
      state.ctrbs.push(ctrb);
    }

    // Initialize Dimension details if empty (auto pass/confirm checkmarks)
    if (!ctrb.sheetDetails) {
      ctrb.sheetDetails = {
        cupODLStatus: "Accept", cupODRStatus: "Accept", cupCBLStatus: "Accept", cupCBRStatus: "Accept",
        cupDefectsLStatus: "Accept", cupDefectsRStatus: "Accept", coneBoreStatus: "Accept",
        conePocketGapStatus: "Accept", coneFlangeGapStatus: "Accept", coneDefectsStatus: "Accept",
        sealRingStatus: "Accept", spacerParallelStatus: "Accept", playStatus: "Accept", greaseStatus: "Accept",
        greaseMake: "Servogem RR3", playDevice: "hand", remark: "Uploaded EOD Data",
        date: getStr(colMap.date) || new Date().toISOString().split('T')[0]
      };
      ctrb.signatures = {
        assembled: getStr(colMap.operator) || "UPLOAD",
        cupChecked: getStr(colMap.operator) || "UPLOAD",
        coneChecked: getStr(colMap.operator) || "UPLOAD",
        gauging: getStr(colMap.operator) || "UPLOAD",
        matching: getStr(colMap.operator) || "UPLOAD",
        greasing: getStr(colMap.operator) || "UPLOAD",
        sealPress: getStr(colMap.operator) || "UPLOAD",
        sseJe: opHeader || "UPLOAD_SUPERVISOR"
      };
    }

    // Populate parsed actual measurements
    ctrb.eodMeasurements = {
      sr: getStr(colMap.sr),
      date: getStr(colMap.date),
      batch: getStr(colMap.batch),
      operator: getStr(colMap.operator),
      uniqueNo: uniqueNoVal,
      
      cupMake: getStr(colMap.cupMake),
      cupMMYY: getStr(colMap.cupMMYY),
      cupCB1: getVal(colMap.cupCB1),
      cupCB1Ova: getVal(colMap.cupCB1Ova),
      cupOD1: getVal(colMap.cupOD1),
      cupOD1Ova: getVal(colMap.cupOD1Ova),
      cupCB2: getVal(colMap.cupCB2),
      cupCB2Ova: getVal(colMap.cupCB2Ova),
      cupOD2: getVal(colMap.cupOD2),
      cupOD2Ova: getVal(colMap.cupOD2Ova),
      
      cone1Make: getStr(colMap.cone1Make),
      cone1MMYY: getStr(colMap.cone1MMYY),
      cone1UprID: getVal(colMap.cone1UprID),
      cone1UprIDOva: getVal(colMap.cone1UprIDOva),
      cone1LwrID: getVal(colMap.cone1LwrID),
      cone1LwrIDOva: getVal(colMap.cone1LwrIDOva),
      
      cone2Make: getStr(colMap.cone2Make),
      cone2MMYY: getStr(colMap.cone2MMYY),
      cone2UprID: getVal(colMap.cone2UprID),
      cone2UprIDOva: getVal(colMap.cone2UprIDOva),
      cone2LwrID: getVal(colMap.cone2LwrID),
      cone2LwrIDOva: getVal(colMap.cone2LwrIDOva),
      
      remarks: getStr(colMap.remarks),

      // Hdr Meta
      partNo, partName, fromVal, toVal, opHeader, shift, reportDate, fixture
    };

    // Automated Quality Gate Validation against IR Standards
    const limits = getLimits(ctrb.ctrbClass, ctrb.make);
    let rejectReasons = [];
    const cb1 = ctrb.eodMeasurements.cupCB1;
    const cb2 = ctrb.eodMeasurements.cupCB2;
    const od1 = ctrb.eodMeasurements.cupOD1;
    const od2 = ctrb.eodMeasurements.cupOD2;
    const cone1U = ctrb.eodMeasurements.cone1UprID;
    const cone1L = ctrb.eodMeasurements.cone1LwrID;
    const cone2U = ctrb.eodMeasurements.cone2UprID;
    const cone2L = ctrb.eodMeasurements.cone2LwrID;

    if (cb1 !== null && (cb1 < limits.cupCBMin || cb1 > limits.cupCBMax)) rejectReasons.push(`Cup CB-1 (${cb1} mm) out of limits [${limits.cupCBMin} - ${limits.cupCBMax}]`);
    if (cb2 !== null && (cb2 < limits.cupCBMin || cb2 > limits.cupCBMax)) rejectReasons.push(`Cup CB-2 (${cb2} mm) out of limits [${limits.cupCBMin} - ${limits.cupCBMax}]`);
    if (od1 !== null && od1 < limits.cupODMin) rejectReasons.push(`Cup OD-1 (${od1} mm) below minimum [${limits.cupODMin}]`);
    if (od2 !== null && od2 < limits.cupODMin) rejectReasons.push(`Cup OD-2 (${od2} mm) below minimum [${limits.cupODMin}]`);
    
    if (cone1U !== null && cone1U > limits.coneBoreMax) rejectReasons.push(`Cone-1 Upper ID (${cone1U} mm) exceeds limit [${limits.coneBoreMax}]`);
    if (cone1L !== null && cone1L > limits.coneBoreMax) rejectReasons.push(`Cone-1 Lower ID (${cone1L} mm) exceeds limit [${limits.coneBoreMax}]`);
    if (cone2U !== null && cone2U > limits.coneBoreMax) rejectReasons.push(`Cone-2 Upper ID (${cone2U} mm) exceeds limit [${limits.coneBoreMax}]`);
    if (cone2L !== null && cone2L > limits.coneBoreMax) rejectReasons.push(`Cone-2 Lower ID (${cone2L} mm) exceeds limit [${limits.coneBoreMax}]`);

    if (ctrb.ageMonths > 120) {
      rejectReasons.push(`Cup service life exceeded limit (>10 Years, calculated ${ctrb.ageMonths} months)`);
    }

    if (rejectReasons.length > 0) {
      ctrb.status = 'visual_rejected';
      rejectReasons.forEach(reason => {
        state.rejections.push({
          id: 'rej-' + Date.now() + Math.random().toString(36).substr(2, 4),
          date: getStr(colMap.date) || new Date().toISOString().split('T')[0],
          ctrbNo: ctrb.ctrbNo,
          make: ctrb.make,
          component: 'Automatic Gate Validation',
          defect: `${reason} (Flagged on XLSX Ingestion)`,
          phase: 'Dimension'
        });
      });
    } else {
      ctrb.status = 'dimension_passed';
    }

    // Map back key fields to sheetDetails to satisfy baseline forms
    ctrb.sheetDetails.cupODL = ctrb.eodMeasurements.cupOD1;
    ctrb.sheetDetails.cupODR = ctrb.eodMeasurements.cupOD2;
    ctrb.sheetDetails.cupCBL = ctrb.eodMeasurements.cupCB1;
    ctrb.sheetDetails.cupCBR = ctrb.eodMeasurements.cupCB2;
    ctrb.sheetDetails.coneBore = ctrb.eodMeasurements.cone1UprID;
    ctrb.sheetDetails.remark = ctrb.eodMeasurements.remarks;

    matchedCount++;
  }

  if (matchedCount > 0) {
    saveToStorage();
    showToast(`Successfully merged and saved custom measurements for ${matchedCount} CTRB number(s).`, 'success');
  } else {
    showToast('No matching registered CTRBs found in uploaded XLSX sheet.', 'danger');
  }
}

function simulateXLSXUpload(e) {
  e.stopPropagation();
  const activeCtrbs = state.ctrbs.filter(c => ['visual_passed', 'dimension_passed', 'mounted'].includes(c.status));
  if (activeCtrbs.length === 0) {
    showToast('No active overhaul CTRBs in workshop pipeline to update measurements.', 'warning');
    return;
  }

  let updateCount = 0;
  activeCtrbs.forEach(ctrb => {
    const isK = ctrb.ctrbClass === 'K';
    const cupOD = isK ? 249.610 : 220.482;
    const cupCB = isK ? 238.100 : 209.520;
    const cone = isK ? 157.145 : 144.475;

    if (!ctrb.sheetDetails) {
      ctrb.sheetDetails = {
        cupODLStatus: "Accept", cupODRStatus: "Accept", cupCBLStatus: "Accept", cupCBRStatus: "Accept",
        cupDefectsLStatus: "Accept", cupDefectsRStatus: "Accept", coneBoreStatus: "Accept",
        conePocketGapStatus: "Accept", coneFlangeGapStatus: "Accept", coneDefectsStatus: "Accept",
        sealRingStatus: "Accept", spacerParallelStatus: "Accept", playStatus: "Accept", greaseStatus: "Accept",
        greaseMake: "Servogem RR3", playDevice: "hand", remark: "Simulated EOD Sheet",
        date: new Date().toISOString().split('T')[0]
      };
      ctrb.signatures = {
        assembled: "WRK-201", cupChecked: "WRK-114", coneChecked: "WRK-116", gauging: "WRK-302",
        matching: "WRK-302", greasing: "WRK-410", sealPress: "WRK-415", sseJe: "SSE-MALHOTRA"
      };
      ctrb.status = 'dimension_passed';
    }

    ctrb.eodMeasurements = {
      sr: String(updateCount + 1),
      date: new Date().toISOString().split('T')[0],
      batch: "B-26",
      operator: "WRK-201",
      uniqueNo: ctrb.ctrbNo,
      
      cupMake: ctrb.make,
      cupMMYY: "0824",
      cupCB1: parseFloat((cupCB + Math.random() * 0.04).toFixed(3)),
      cupCB1Ova: 0.02,
      cupOD1: parseFloat((cupOD + Math.random() * 0.04).toFixed(3)),
      cupOD1Ova: 0.03,
      cupCB2: parseFloat((cupCB + Math.random() * 0.04).toFixed(3)),
      cupCB2Ova: 0.01,
      cupOD2: parseFloat((cupOD + Math.random() * 0.04).toFixed(3)),
      cupOD2Ova: 0.02,
      
      cone1Make: "NBC",
      cone1MMYY: "0624",
      cone1UprID: parseFloat((cone + Math.random() * 0.01).toFixed(3)),
      cone1UprIDOva: 0.01,
      cone1LwrID: parseFloat((cone + Math.random() * 0.01).toFixed(3)),
      cone1LwrIDOva: 0.02,
      
      cone2Make: "NBC",
      cone2MMYY: "0624",
      cone2UprID: parseFloat((cone + Math.random() * 0.01).toFixed(3)),
      cone2UprIDOva: 0.01,
      cone2LwrID: parseFloat((cone + Math.random() * 0.01).toFixed(3)),
      cone2LwrIDOva: 0.02,
      
      remarks: "Passed daily inspection",

      partNo: "PART-CLASS-" + ctrb.ctrbClass,
      partName: "CTRB " + ctrb.ctrbClass + " CLASS",
      fromVal: "2026-07-01",
      toVal: "2026-07-30",
      opHeader: "WRK-201",
      shift: "A",
      reportDate: new Date().toISOString().split('T')[0],
      fixture: "FIX-99B"
    };

    ctrb.sheetDetails.cupODL = ctrb.eodMeasurements.cupOD1;
    ctrb.sheetDetails.cupODR = ctrb.eodMeasurements.cupOD2;
    ctrb.sheetDetails.cupCBL = ctrb.eodMeasurements.cupCB1;
    ctrb.sheetDetails.cupCBR = ctrb.eodMeasurements.cupCB2;
    ctrb.sheetDetails.coneBore = ctrb.eodMeasurements.cone1UprID;
    ctrb.sheetDetails.remark = ctrb.eodMeasurements.remarks;

    updateCount++;
  });

  saveToStorage();
  showToast(`Simulated custom EOD sheet merge on ${updateCount} CTRB(s).`, 'success');
}

function downloadSampleXLSX(e) {
  e.stopPropagation();
  const queuedCtrbs = state.ctrbs.filter(c => c.status === 'baker_passed');
  const listToExport = queuedCtrbs.length > 0 ? queuedCtrbs : [{ ctrbNo: "SAMPLE-NBC-10-25", make: "NBC", ctrbClass: "E" }];

  const wb = XLSX.book_new();

  // Create a template matching the exact layout
  const headers = [
    ["Part no.", "PART-CLASS-E", "Part Name", "CTRB E-Class Cup/Cone", "From", "01/07/2026", "To", "30/07/2026"],
    ["Operator", "WRK-201", "Shift", "A", "Report date", "2026-07-16", "Fixture", "FIX-88A"],
    [], // empty spacer row
    // Table column names row 4 (Index 3)
    ["Sr.", "Date", "Batch", "Operator", "Unique No.", "Make", "MMYY", "CUP CB-1", "CUP CB-1 OVA", "CUP OD-1", "CUP OD-1 OVA", "CUP CB-2", "CUP CB-2 OVA", "CUP OD-2", "CUP OD-2 OVA", "Make", "MMYY", "Cone-1 UPR ID", "Cone-1 UPR ID OVA", "Cone-1 LWR ID", "Cone-1 LWR ID OVA", "Make", "MMYY", "Cone-2 UPR ID", "Cone-2 UPR ID OVA", "Cone-2 LWR ID", "Cone-2 LWR ID OVA", "Remarks"]
  ];

  listToExport.forEach((ctrb, idx) => {
    const isK = ctrb.ctrbClass === 'K';
    const cupOD = isK ? 249.610 : 220.482;
    const cupCB = isK ? 238.100 : 209.520;
    const cone = isK ? 157.145 : 144.475;

    headers.push([
      String(idx + 1),
      new Date().toISOString().split('T')[0],
      "B-26",
      "WRK-201",
      ctrb.ctrbNo,
      ctrb.make,
      "0824",
      String(cupCB),
      "0.02",
      String(cupOD),
      "0.03",
      String(cupCB),
      "0.01",
      String(cupOD),
      "0.02",
      "NBC",
      "0624",
      String(cone),
      "0.01",
      String(cone),
      "0.02",
      "NBC",
      "0624",
      String(cone),
      "0.01",
      String(cone),
      "0.02",
      "Passed checks"
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(headers);
  XLSX.utils.book_append_sheet(wb, ws, "Inspection_Template");

  XLSX.writeFile(wb, `R_CTRB_Custom_Import_Template.xlsx`);
  showToast('Daily custom XLSX import template downloaded.', 'info');
}

// ==========================================
// PHASE 4: MOUNTING & PRESSURE CHECKS (R/WS/BN-MNTG)
// ==========================================

function updateMountedCtrbDetails(side) {
  const select = document.getElementById(`mount-ctrb-${side}`);
  const detailsDiv = document.getElementById(`details-ctrb-${side}`);
  const ctrbNo = select.value;

  if (!ctrbNo) {
    if (detailsDiv) detailsDiv.style.display = 'none';
    populateDropdowns();
    return;
  }

  const ctrb = getActiveJob(ctrbNo);
  if (!ctrb) return;

  if (detailsDiv) {
    detailsDiv.style.display = 'block';
    detailsDiv.innerHTML = `
      <p>Class: <span>Class ${ctrb.ctrbClass}</span></p>
      <p>Manufacturer: <span>${ctrb.make}</span></p>
      <p>Age: <span>${formatAge(ctrb.ageMonths)}</span></p>
      <p>Lateral Play: <span>${ctrb.sheetDetails ? ctrb.sheetDetails.lateralPlay : '-'} mm</span></p>
      <p>Grease Weight: <span>${ctrb.sheetDetails ? ctrb.sheetDetails.greaseWeight : '-'} g</span></p>
    `;
  }

  populateDropdowns();
}
window.updateMountedCtrbDetails = updateMountedCtrbDetails;

document.getElementById('mounting-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const workerId = document.getElementById('mount-worker-id').value.trim();
  const wheelNo = document.getElementById('mount-wheel-no').value.trim();
  const axleNo = document.getElementById('mount-axle-no').value.trim();
  const mountDate = document.getElementById('mount-date').value;

  const wheelRegex = /^\d{2}-\d{2}-\d{4}$/;
  if (!wheelRegex.test(wheelNo)) {
    showToast('Invalid Wheel Set Number format! Must be YY-Week-xxxx (e.g., 06-26-0571).', 'danger');
    return;
  }
  
  const ctrbLeft = document.getElementById('mount-ctrb-left').value;
  const sdL = parseFloat(document.getElementById('mount-sd-l').value);
  const jd1L = parseFloat(document.getElementById('mount-jd1-l').value);
  const jd2L = parseFloat(document.getElementById('mount-jd2-l').value);
  const jd3L = parseFloat(document.getElementById('mount-jd3-l').value);
  const pressL = parseFloat(document.getElementById('mount-press-l').value);
  const playL = parseFloat(document.getElementById('mount-play-l').value);

  const ctrbRight = document.getElementById('mount-ctrb-right').value;
  const sdR = parseFloat(document.getElementById('mount-sd-r').value);
  const jd1R = parseFloat(document.getElementById('mount-jd1-r').value);
  const jd2R = parseFloat(document.getElementById('mount-jd2-r').value);
  const jd3R = parseFloat(document.getElementById('mount-jd3-r').value);
  const pressR = parseFloat(document.getElementById('mount-press-r').value);
  const playR = parseFloat(document.getElementById('mount-play-r').value);

  const operator = document.getElementById('mount-operator').value;

  if (ctrbLeft === ctrbRight) {
    showToast('You cannot mount the same CTRB on both Left and Right sides!', 'danger');
    return;
  }

  const errors = [];
  const validateSide = (side, sd, jd1, jd2, jd3, press, play) => {
    if (Number.isNaN(sd) || sd < 178.562 || sd > 178.613) {
      errors.push(`${side} Shoulder Diameter (${Number.isNaN(sd) ? 'blank' : sd + ' mm'}) out of spec [178.562 to 178.613 mm]`);
    }
    const jdMin = 144.534, jdMax = 144.560;
    if (Number.isNaN(jd1) || jd1 < jdMin || jd1 > jdMax) errors.push(`${side} Journal Dia 1 (${Number.isNaN(jd1) ? 'blank' : jd1 + ' mm'}) out of spec [144.534 to 144.560 mm]`);
    if (Number.isNaN(jd2) || jd2 < jdMin || jd2 > jdMax) errors.push(`${side} Journal Dia 2 (${Number.isNaN(jd2) ? 'blank' : jd2 + ' mm'}) out of spec [144.534 to 144.560 mm]`);
    if (Number.isNaN(jd3) || jd3 < jdMin || jd3 > jdMax) errors.push(`${side} Journal Dia 3 (${Number.isNaN(jd3) ? 'blank' : jd3 + ' mm'}) out of spec [144.534 to 144.560 mm]`);
    if (Number.isNaN(press) || press < 45 || press > 55) {
      errors.push(`${side} Mounting Pressure (${Number.isNaN(press) ? 'blank' : press + ' Tons'}) out of limits [50 ± 5 Tons]`);
    }
    if (Number.isNaN(play) || play < 0.03 || play > 0.38) {
      errors.push(`${side} Mounted Play (${Number.isNaN(play) ? 'blank' : play + ' mm'}) out of limits [0.03 to 0.38 mm]`);
    }
  };

  validateSide('Left-Hand', sdL, jd1L, jd2L, jd3L, pressL, playL);
  validateSide('Right-Hand', sdR, jd1R, jd2R, jd3R, pressR, playR);

  if (errors.length > 0) {
    let errorHTML = 'The following mounting parameters (R/WS/BN-MNTG) are NON-CONFORMING:\n\n';
    errors.forEach(err => errorHTML += `• ${err}\n`);
    alert(errorHTML + '\nPlease re-check gauges or seat assembly properly before recording.');
    return;
  }

  const leftC = getActiveJob(ctrbLeft);
  const rightC = getActiveJob(ctrbRight);
  if (!leftC || !rightC) {
    showToast('Please select valid active CTRBs for both Left and Right sides.', 'danger');
    return;
  }

  const newMount = {
    wheelNo,
    axleNo,
    mountDate,
    ctrbLeft,
    makeL: leftC.make,
    sdL, jd1L, jd2L, jd3L, pressL, playL,
    ctrbRight,
    makeR: rightC.make,
    sdR, jd1R, jd2R, jd3R, pressR, playR,
    operator,
    mountingWorkerId: workerId,
    status: 'normal',
    hotAxleReportedDate: null
  };

  state.mounts.push(newMount);

  leftC.status = 'mounted';
  leftC.mountingWorkerId = workerId;
  leftC.mountingDetails = { wheelNo, axleNo, side: 'left', date: mountDate };

  rightC.status = 'mounted';
  rightC.mountingWorkerId = workerId;
  rightC.mountingDetails = { wheelNo, axleNo, side: 'right', date: mountDate };

  saveToStorage();

  // Post mounting records to server
  Promise.all([
    apiJson('/api/mounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newMount)
    }),
    apiJson('/api/jobs/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(leftC)
    }),
    apiJson('/api/jobs/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rightC)
    })
  ]).then(() => {
    showToast(`Mounted CTRBs successfully onto Wheel ${wheelNo} by ${workerId}.`, 'success');
  }).catch(err => {
    console.error('Mounting sync error:', err);
    showToast(`Mount sync error: ${err.message}`, 'danger');
  });
  
  document.getElementById('mounting-form').reset();
  document.getElementById('details-ctrb-left').style.display = 'none';
  document.getElementById('details-ctrb-right').style.display = 'none';
  document.getElementById('mount-date').value = new Date().toISOString().split('T')[0];
});

// ==========================================
// SEARCH & DIAGNOSTICS LOGIC (Worksheet render)
// ==========================================

function switchTrackingTab(tabId, event = null) {
  document.querySelectorAll('#tracking .tab-link').forEach(tab => {
    tab.classList.remove('active');
  });
  
  if (event) {
    event.currentTarget.classList.add('active');
  } else {
    const btn = Array.from(document.querySelectorAll('#tracking .tab-link')).find(tab => {
      const onclickAttr = tab.getAttribute('onclick');
      return onclickAttr && onclickAttr.includes(tabId);
    });
    if (btn) btn.classList.add('active');
  }

  document.querySelectorAll('#tracking .tab-content').forEach(content => {
    content.style.display = 'none';
  });
  document.getElementById(tabId).style.display = 'block';
}

function calculateCurrentAge(mfgMonth, mfgYear) {
  if (!mfgMonth || !mfgYear) return 0;
  const mMonth = parseInt(mfgMonth, 10);
  const mYear = parseInt(mfgYear, 10);
  const today = new Date();
  const regYear = today.getFullYear();
  const regMonth = today.getMonth() + 1;
  return (regYear - mYear) * 12 + (regMonth - mMonth);
}

window.toggleJobDetails = function(jobId) {
  const safeId = jobId.replace(/[^a-zA-Z0-9]/g, '-');
  const details = document.getElementById(`details-${safeId}`);
  const chevron = document.getElementById(`chevron-${safeId}`);
  if (!details) return;
  
  if (details.style.display === 'none') {
    details.style.display = 'block';
    if (chevron) chevron.style.transform = 'rotate(180deg)';
  } else {
    details.style.display = 'none';
    if (chevron) chevron.style.transform = 'rotate(0deg)';
  }
};

function performUnifiedSearch(inputQuery, containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;
  
  if (containerId === 'ctrb-search-result') {
    container.style.display = 'block';
  }

  const query = (inputQuery || '').trim().toLowerCase().replace(/-/g, '');
  if (!query) {
    container.innerHTML = `<div class="info-box" style="text-align: center; color: var(--text-secondary); margin: 0;">Please enter a CTRB ID or Serial Number to search.</div>`;
    return;
  }

  // Find matches from CTRB Master logs
  const matches = state.ctrbLogs.filter(log => {
    const idNorm = (log.ctrbId || '').toLowerCase().replace(/-/g, '');
    const noNorm = (log.ctrbNo || '').toLowerCase().replace(/-/g, '');
    const serialNorm = (log.serialNo || '').toLowerCase().replace(/-/g, '');
    return idNorm === query || noNorm === query || serialNorm === query || idNorm.includes(query) || noNorm.includes(query);
  });

  if (matches.length === 0) {
    container.innerHTML = `
      <div class="info-box" style="text-align: center; color: var(--text-secondary); border-color: var(--danger); background: rgba(239, 68, 68, 0.05); margin: 0;">
        No CTRB found matching search query: <strong>${inputQuery}</strong>
      </div>
    `;
    return;
  }

  // If multiple masters match (e.g. searching only by serial number, and we have multiple matches)
  if (matches.length > 1) {
    let html = `
      <div class="info-box" style="border-color: var(--accent-color); background: rgba(59, 130, 246, 0.05); margin: 0; padding: 16px;">
        <h4 style="margin: 0 0 10px; font-size: 0.9rem; color: var(--accent-color);">Multiple CTRB Masters match serial number "${inputQuery}":</h4>
        <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 10px;">
    `;
    matches.forEach(m => {
      const statusLabel = m.status === 'permanently_rejected' ? '<span class="badge badge-danger">PERMANENTLY REJECTED</span>' : '<span class="badge badge-success">ACTIVE</span>';
      html += `
        <div style="display: flex; justify-content: space-between; align-items: center; background: rgba(255,255,255,0.02); border: 1px solid var(--border-color); padding: 8px 12px; border-radius: 6px;">
          <div>
            <strong style="color: var(--text-primary);">${m.ctrbId}</strong> 
            <span style="color: var(--text-secondary); margin-left: 8px;">Make: ${m.make} | Mfg: ${String(m.mfgMonth).padStart(2,'0')}/${m.mfgYear} | Class ${m.ctrbClass || 'E'}</span>
          </div>
          <div style="display: flex; gap: 10px; align-items: center;">
            ${statusLabel}
            <button class="btn btn-secondary btn-sm" onclick="selectSearchedMaster('${m.ctrbId}', '${containerId}')" style="padding: 4px 8px; font-size: 0.75rem;">Select</button>
          </div>
        </div>
      `;
    });
    html += `
        </div>
      </div>
    `;
    container.innerHTML = html;
    return;
  }

  // Render the unique matched master
  renderMasterLifecycle(matches[0], containerId);
}

// Global select function for ambiguity lists
window.selectSearchedMaster = function(ctrbId, containerId) {
  const master = state.ctrbLogs.find(m => m.ctrbId === ctrbId);
  if (master) {
    renderMasterLifecycle(master, containerId);
  }
};

function renderMasterLifecycle(master, containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;

  const bakerMeas = state.bakerMeasurements ? state.bakerMeasurements.find(m => m.uniqueNo === master.serialNo) : null;
  let bakerMeasHTML = '';
  if (bakerMeas) {
    bakerMeasHTML = `
      <div class="tracking-card" style="padding:16px; border-radius:8px; border:1px solid var(--border-color); background:rgba(16, 185, 129, 0.03); margin-bottom:12px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; border-bottom:1px solid var(--border-color); padding-bottom:6px;">
          <h4 style="margin:0; font-size:0.85rem; font-weight:600; color:var(--success); display:flex; align-items:center; gap:6px;">
            <i data-lucide="cpu" style="width:16px; height:16px;"></i> Baker Machine Automated Measurements (Imported)
          </h4>
          <span style="font-size:0.7rem; color:var(--text-secondary);">Test Date: <strong>${bakerMeas.date || 'N/A'}</strong></span>
        </div>
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap:10px; font-size:0.75rem;">
          <div>Cup CB-1 / CB-2: <strong>${bakerMeas.cupCb1 || '-'} / ${bakerMeas.cupCb2 || '-'} mm</strong></div>
          <div>Cup OD-1 / OD-2: <strong>${bakerMeas.cupOd1 || '-'} / ${bakerMeas.cupOd2 || '-'} mm</strong></div>
          <div>Cone-1 Bore ID: <strong>${bakerMeas.cone1Bore || '-'} mm</strong></div>
          <div>Cone-2 Bore ID: <strong>${bakerMeas.cone2Bore || '-'} mm</strong></div>
          <div style="grid-column: 1 / -1;">Baker Remarks: <strong>${bakerMeas.remarks || 'None'}</strong></div>
        </div>
      </div>
    `;
  }

  const currentAgeMonths = calculateCurrentAge(master.mfgMonth, master.mfgYear);
  const masterStatusText = master.status === 'permanently_rejected' 
    ? '<span class="badge badge-danger" style="font-size:0.9rem; padding: 6px 12px;">⛔ PERMANENTLY REJECTED / SCRAPPED</span>' 
    : '<span class="badge badge-success" style="font-size:0.9rem; padding: 6px 12px;">ACTIVE</span>';

  // Get all jobs associated with this master CTRB
  const jobs = state.ctrbs.filter(j => 
    (j.ctrbId || '').trim() === master.ctrbId.trim() || 
    (j.ctrbNo || '').trim() === master.ctrbNo
  );
  jobs.sort((a, b) => (a.jobNo || 0) - (b.jobNo || 0));

  let jobsHTML = '';
  if (jobs.length === 0) {
    jobsHTML = `<div class="info-box" style="text-align:center; color:var(--text-secondary);">No overhaul jobs recorded yet for this CTRB.</div>`;
  } else {
    jobs.forEach(job => {
      // 1. Diagnostic Summary
      let diagHTML = '';
      let diagStatus = '';
      if (job.status === 'dismantled') {
        diagStatus = 'Awaiting Component Inspection';
      } else if (job.status === 'visual_passed') {
        diagStatus = 'Awaiting Baker Roundness';
      } else if (job.status === 'baker_passed') {
        diagStatus = 'Awaiting Dimensional Inspection';
      } else if (job.status === 'dimension_passed') {
        diagStatus = 'Awaiting Wheel Mounting';
      } else if (job.status === 'mounted') {
        diagStatus = 'Mounted / Overhaul Completed';
      } else if (job.status === 'visual_rejected') {
        diagStatus = job.sheetDetails ? 'Terminated — Dimensional Inspection Failure' : 'Terminated — Cup Rejected';
      } else if (job.status === 'baker_rejected') {
        diagStatus = 'Terminated — Baker Cup Failure';
      }

      // Check completeness diagnostics
      let warnings = [];
      if (job.status !== 'mounted' && job.status !== 'visual_rejected' && job.status !== 'baker_rejected') {
        if (job.bakerDetails && !job.eodMeasurements) {
          warnings.push('⚠️ Baker machine measurement sync pending');
        }
        if (job.sheetDetails) {
          const sigs = ['assembled', 'cupChecked', 'coneChecked', 'gauging', 'matching', 'greasing', 'sealPress', 'sseJe'];
          const missingSigs = sigs.some(s => !job.signatures || !job.signatures[s] || job.signatures[s] === 'Not Recorded');
          if (missingSigs) {
            warnings.push('⚠️ Module 3 sign-offs incomplete');
          }
        }
        if (job.visualDetails && !job.visualDetails.cone_left_pocket_gap) {
          warnings.push('⚠️ Historical Module 2 gap checks not recorded');
        }
      }

      if (warnings.length > 0) {
        diagHTML = `
          <div style="background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.2); border-radius: 6px; padding: 10px 14px; margin-bottom: 12px; font-size: 0.78rem; color: var(--warning);">
            ${warnings.map(w => `<div style="margin-bottom:3px;">${w}</div>`).join('')}
          </div>
        `;
      }

      // 2. Progress Tracker (Stepper)
      const phases = ['dismantled', 'visual_passed', 'baker_passed', 'dimension_passed', 'mounted'];
      const labels = ['Module 1<br><small>Reception</small>', 'Module 2<br><small>Visual</small>', 'Module 2.5<br><small>Baker</small>', 'Module 3<br><small>Dimensions</small>', 'Module 4<br><small>Mounting</small>'];
      
      let stepStates = []; // 'completed', 'active', 'rejected', 'pending'
      
      // Module 1 is always completed
      stepStates.push({ label: labels[0], state: 'completed', icon: '✓' });

      // Module 2
      if (job.status === 'dismantled') {
        stepStates.push({ label: labels[1], state: 'active', icon: '●' });
        stepStates.push({ label: labels[2], state: 'pending', icon: '—' });
        stepStates.push({ label: labels[3], state: 'pending', icon: '—' });
        stepStates.push({ label: labels[4], state: 'pending', icon: '—' });
      } else if (job.status === 'visual_rejected' && !job.sheetDetails) {
        // Stopped at Module 2
        stepStates.push({ label: labels[1], state: 'rejected', icon: '✕' });
        stepStates.push({ label: labels[2], state: 'pending', icon: '—' });
        stepStates.push({ label: labels[3], state: 'pending', icon: '—' });
        stepStates.push({ label: labels[4], state: 'pending', icon: '—' });
      } else {
        stepStates.push({ label: labels[1], state: 'completed', icon: '✓' });

        // Module 2.5
        if (job.status === 'visual_passed') {
          stepStates.push({ label: labels[2], state: 'active', icon: '●' });
          stepStates.push({ label: labels[3], state: 'pending', icon: '—' });
          stepStates.push({ label: labels[4], state: 'pending', icon: '—' });
        } else if (job.status === 'baker_rejected') {
          stepStates.push({ label: labels[2], state: 'rejected', icon: '✕' });
          stepStates.push({ label: labels[3], state: 'pending', icon: '—' });
          stepStates.push({ label: labels[4], state: 'pending', icon: '—' });
        } else {
          stepStates.push({ label: labels[2], state: 'completed', icon: '✓' });

          // Module 3
          if (job.status === 'baker_passed') {
            stepStates.push({ label: labels[3], state: 'active', icon: '●' });
            stepStates.push({ label: labels[4], state: 'pending', icon: '—' });
          } else if (job.status === 'visual_rejected' && job.sheetDetails) {
            stepStates.push({ label: labels[3], state: 'rejected', icon: '✕' });
            stepStates.push({ label: labels[4], state: 'pending', icon: '—' });
          } else {
            stepStates.push({ label: labels[3], state: 'completed', icon: '✓' });

            // Module 4
            if (job.status === 'dimension_passed') {
              stepStates.push({ label: labels[4], state: 'active', icon: '●' });
            } else if (job.status === 'mounted') {
              stepStates.push({ label: labels[4], state: 'completed', icon: '✓' });
            } else {
              stepStates.push({ label: labels[4], state: 'pending', icon: '—' });
            }
          }
        }
      }

      let timelineHTML = '';
      stepStates.forEach(s => {
        timelineHTML += `
          <div class="timeline-step ${s.state}">
            <div class="timeline-dot">${s.icon}</div>
            <div class="timeline-label" style="text-align:center; font-size:0.7rem;">${s.label}</div>
          </div>
        `;
      });

      // 3. Module Details Sections
      // Module 1 details
      const m1HTML = `
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap:10px; font-size:0.8rem; background:rgba(0,0,0,0.1); padding:10px; border-radius:6px; margin-bottom:10px;">
          <div>Job ID: <strong>${job.jobId}</strong></div>
          <div>Receipt Date: <strong>${job.dismantleDate || job.receiptDate || 'Not Recorded'}</strong></div>
          <div>Purpose: <strong>${job.purpose || 'Overhaul'}</strong></div>
          <div>Reception Operator: <strong>${job.dismantleWorkerId || 'N/A'}</strong></div>
          <div>Age at Receipt: <strong>${formatAge(job.ageMonths)}</strong></div>
          <div>Bearing Class: <strong>Class ${job.ctrbClass || 'E'}</strong></div>
          <div style="grid-column: 1 / -1;">Dismantling Remarks: <strong>${job.dismantleRemarks || 'None'}</strong></div>
        </div>
      `;

      // Module 2 details
      let m2HTML = '<em>Not inspected yet</em>';
      if (job.visualDetails) {
        const vd = job.visualDetails;
        const formatComp = (key) => {
          const val = vd[key];
          if (!val) return `<span class="badge badge-secondary">Not Checked</span>`;
          if (val === 'ok' || val === 'Accept') return `<span class="badge badge-success">Reusable</span>`;
          return `<span class="badge badge-danger">Rejected</span>`;
        };
        m2HTML = `
          <div style="font-size:0.8rem; display:flex; flex-direction:column; gap:10px;">
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; background:rgba(0,0,0,0.1); padding:10px; border-radius:6px;">
              <div><strong>Outer Ring (Cup):</strong> ${formatComp('cup')}</div>
              <div>Reason/Remarks: <strong>${vd.cup_reason || 'None'}${vd.cup_remarks ? ' (' + vd.cup_remarks + ')' : ''}</strong></div>
            </div>
            
            <div style="background:rgba(0,0,0,0.1); padding:10px; border-radius:6px; display:flex; flex-direction:column; gap:6px;">
              <div style="display:flex; justify-content:space-between;">
                <strong>Left Cone Assembly:</strong>
                <span>${formatComp('cone_left')}</span>
              </div>
              <div style="font-size:0.75rem; color:var(--text-secondary); padding-left:12px; border-left:2px solid var(--border-color); display:flex; flex-direction:column; gap:4px;">
                <div>Defective Part / Cause: <strong>${vd.cone_left_part || 'N/A'} / ${vd.cone_left_reason || 'N/A'}</strong></div>
                <div>Remarks: <strong>${vd.cone_left_remarks || 'None'}</strong></div>
                <div style="display:flex; gap:12px; margin-top:4px;">
                  <div>Pocket & Roller Gap: <strong>${vd.cone_left_pocket_gap || 'Not Recorded'}</strong></div>
                  <div>Cone & Cage Flange Gap: <strong>${vd.cone_left_flange_gap || 'Not Recorded'}</strong></div>
                </div>
              </div>
            </div>

            <div style="background:rgba(0,0,0,0.1); padding:10px; border-radius:6px; display:flex; flex-direction:column; gap:6px;">
              <div style="display:flex; justify-content:space-between;">
                <strong>Right Cone Assembly:</strong>
                <span>${formatComp('cone_right')}</span>
              </div>
              <div style="font-size:0.75rem; color:var(--text-secondary); padding-left:12px; border-left:2px solid var(--border-color); display:flex; flex-direction:column; gap:4px;">
                <div>Defective Part / Cause: <strong>${vd.cone_right_part || 'N/A'} / ${vd.cone_right_reason || 'N/A'}</strong></div>
                <div>Remarks: <strong>${vd.cone_right_remarks || 'None'}</strong></div>
                <div style="display:flex; gap:12px; margin-top:4px;">
                  <div>Pocket & Roller Gap: <strong>${vd.cone_right_pocket_gap || 'Not Recorded'}</strong></div>
                  <div>Cone & Cage Flange Gap: <strong>${vd.cone_right_flange_gap || 'Not Recorded'}</strong></div>
                </div>
              </div>
            </div>

            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap:10px; background:rgba(0,0,0,0.1); padding:10px; border-radius:6px;">
              <div><strong>Spacer:</strong> ${formatComp('spacer')} ${vd.spacer_reason ? '<br><small>('+vd.spacer_reason+')</small>' : ''}</div>
              <div><strong>Backing Ring:</strong> ${formatComp('backing_ring')} ${vd.backing_ring_reason ? '<br><small>('+vd.backing_ring_reason+')</small>' : ''}</div>
              <div><strong>End Cap:</strong> ${formatComp('end_cap')} ${vd.end_cap_reason ? '<br><small>('+vd.end_cap_reason+')</small>' : ''}</div>
            </div>

            <div style="background:rgba(0,0,0,0.1); padding:10px; border-radius:6px;">
              <strong style="font-size:0.75rem; color:var(--accent-color); text-transform:uppercase;">Mandatory Overhaul Replacements:</strong>
              <div style="display:flex; justify-content:space-between; margin-top:6px; font-size:0.75rem; color:var(--text-secondary);">
                <div>Seal Wear Ring (Qty: 2): <strong style="color:var(--success);">✓ Replaced</strong></div>
                <div>Cap Screws (Qty: 3): <strong style="color:var(--success);">✓ Replaced</strong></div>
                <div>Locking Plate (Qty: 1): <strong style="color:var(--success);">✓ Replaced</strong></div>
              </div>
            </div>
          </div>
        `;
      }

      // Module 2.5 details
      let m25HTML = '<em>Baker Roundness details not submitted yet</em>';
      if (job.bakerDetails) {
        const bd = job.bakerDetails;
        const cupResult = bd.cup && bd.cup.result === 'passed' ? 'PASS' : (bd.cup && bd.cup.result === 'rejected' ? 'REJECTED' : 'Not Tested');
        const cupBadge = cupResult === 'PASS' ? 'badge-success' : 'badge-danger';
        
        let c1AttemptsHTML = '';
        if (bd.conePosition1 && bd.conePosition1.attempts) {
          bd.conePosition1.attempts.forEach(a => {
            let resText = a.bakerResult ? a.bakerResult.toUpperCase() : 'REJECTED';
            let compatText = a.compatibilityPassed ? 'VALID' : 'INVALID (Date out of bounds)';
            let resClass = resText === 'PASSED' ? 'text-success' : 'text-danger';
            c1AttemptsHTML += `
              <div style="font-size:0.75rem; display:flex; justify-content:space-between; background:rgba(0,0,0,0.15); padding:4px 8px; border-radius:4px; margin-bottom:3px;">
                <span>Attempt #${a.attempt}: Mfg ${String(a.mfgMonth).padStart(2,'0')}/${a.mfgYear} (${compatText})</span>
                <span class="${resClass}" style="font-weight:700;">${resText}</span>
              </div>
            `;
          });
        }
        
        let c2AttemptsHTML = '';
        if (bd.conePosition2 && bd.conePosition2.attempts) {
          bd.conePosition2.attempts.forEach(a => {
            let resText = a.bakerResult ? a.bakerResult.toUpperCase() : 'REJECTED';
            let compatText = a.compatibilityPassed ? 'VALID' : 'INVALID (Date out of bounds)';
            let resClass = resText === 'PASSED' ? 'text-success' : 'text-danger';
            c2AttemptsHTML += `
              <div style="font-size:0.75rem; display:flex; justify-content:space-between; background:rgba(0,0,0,0.15); padding:4px 8px; border-radius:4px; margin-bottom:3px;">
                <span>Attempt #${a.attempt}: Mfg ${String(a.mfgMonth).padStart(2,'0')}/${a.mfgYear} (${compatText})</span>
                <span class="${resClass}" style="font-weight:700;">${resText}</span>
              </div>
            `;
          });
        }

        const c1Pass = bd.conePosition1 && bd.conePosition1.attempts && bd.conePosition1.attempts.find(a => a.bakerResult === 'passed');
        const c2Pass = bd.conePosition2 && bd.conePosition2.attempts && bd.conePosition2.attempts.find(a => a.bakerResult === 'passed');

        m25HTML = `
          <div style="font-size:0.8rem; display:flex; flex-direction:column; gap:10px;">
            <div style="background:rgba(0,0,0,0.1); padding:10px; border-radius:6px; display:flex; justify-content:space-between;">
              <span><strong>Outer Ring (Cup) Roundness:</strong></span>
              <span class="badge ${cupBadge}">${cupResult}</span>
            </div>
            
            <div style="background:rgba(0,0,0,0.1); padding:10px; border-radius:6px;">
              <strong>Cone Position 1 Selection:</strong>
              <div style="margin-top:6px;">
                ${c1AttemptsHTML || '<em>No attempts recorded</em>'}
              </div>
              ${c1Pass ? `<div style="font-size:0.75rem; color:var(--success); margin-top:6px; font-weight:600;">✓ Final Selected Cone 1: Mfg ${String(c1Pass.mfgMonth).padStart(2,'0')}/${c1Pass.mfgYear} (Make: ${c1Pass.make})</div>` : ''}
            </div>

            <div style="background:rgba(0,0,0,0.1); padding:10px; border-radius:6px;">
              <strong>Cone Position 2 Selection:</strong>
              <div style="margin-top:6px;">
                ${c2AttemptsHTML || '<em>No attempts recorded</em>'}
              </div>
              ${c2Pass ? `<div style="font-size:0.75rem; color:var(--success); margin-top:6px; font-weight:600;">✓ Final Selected Cone 2: Mfg ${String(c2Pass.mfgMonth).padStart(2,'0')}/${c2Pass.mfgYear} (Make: ${c2Pass.make})</div>` : ''}
            </div>
          </div>
        `;
      } else if (job.status === 'baker_rejected') {
        m25HTML = `
          <div style="background:rgba(239, 68, 68, 0.05); border:1px solid var(--danger-glow); padding:10px; border-radius:6px; font-size:0.8rem;">
            <span class="badge badge-danger">✗ CUP ROUNDNESS REJECTED</span>
            <p style="margin: 6px 0 0; color:var(--text-secondary);">CTRB was terminated at Baker stage due to Cup roundness verification failure.</p>
          </div>
        `;
      }

      // Module 3 details
      let m3HTML = '<em>Dimension sheet not submitted yet</em>';
      if (job.sheetDetails) {
        const sd = job.sheetDetails;
        const formatStatus = (s) => s === 'Accept' ? `<span class="badge badge-success">Accept</span>` : `<span class="badge badge-danger">Reject</span>`;
        const valOrDash = (v, unit = '') => (v === "" || v === undefined || v === null) ? "-" : `${v}${unit}`;
        
        m3HTML = `
          <div style="font-size:0.8rem; display:flex; flex-direction:column; gap:10px;">
            <table style="width:100%; border-collapse:collapse; font-size:0.78rem; border:1px solid var(--border-color);" class="tally-sheet-table">
              <thead>
                <tr style="background:rgba(255,255,255,0.02);">
                  <th style="padding:6px; border:1px solid var(--border-color); text-align:left;">Parameter</th>
                  <th style="padding:6px; border:1px solid var(--border-color); text-align:center;">Status</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style="padding:4px 8px; border:1px solid var(--border-color);">Cup OD L / R</td>
                  <td style="padding:4px 8px; border:1px solid var(--border-color); text-align:center;">${formatStatus(sd.cupODLStatus)} / ${formatStatus(sd.cupODRStatus)}</td>
                </tr>
                <tr>
                  <td style="padding:4px 8px; border:1px solid var(--border-color);">Cup Counterbore (CB) L / R</td>
                  <td style="padding:4px 8px; border:1px solid var(--border-color); text-align:center;">${formatStatus(sd.cupCBLStatus)} / ${formatStatus(sd.cupCBRStatus)}</td>
                </tr>
                <tr>
                  <td style="padding:4px 8px; border:1px solid var(--border-color);">Cone Pos 1 / Pos 2 Bore ID</td>
                  <td style="padding:4px 8px; border:1px solid var(--border-color); text-align:center;">Pos 1: ${sd.coneBoreLStatus || 'Accept'} / Pos 2: ${sd.coneBoreRStatus || 'Accept'}</td>
                </tr>
                <tr>
                  <td style="padding:4px 8px; border:1px solid var(--border-color);">Seal Wear Ring Lip Contact Path (≤ 0.13mm)</td>
                  <td style="padding:4px 8px; border:1px solid var(--border-color); text-align:center;">${formatStatus(sd.sealRingStatus)}</td>
                </tr>
                <tr>
                  <td style="padding:4px 8px; border:1px solid var(--border-color);">Spacer Parallelity (≤ 0.025mm)</td>
                  <td style="padding:4px 8px; border:1px solid var(--border-color); text-align:center;">${formatStatus(sd.spacerParallelStatus)}</td>
                </tr>
                <tr>
                  <td style="padding:4px 8px; border:1px solid var(--border-color);">Bench Lateral Play (${sd.playDevice || 'hand'})</td>
                  <td style="padding:4px 8px; border:1px solid var(--border-color); text-align:center;">${valOrDash(sd.lateralPlay, ' mm')} | ${formatStatus(sd.playStatus)}</td>
                </tr>
                <tr>
                  <td style="padding:4px 8px; border:1px solid var(--border-color);">Grease Weight (Brand: ${sd.greaseMake || 'N/A'})</td>
                  <td style="padding:4px 8px; border:1px solid var(--border-color); text-align:center;">${valOrDash(sd.greaseWeight, ' g')} | ${formatStatus(sd.greaseStatus)}</td>
                </tr>
              </tbody>
            </table>

            <div style="background:rgba(0,0,0,0.1); padding:10px; border-radius:6px;">
              <strong style="font-size:0.75rem; color:var(--accent-color); text-transform:uppercase;">R/CTRB/OVERHAUL/01 Sign-offs:</strong>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; font-size:0.75rem; margin-top:6px; color:var(--text-secondary);">
                <div>1. Assembled By: <strong style="color:var(--text-primary);">${(job.signatures && job.signatures.assembled) || 'Not Recorded'}</strong></div>
                <div>2. Cup Checked By: <strong style="color:var(--text-primary);">${(job.signatures && job.signatures.cupChecked) || 'Not Recorded'}</strong></div>
                <div>3. Cone Checked By: <strong style="color:var(--text-primary);">${(job.signatures && job.signatures.coneChecked) || 'Not Recorded'}</strong></div>
                <div>4. Air/Elect Gauging: <strong style="color:var(--text-primary);">${(job.signatures && job.signatures.gauging) || 'Not Recorded'}</strong></div>
                <div>5. Matching: <strong style="color:var(--text-primary);">${(job.signatures && job.signatures.matching) || 'Not Recorded'}</strong></div>
                <div>6. Greasing By: <strong style="color:var(--text-primary);">${(job.signatures && job.signatures.greasing) || 'Not Recorded'}</strong></div>
                <div>7. Seal Press In: <strong style="color:var(--text-primary);">${(job.signatures && job.signatures.sealPress) || 'Not Recorded'}</strong></div>
                <div>8. Supervisor SSE/JE: <strong style="color:var(--text-primary);">${(job.signatures && job.signatures.sseJe) || 'Not Recorded'}</strong></div>
              </div>
            </div>
            
            <div>Remarks: <strong>${sd.remark || 'None'}</strong></div>
          </div>
        `;
      }

      // Baker Excel Synced details
      let syncHTML = '';
      if (job.eodMeasurements) {
        const m = job.eodMeasurements;
        syncHTML = `
          <div style="background:rgba(22, 163, 74, 0.05); border:1px solid rgba(22, 163, 74, 0.2); padding:10px; border-radius:6px; margin-top:10px; font-size:0.8rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid rgba(255,255,255,0.05); padding-bottom:4px; margin-bottom:6px;">
              <strong style="color:var(--success); font-size:0.75rem;">BAKER MEASUREMENT DATA: ✓ SYNCED</strong>
              <small style="color:var(--text-secondary);">Row Sr No: ${m.sr || '-'}</small>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; font-size:0.75rem; color:var(--text-secondary);">
              <div>Cup CB-1 / Ova: <strong>${m.cupCB1 || '-'} / ${m.cupCB1Ova || '-'} mm</strong></div>
              <div>Cup OD-1 / Ova: <strong>${m.cupOD1 || '-'} / ${m.cupOD1Ova || '-'} mm</strong></div>
              <div>Cup CB-2 / Ova: <strong>${m.cupCB2 || '-'} / ${m.cupCB2Ova || '-'} mm</strong></div>
              <div>Cup OD-2 / Ova: <strong>${m.cupOD2 || '-'} / ${m.cupOD2Ova || '-'} mm</strong></div>
              <div>Cone 1 Upr/Lwr ID: <strong>${m.cone1UprID || '-'} / ${m.cone1LwrID || '-'} mm</strong></div>
              <div>Cone 2 Upr/Lwr ID: <strong>${m.cone2UprID || '-'} / ${m.cone2LwrID || '-'} mm</strong></div>
            </div>
          </div>
        `;
      } else {
        syncHTML = `
          <div style="background:rgba(255, 255, 255, 0.02); border:1px solid var(--border-color); padding:10px; border-radius:6px; margin-top:10px; font-size:0.8rem;">
            <strong style="color:var(--text-secondary); font-size:0.75rem;">BAKER MEASUREMENT DATA: PENDING SYNC</strong>
            <p style="margin:4px 0 0; font-size:0.72rem; color:var(--text-muted);">Inspection details are awaiting synchronization with the daily Baker roundness machine Excel report.</p>
          </div>
        `;
      }

      // Module 4 details
      let m4HTML = '<em>Not mounted yet</em>';
      if (job.mountingDetails) {
        const md = job.mountingDetails;
        const mt = state.mounts.find(m => m.wheelNo === md.wheelNo);
        const pairedSide = md.side.toLowerCase() === 'left' ? 'right' : 'left';
        let pairedCtrbHTML = '';
        
        if (mt) {
          const pairVal = md.side.toLowerCase() === 'left' ? mt.ctrbRight : mt.ctrbLeft;
          const pairMake = md.side.toLowerCase() === 'left' ? mt.makeR : mt.makeL;
          pairedCtrbHTML = `<br><small style="color:var(--text-secondary);">Paired on ${pairedSide.toUpperCase()} side: <strong>${pairVal}</strong> (Make: ${pairMake})</small>`;
        }

        m4HTML = `
          <div style="font-size:0.8rem; display:grid; grid-template-columns: 1fr 1fr; gap:10px; background:rgba(0,0,0,0.1); padding:10px; border-radius:6px;">
            <div>Mounted on Wheelset: <strong style="color:var(--accent-color);">${md.wheelNo}</strong> (Side: ${md.side.toUpperCase()})${pairedCtrbHTML}</div>
            <div>Axle Number: <strong>${md.axleNo}</strong></div>
            <div>Mounting Date: <strong>${md.date}</strong></div>
            <div>Press-fit Tonnage: <strong>${md.tonnage || (mt && (md.side.toLowerCase() === 'left' ? mt.pressL : mt.pressR)) || 'N/A'} tons</strong></div>
            <div>Final Lateral Play: <strong>${md.play || (mt && (md.side.toLowerCase() === 'left' ? mt.playL : mt.playR)) || 'N/A'} mm</strong></div>
            <div>Operator ID: <strong>${job.mountingWorkerId || 'N/A'}</strong></div>
          </div>
        `;
      }

      // Rejections list for this job
      const jobRejections = state.rejections.filter(r => 
        (r.jobId && r.jobId === job.jobId) || 
        (!r.jobId && r.ctrbNo === master.ctrbNo)
      );

      let rejectionsHTML = '';
      if (jobRejections.length > 0) {
        rejectionsHTML = `
          <div style="margin-top:10px; border-top:1px solid rgba(255,255,255,0.05); padding-top:10px;">
            <strong style="font-size:0.75rem; color:var(--danger); text-transform:uppercase;">Defect & Rejections Log:</strong>
            <div style="display:flex; flex-direction:column; gap:6px; margin-top:6px;">
              ${jobRejections.map(rj => {
                const label = rj.jobId ? '' : ' <span style="color:var(--text-muted); font-size:0.65rem;">(Legacy match)</span>';
                return `
                  <div style="background:rgba(239, 68, 68, 0.05); border:1px solid rgba(239, 68, 68, 0.15); padding:8px; border-radius:6px; font-size:0.75rem; display:grid; grid-template-columns: 1fr 1fr; gap:4px;">
                    <div>Date: <strong>${rj.date}</strong>${label}</div>
                    <div>Phase/Stage: <strong>${rj.phase || 'N/A'}</strong></div>
                    <div>Component: <strong style="color:var(--danger);">${rj.component}</strong> (Qty: ${rj.quantity || 1})</div>
                    <div>Defective Part/Cause: <strong>${rj.defectivePart || 'N/A'} / ${rj.defectReason || rj.defect || 'N/A'}</strong></div>
                    <div style="grid-column:1/-1;">Remarks/Remarks: <strong>${rj.remarks || 'None'}</strong></div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }

      jobsHTML += `
        <div class="panel-card" style="margin-bottom: 12px; border: 1px solid var(--border-color); border-radius:8px; overflow:hidden; background:var(--bg-secondary);">
          <div class="panel-header" onclick="toggleJobDetails('${job.jobId}')" style="cursor: pointer; display: flex; justify-content: space-between; align-items: center; padding: 12px 16px; background:rgba(255,255,255,0.01);">
            <div>
              <h3 class="panel-title" style="margin: 0; font-size: 0.92rem; font-weight:600; display:flex; align-items:center; gap:8px;">
                JOB ${job.jobNo} 
                <span class="badge ${job.status === 'mounted' ? 'badge-success' : (job.status.includes('rejected') ? 'badge-danger' : 'badge-info')}" style="font-size:0.7rem;">
                  ${job.status.toUpperCase().replace('_', ' ')}
                </span>
              </h3>
              <p style="margin: 3px 0 0; font-size: 0.72rem; color: var(--text-secondary);">
                ID: ${job.jobId} • Received: ${job.dismantleDate || job.receiptDate} • Purpose: ${job.purpose || 'Overhaul'}
              </p>
            </div>
            <div style="display:flex; align-items:center; gap:10px;">
              <span style="font-size:0.75rem; color:var(--accent-color); font-weight:600;">${diagStatus}</span>
              <i data-lucide="chevron-down" id="chevron-${job.jobId.replace(/[^a-zA-Z0-9]/g, '-')}" style="width: 18px; height: 18px; transition: transform 0.2s;"></i>
            </div>
          </div>
          
          <div id="details-${job.jobId.replace(/[^a-zA-Z0-9]/g, '-')}" style="display: none; padding: 16px; border-top: 1px solid var(--border-color); background: rgba(0,0,0,0.03);">
            ${diagHTML}
            
            <h4 style="margin: 0 0 10px; font-size:0.8rem; color:var(--text-secondary); text-transform:uppercase; font-weight:600;">Job Overhaul Chronology</h4>
            <div class="timeline-tracker" style="margin-bottom:20px; display:flex; gap:6px;">
              ${timelineHTML}
            </div>

            <div style="display:flex; flex-direction:column; gap:16px; border-top:1px dashed var(--border-color); padding-top:16px;">
              <div>
                <h4 style="margin-bottom: 6px; font-size: 0.8rem; color: var(--accent-color); font-weight:600;">Module 1: Reception / CTRB Job Creation</h4>
                ${m1HTML}
              </div>
              
              <div>
                <h4 style="margin-bottom: 6px; font-size: 0.8rem; color: var(--accent-color); font-weight:600;">Module 2: Visual & Component Inspection</h4>
                ${m2HTML}
              </div>

              <div>
                <h4 style="margin-bottom: 6px; font-size: 0.8rem; color: var(--accent-color); font-weight:600;">Module 2.5: Baker Roundness & Cone Selection</h4>
                ${m25HTML}
              </div>

              <div>
                <h4 style="margin-bottom: 6px; font-size: 0.8rem; color: var(--accent-color); font-weight:600;">Module 3: Dimensional Inspection & Assembly</h4>
                ${m3HTML}
                ${syncHTML}
              </div>

              <div>
                <h4 style="margin-bottom: 6px; font-size: 0.8rem; color: var(--accent-color); font-weight:600;">Module 4: Wheel Mounting</h4>
                ${m4HTML}
              </div>
            </div>

            ${rejectionsHTML}
          </div>
        </div>
      `;
    });
  }

  // Determine Master permanent scrap reason if applicable
  let masterScrapHTML = '';
  if (master.status === 'permanently_rejected') {
    // Attempt to find why it was scrapped
    const scrapRej = state.rejections.find(r => r.ctrbNo === master.ctrbNo && r.phase === 'Visual' && r.component === 'Outer Ring (Cup)');
    const scrapReasonStr = scrapRej 
      ? `Reason: Cup rejected during Visual Check (${scrapRej.defectReason || scrapRej.defect || 'N/A'})` 
      : 'Reason: Cup failed visual check or Baker roundness verification';
    masterScrapHTML = `
      <div style="background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 8px; padding: 12px 16px; margin-bottom: 16px; color: #f87171; font-weight:600; display:flex; align-items:center; gap:10px;">
        <i data-lucide="shield-alert" style="width:24px; height:24px; flex-shrink:0;"></i>
        <div>
          <div style="font-size:0.9rem;">⛔ CTRB PERMANENTLY REJECTED / SCRAPPED</div>
          <div style="font-size:0.75rem; font-weight:400; color:var(--text-secondary); margin-top:2px;">${scrapReasonStr}</div>
        </div>
      </div>
    `;
  }

  container.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:16px; margin-top:12px;">
      ${masterScrapHTML}
      
      <div class="tracking-card" style="padding:20px; border-radius:8px; border:1px solid var(--border-color); background:var(--bg-secondary);">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px; border-bottom:1px solid var(--border-color); padding-bottom:10px;">
          <h3 style="margin:0; font-size:1.05rem; font-weight:600; color:var(--accent-color);">CTRB Master Information</h3>
          <div style="display:flex; align-items:center; gap:10px;">
            ${masterStatusText}
            <button class="btn btn-danger btn-sm" style="height:28px; font-size:0.75rem; padding:0 10px; display:flex; align-items:center; gap:4px;" onclick="handleDeleteCtrbClick('${master.ctrbId}')">
              <i data-lucide="trash-2" style="width:12px; height:12px;"></i> Delete
            </button>
          </div>
        </div>
        <div class="tracking-header-info" style="display:grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap:12px;">
          <div class="tracking-header-item">
            <h4>CTRB ID</h4>
            <p style="font-weight:700;">${master.ctrbId}</p>
          </div>
          <div class="tracking-header-item">
            <h4>Make</h4>
            <p>${master.make}</p>
          </div>
          <div class="tracking-header-item">
            <h4>Mfg Date</h4>
            <p>${String(master.mfgMonth).padStart(2,'0')}/${master.mfgYear}</p>
          </div>
          <div class="tracking-header-item">
            <h4>Serial Number</h4>
            <p>${master.serialNo || '-'}</p>
          </div>
          <div class="tracking-header-item">
            <h4>Bearing Class</h4>
            <p>Class ${master.ctrbClass || 'E'}</p>
          </div>
          <div class="tracking-header-item">
            <h4>First Registered</h4>
            <p>${master.regDate || '-'}</p>
          </div>
          <div class="tracking-header-item">
            <h4>Bearing Age</h4>
            <p>${currentAgeMonths !== null ? formatAge(currentAgeMonths) : 'N/A'}</p>
          </div>
        </div>
      </div>

      ${bakerMeasHTML}

      <div style="margin-top:4px;">
        <h3 style="font-size:0.95rem; font-weight:600; color:var(--text-primary); margin-bottom:10px; display:flex; align-items:center; gap:8px;">
          <i data-lucide="history" style="width:18px; height:18px; color:var(--accent-color);"></i> Overhaul History Log
        </h3>
        <div style="display: flex; flex-direction: column; gap: 4px;">
          ${jobsHTML}
        </div>
      </div>
    </div>
  `;
  
  safeCreateIcons();
}

function searchCTRB() {
  const query = document.getElementById('search-ctrb-input').value;
  performUnifiedSearch(query, 'ctrb-search-result');
}

async function searchWheel() {
  const inputEl = document.getElementById('search-wheel-input');
  const query = inputEl ? inputEl.value.trim() : '';
  const container = document.getElementById('wheel-search-result');
  container.style.display = 'block';

  if (!query) {
    container.innerHTML = `<p style="color: var(--text-muted);">Please enter a Wheel or Axle number.</p>`;
    return;
  }

  let mount = state.mounts.find(m => m.wheelNo.toLowerCase() === query.toLowerCase() || m.axleNo.toLowerCase() === query.toLowerCase());
  let dossier = null;

  try {
    const res = await fetch(`/api/super-admin/axle-dossier/${encodeURIComponent(query)}`);
    if (res.ok) {
      dossier = await res.json();
      if (dossier && dossier.wheelset) {
        const w = dossier.wheelset;
        const lDim = (dossier.leftCtrb && dossier.leftCtrb.dimensions) || {};
        const rDim = (dossier.rightCtrb && dossier.rightCtrb.dimensions) || {};
        mount = {
          wheelNo: w.wheelNo,
          axleNo: w.axleNo,
          mountDate: w.mountDate,
          mountingWorkerId: w.mountingWorkerId,
          status: w.status,
          isHotAxle: w.isHotAxle,
          hotAxleReportedDate: w.hotAxleReportedDate,
          hotAxleReportedBy: w.hotAxleReportedBy,
          hotAxleReportedRole: w.hotAxleReportedRole,
          hotAxleReportedAt: w.hotAxleReportedAt,
          failureCause: w.failureCause,
          depot: w.depot,
          ctrbLeft: dossier.leftCtrb ? dossier.leftCtrb.ctrbId : 'N/A',
          ctrbRight: dossier.rightCtrb ? dossier.rightCtrb.ctrbId : 'N/A',
          sdL: lDim.shoulderDiaMm ?? 'N/A',
          jd1L: (lDim.journalDiaMm && lDim.journalDiaMm[0]) ?? 'N/A',
          jd2L: (lDim.journalDiaMm && lDim.journalDiaMm[1]) ?? 'N/A',
          jd3L: (lDim.journalDiaMm && lDim.journalDiaMm[2]) ?? 'N/A',
          pressL: lDim.mountingPressTon ?? 'N/A',
          playL: lDim.lateralPlayMm ?? 'N/A',
          sdR: rDim.shoulderDiaMm ?? 'N/A',
          jd1R: (rDim.journalDiaMm && rDim.journalDiaMm[0]) ?? 'N/A',
          jd2R: (rDim.journalDiaMm && rDim.journalDiaMm[1]) ?? 'N/A',
          jd3R: (rDim.journalDiaMm && rDim.journalDiaMm[2]) ?? 'N/A',
          pressR: rDim.mountingPressTon ?? 'N/A',
          playR: rDim.lateralPlayMm ?? 'N/A'
        };
      }
    }
  } catch (err) {
    console.warn('Axle dossier lookup fallback to local mounts:', err);
  }
  
  if (!mount) {
    container.innerHTML = `
      <div class="info-box" style="border-color: var(--danger); background: #fef2f2; color: #991b1b;">
        No mounted Wheel/Axle assembly found matching identifier "${query}".
      </div>
    `;
    return;
  }

  const leftCtrb = state.ctrbs.find(c => (c.jobId === mount.ctrbLeft || c.ctrbNo === mount.ctrbLeft || c.ctrbId === mount.ctrbLeft) && c.status === 'mounted');
  const rightCtrb = state.ctrbs.find(c => (c.jobId === mount.ctrbRight || c.ctrbNo === mount.ctrbRight || c.ctrbId === mount.ctrbRight) && c.status === 'mounted');

  let hotAxleBannerHTML = '';
  if (mount.status === 'hot_axle') {
    hotAxleBannerHTML = `
      <div class="hot-axle-banner">
        <h3><i data-lucide="alert-triangle"></i> HOT AXLE REPORTED</h3>
        <p>Reported on <strong>${mount.hotAxleReportedAt || mount.hotAxleReportedDate || 'N/A'}</strong> by <strong>${mount.hotAxleReportedBy || 'Historical Workshop Log'}</strong>${mount.failureCause ? ` · Cause: <strong>${mount.failureCause}</strong>` : ''}${mount.depot ? ` (${mount.depot})` : ''}.</p>
      </div>
    `;
  }

  const canReport = Boolean(window.HotAxleReporter && window.HotAxleReporter.canReport());
  const actionToolbarHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:14px;">
      <button type="button" class="btn btn-secondary btn-sm" id="btn-tracking-back-search" style="font-weight:600;">
        ← Back / Clear Search
      </button>
      ${canReport ? `
        <button type="button" class="btn btn-sm" id="btn-tracking-report-hot-axle" style="background:${mount.status === 'hot_axle' ? '#fee2e2' : '#dc2626'}; color:${mount.status === 'hot_axle' ? '#991b1b' : '#ffffff'}; border:1px solid #dc2626; font-weight:600;">
          <i data-lucide="alert-triangle" style="width:14px; height:14px;"></i> ${mount.status === 'hot_axle' ? 'Reported as Hot Axle' : 'Report to Hot Axle'}
        </button>
      ` : ''}
    </div>
  `;

  container.innerHTML = `
    <div class="tracking-card">
      ${actionToolbarHTML}
      ${hotAxleBannerHTML}
      <div class="tracking-header-info" style="border-color: ${mount.status === 'hot_axle' ? 'var(--danger)' : 'var(--border-color)'}">
        <div class="tracking-header-item">
          <h4>Wheel Set Number</h4>
          <p>${mount.wheelNo}</p>
        </div>
        <div class="tracking-header-item">
          <h4>Axle Number</h4>
          <p>${mount.axleNo}</p>
        </div>
        <div class="tracking-header-item">
          <h4>Mounting Date</h4>
          <p>${mount.mountDate}</p>
        </div>
        <div class="tracking-header-item">
          <h4>Assembly Mount Workman</h4>
          <p>${mount.mountingWorkerId || 'N/A'}</p>
        </div>
      </div>

      <div style="background-color: var(--bg-secondary); border: 2px solid var(--border-color); padding: 20px; border-radius: 8px; margin-bottom: 24px;">
        <h4 style="color:var(--accent-color); text-transform:uppercase; margin-bottom:12px; font-size:0.85rem; font-weight:600; border-bottom:1px solid var(--border-color); padding-bottom:6px;">
          FORM R/WS/BN-MNTG: CTRB E-CLASS Axle Mounting Parameters
        </h4>
        <div class="mounting-comparison-grid">
          <div style="background-color:rgba(0,0,0,0.15); padding:12px; border-radius:6px; border:1px dashed var(--border-color);">
            <h5 style="color:var(--info); font-weight:600; margin-bottom:8px; font-size:0.8rem; text-transform:uppercase;">Left Hand Side CTRB</h5>
            <p style="margin-bottom:4px;">CTRB Serial No: <strong>${mount.ctrbLeft}</strong></p>
            <p style="margin-bottom:4px;">Shoulder Diameter (S.D.): <strong>${mount.sdL} mm</strong></p>
            <p style="margin-bottom:4px;">Journal Point 1: <strong>${mount.jd1L} mm</strong></p>
            <p style="margin-bottom:4px;">Journal Point 2: <strong>${mount.jd2L} mm</strong></p>
            <p style="margin-bottom:4px;">Journal Point 3: <strong>${mount.jd3L} mm</strong></p>
            <p style="margin-bottom:4px;">Mounting Pressure: <strong>${mount.pressL} Tons</strong></p>
            <p>Mounted Lateral Play: <strong>${mount.playL} mm</strong></p>
          </div>
          <div style="background-color:rgba(0,0,0,0.15); padding:12px; border-radius:6px; border:1px dashed var(--border-color);">
            <h5 style="color:var(--info); font-weight:600; margin-bottom:8px; font-size:0.8rem; text-transform:uppercase;">Right Hand Side CTRB</h5>
            <p style="margin-bottom:4px;">CTRB Serial No: <strong>${mount.ctrbRight}</strong></p>
            <p style="margin-bottom:4px;">Shoulder Diameter (S.D.): <strong>${mount.sdR} mm</strong></p>
            <p style="margin-bottom:4px;">Journal Point 1: <strong>${mount.jd1R} mm</strong></p>
            <p style="margin-bottom:4px;">Journal Point 2: <strong>${mount.jd2R} mm</strong></p>
            <p style="margin-bottom:4px;">Journal Point 3: <strong>${mount.jd3R} mm</strong></p>
            <p style="margin-bottom:4px;">Mounting Pressure: <strong>${mount.pressR} Tons</strong></p>
            <p>Mounted Lateral Play: <strong>${mount.playR} mm</strong></p>
          </div>
        </div>
      </div>

      <h3 style="margin: 24px 0 16px; font-size: 1rem; border-bottom: 1px solid var(--border-color); padding-bottom: 8px;">Side-by-Side CTRB Assembly Comparison</h3>
      <div class="mounting-setup">
        <div class="ctrb-mount-card" style="background-color: var(--bg-primary); border-color: ${mount.status === 'hot_axle' ? 'rgba(239, 68, 68, 0.2)' : 'var(--border-color)'}">
          <h3>Left Side Bearing Details</h3>
          ${renderSearchCtrbSubcard(leftCtrb)}
        </div>

        <div class="ctrb-mount-card" style="background-color: var(--bg-primary); border-color: ${mount.status === 'hot_axle' ? 'rgba(239, 68, 68, 0.2)' : 'var(--border-color)'}">
          <h3>Right Side Bearing Details</h3>
          ${renderSearchCtrbSubcard(rightCtrb)}
        </div>
      </div>
    </div>
  `;
  safeCreateIcons();

  // Bind Back/Clear and Report to Hot Axle buttons in Admin Search & Diagnostics
  const backBtn = document.getElementById('btn-tracking-back-search');
  if (backBtn) {
    backBtn.onclick = () => {
      if (inputEl) {
        inputEl.value = '';
        inputEl.focus();
      }
      container.innerHTML = '';
      container.style.display = 'none';
    };
  }
  const repBtn = document.getElementById('btn-tracking-report-hot-axle');
  if (repBtn && window.HotAxleReporter) {
    repBtn.onclick = () => {
      window.HotAxleReporter.openReportFlow({
        axleNo: mount.axleNo,
        wheelNo: mount.wheelNo,
        isHotAxle: mount.status === 'hot_axle',
        hotAxleReportedBy: mount.hotAxleReportedBy,
        hotAxleReportedRole: mount.hotAxleReportedRole,
        hotAxleReportedAt: mount.hotAxleReportedAt || mount.hotAxleReportedDate,
        failureCause: mount.failureCause,
        depot: mount.depot
      }, () => {
        if (typeof syncStateFromServer === 'function') syncStateFromServer({ silent: true });
        searchWheel();
      });
    };
  }
}

function renderSearchCtrbSubcard(ctrb) {
  if (!ctrb) return `<p style="color: var(--text-muted);">No CTRB mounted on this side.</p>`;
  const valOrDash = (v, unit = '') => (v === "" || v === undefined || v === null) ? "-" : `${v}${unit}`;
  
  return `
    <div style="font-size: 0.85rem; display: flex; flex-direction: column; gap: 8px;">
      <p style="display:flex; justify-content:space-between;">Serial Number: <strong style="color:var(--accent-color);">${ctrb.ctrbNo}</strong></p>
      <p style="display:flex; justify-content:space-between;">Class: <span>Class ${ctrb.ctrbClass}</span></p>
      <p style="display:flex; justify-content:space-between;">Make: <span>${ctrb.make}</span></p>
      <p style="display:flex; justify-content:space-between;">Age at Overhaul: <span>${formatAge(ctrb.ageMonths)}</span></p>
      
      <p style="display:flex; justify-content:space-between; border-top:1px dashed var(--border-color); padding-top:4px;">Cone Bore ID: <span>${ctrb.sheetDetails ? valOrDash(ctrb.sheetDetails.coneBore, ' mm') : '-'}</span></p>
      <p style="display:flex; justify-content:space-between;">Cup OD Left/Right: <span>${ctrb.sheetDetails ? valOrDash(ctrb.sheetDetails.cupODL, ' mm') + '/' + valOrDash(ctrb.sheetDetails.cupODR, ' mm') : '-'}</span></p>
      <p style="display:flex; justify-content:space-between;">Cup CB Left/Right: <span>${ctrb.sheetDetails ? valOrDash(ctrb.sheetDetails.cupCBL, ' mm') + '/' + valOrDash(ctrb.sheetDetails.cupCBR, ' mm') : '-'}</span></p>
      <p style="display:flex; justify-content:space-between;">Spacer Parallelity: <span>${ctrb.sheetDetails ? valOrDash(ctrb.sheetDetails.spacerParallel, ' mm') : '-'}</span></p>
      
      <p style="display:flex; justify-content:space-between; border-top: 1px solid var(--border-color); padding-top: 8px;">Bench Lateral Play: <span style="font-weight:600; color:var(--info);">${ctrb.sheetDetails ? valOrDash(ctrb.sheetDetails.lateralPlay, ' mm') : '-'}</span></p>
      <p style="display:flex; justify-content:space-between;">Grease Weight Filled: <span style="font-weight:600; color:var(--success);">${ctrb.sheetDetails ? valOrDash(ctrb.sheetDetails.greaseWeight, ' g') : '-'}</span></p>
      <p style="display:flex; justify-content:space-between;">Grease Brand/Batch: <span>${ctrb.sheetDetails ? ctrb.sheetDetails.greaseMake : '-'}</span></p>
      
      <div style="background-color: var(--bg-card); padding:8px; border-radius:4px; border:1px solid var(--border-color); margin-top:8px;">
        <p style="font-size:0.75rem; color:var(--text-secondary); text-transform:uppercase; margin-bottom:4px; font-weight:600;">Workman Sign-Offs (R-01)</p>
        <p style="display:flex; justify-content:space-between; font-size:0.75rem;">Assembled By: <strong>${ctrb.signatures ? ctrb.signatures.assembled : 'N/A'}</strong></p>
        <p style="display:flex; justify-content:space-between; font-size:0.75rem;">Greasing By: <strong>${ctrb.signatures ? ctrb.signatures.greasing : 'N/A'}</strong></p>
        <p style="display:flex; justify-content:space-between; font-size:0.75rem;">Supervisor JE/SSE: <strong>${ctrb.signatures ? ctrb.signatures.sseJe : 'N/A'}</strong></p>
      </div>
    </div>
  `;
}

async function triggerHotAxleTrace() {
  const wheelNo = document.getElementById('diagnose-wheel-no').value.trim();
  if (!wheelNo) {
    showToast('Please enter a Wheel or Axle number to diagnose.', 'warning');
    return;
  }

  document.getElementById('search-wheel-input').value = wheelNo;
  switchTrackingTab('wheel-tab');
  await searchWheel();
}


// ==========================================
// REJECTION LOGS DATABASE VIEW
// ==========================================

function fetchLogSummaries() {
  // 1. Fetch Rejections Summary count
  fetch('/api/logs/rejections/summary')
    .then(res => res.json())
    .then(data => {
      document.getElementById('count-rej-cup').innerText = data.Cup || 0;
      document.getElementById('count-rej-cone').innerText = data.Cone || 0;
      document.getElementById('count-rej-spacer').innerText = data.Spacer || 0;
      document.getElementById('count-rej-br').innerText = data['Backing Ring'] || 0;
      document.getElementById('count-rej-endcap').innerText = data['End Cap'] || 0;
    })
    .catch(err => {
      // Offline fallback: aggregate from local state
      const summary = { Cup: 0, Cone: 0, Spacer: 0, BR: 0, EndCap: 0 };
      state.rejections.forEach(r => {
        const comp = r.component || '';
        if (comp.includes('Cup') || comp.includes('Outer Ring')) summary.Cup++;
        else if (comp.includes('Cone') || comp.includes('Inner Ring')) summary.Cone++;
        else if (comp.includes('Spacer')) summary.Spacer++;
        else if (comp.includes('Backing') || comp.includes('Ring')) summary.BR++;
        else if (comp.includes('End') || comp.includes('Cap')) summary.EndCap++;
      });
      document.getElementById('count-rej-cup').innerText = summary.Cup;
      document.getElementById('count-rej-cone').innerText = summary.Cone;
      document.getElementById('count-rej-spacer').innerText = summary.Spacer;
      document.getElementById('count-rej-br').innerText = summary.BR;
      document.getElementById('count-rej-endcap').innerText = summary.EndCap;
    });

  // 2. Fetch Consumables & Grease Logs
  fetch('/api/logs/consumables')
    .then(res => res.json())
    .then(data => {
      const c = data.consumables || { seals: 0, capScrews: 0, lockingPlates: 0, total: 0 };
      document.getElementById('stats-must-change-total').innerText = c.total;
      document.getElementById('stats-must-change-breakdown').innerText = 
        `Seals: ${c.seals} | Cap Screws: ${c.capScrews} | Locking Plates: ${c.lockingPlates}`;
      
      // Calculate total grease weight in kg/g (use SQL-summed totalGreaseGrams when provided)
      let totalGrams = typeof data.totalGreaseGrams === 'number' ? data.totalGreaseGrams : 0;
      if (typeof data.totalGreaseGrams !== 'number') {
        const logs = data.greaseLogs || [];
        logs.forEach(g => {
          totalGrams += g.greaseWeight || 0;
        });
      }
      const totalKg = (totalGrams / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 });
      document.getElementById('stats-grease-total').innerText = `${totalKg} kg`;
    })
    .catch(err => {
      // Offline fallback: aggregate from local state (all 3 must-change parts per registered CTRB)
      const totalJobs = state.ctrbs.length;
      const seals = totalJobs * 2;
      const capScrews = totalJobs * 3;
      const lockingPlates = totalJobs * 1;
      document.getElementById('stats-must-change-total').innerText = totalJobs * 6;
      document.getElementById('stats-must-change-breakdown').innerText = 
        `Seals: ${seals} | Cap Screws: ${capScrews} | Locking Plates: ${lockingPlates}`;

      let totalGrams = 0;
      mountedCtrbs.forEach(c => {
        if (c.sheetDetails) {
          totalGrams += c.sheetDetails.greaseWeight || 0;
        }
      });
      const totalKg = (totalGrams / 1000).toFixed(2);
      document.getElementById('stats-grease-total').innerText = `${totalGrams} g (${totalKg} kg)`;
    });

  // 3. Calculate Cone usage statistics (use SQL 5-year summaryStats when available)
  let newConesCount = 0;
  let refurbConesCount = 0;

  if (state && state.summaryStats && state.summaryStats.conesAssembled) {
    newConesCount = state.summaryStats.conesAssembled.newCount || 0;
    refurbConesCount = state.summaryStats.conesAssembled.refCount || 0;
  } else if (state && Array.isArray(state.ctrbs)) {
    state.ctrbs.forEach(c => {
      if (c.bakerDetails) {
        if (c.bakerDetails.conePosition1 && Array.isArray(c.bakerDetails.conePosition1.attempts)) {
          const passedAttempt = c.bakerDetails.conePosition1.attempts.find(a => a.bakerResult === 'passed');
          if (passedAttempt) {
            if (passedAttempt.source === 'New') {
              newConesCount++;
            } else if (passedAttempt.source === 'Refurbished') {
              refurbConesCount++;
            }
          }
        }
        if (c.bakerDetails.conePosition2 && Array.isArray(c.bakerDetails.conePosition2.attempts)) {
          const passedAttempt = c.bakerDetails.conePosition2.attempts.find(a => a.bakerResult === 'passed');
          if (passedAttempt) {
            if (passedAttempt.source === 'New') {
              newConesCount++;
            } else if (passedAttempt.source === 'Refurbished') {
              refurbConesCount++;
            }
          }
        }
      }
    });
  }

  const totalCones = newConesCount + refurbConesCount;
  const conesTotalEl = document.getElementById('stats-cones-total');
  const conesBreakdownEl = document.getElementById('stats-cones-breakdown');
  if (conesTotalEl) conesTotalEl.innerText = totalCones.toLocaleString();
  if (conesBreakdownEl) conesBreakdownEl.innerText = `New: ${newConesCount.toLocaleString()} | Refurbished: ${refurbConesCount.toLocaleString()}`;
}
window.fetchLogSummaries = fetchLogSummaries;

function openComponentDetailModal(compName) {
  const modal = document.getElementById('component-rejections-modal');
  const title = document.getElementById('comp-modal-title');
  const tbody = document.getElementById('comp-rejections-table-body');
  if (!modal || !title || !tbody) return;

  title.innerText = `${compName} Rejection Logs`;
  tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted);">Loading logs...</td></tr>`;
  modal.style.display = 'flex';

  apiJson(`/api/logs/rejections/details/${encodeURIComponent(compName)}`)
    .then(rows => {
      if (rows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted);">No logs registered for this component.</td></tr>`;
        return;
      }
      tbody.innerHTML = rows.map(r => `
        <tr>
          <td>${r.date || 'N/A'}</td>
          <td><strong>${r.ctrb_no || r.ctrb_id || 'N/A'}</strong></td>
          <td>${r.make || 'N/A'}</td>
          <td><span class="badge ${r.phase === 'Dismantling' ? 'badge-muted' : r.phase === 'Visual' ? 'badge-warning' : 'badge-danger'}">${r.phase || 'N/A'}</span></td>
          <td>${r.defect || 'N/A'}</td>
          <td>${r.operator_id || 'N/A'}</td>
        </tr>
      `).join('');
      safeCreateIcons();
    })
    .catch(err => {
      // Offline fallback: filter from local state
      let filter = compName.toLowerCase();
      const rows = state.rejections.filter(r => {
        const c = (r.component || '').toLowerCase();
        if (filter === 'cup') return c.includes('cup') || c.includes('outer ring');
        if (filter === 'cone') return c.includes('cone') || c.includes('inner ring');
        if (filter === 'backing ring') return c.includes('backing') || c.includes('ring');
        if (filter === 'end cap') return c.includes('end') || c.includes('cap');
        return c.includes(filter);
      });

      if (rows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted);">No logs registered for this component.</td></tr>`;
        return;
      }
      tbody.innerHTML = rows.map(r => `
        <tr>
          <td>${r.date || 'N/A'}</td>
          <td><strong>${r.ctrbNo || r.ctrbId || 'N/A'}</strong></td>
          <td>${r.make || 'N/A'}</td>
          <td><span class="badge ${r.phase === 'Dismantling' ? 'badge-muted' : r.phase === 'Visual' ? 'badge-warning' : 'badge-danger'}">${r.phase || 'N/A'}</span></td>
          <td>${r.defect || 'N/A'}</td>
          <td>${r.operatorId || 'N/A'}</td>
        </tr>
      `).join('');
      safeCreateIcons();
    });
}
window.openComponentDetailModal = openComponentDetailModal;

function closeComponentRejectionsModal() {
  const modal = document.getElementById('component-rejections-modal');
  if (modal) modal.style.display = 'none';
}
window.closeComponentRejectionsModal = closeComponentRejectionsModal;

function openGreaseLogModal() {
  const modal = document.getElementById('grease-log-modal');
  const tbody = document.getElementById('grease-log-table-body');
  if (!modal || !tbody) return;

  tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">Loading logs...</td></tr>`;
  modal.style.display = 'flex';

  fetch('/api/logs/consumables')
    .then(res => res.json())
    .then(data => {
      const logs = data.greaseLogs || [];
      if (logs.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">No grease consumption logs logged yet.</td></tr>`;
        return;
      }
      tbody.innerHTML = logs.map(g => `
        <tr>
          <td>${g.date}</td>
          <td><strong>${g.ctrbNo}</strong></td>
          <td>${g.greaseMake}</td>
          <td style="font-weight: 600; color: var(--accent-color);">${g.greaseWeight} g</td>
        </tr>
      `).join('');
      safeCreateIcons();
    })
    .catch(err => {
      // Offline fallback: filter from local state
      const mountedCtrbs = state.ctrbs.filter(c => c.status === 'mounted');
      if (mountedCtrbs.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">No grease consumption logs logged yet.</td></tr>`;
        return;
      }
      tbody.innerHTML = mountedCtrbs.map(c => `
        <tr>
          <td>${c.dismantleDate || 'N/A'}</td>
          <td><strong>${c.ctrbNo}</strong></td>
          <td>${c.sheetDetails ? c.sheetDetails.greaseMake : 'N/A'}</td>
          <td style="font-weight: 600; color: var(--accent-color);">${c.sheetDetails ? c.sheetDetails.greaseWeight : 0} g</td>
        </tr>
      `).join('');
      safeCreateIcons();
    });
}
window.openGreaseLogModal = openGreaseLogModal;

function closeGreaseLogModal() {
  const modal = document.getElementById('grease-log-modal');
  if (modal) modal.style.display = 'none';
}
window.closeGreaseLogModal = closeGreaseLogModal;

function clearRejectionLogs() {
  const confirmClear = confirm("Are you sure you want to clear all archived rejection logs? This action is irreversible.");
  if (confirmClear) {
    state.rejections = [];
    saveToStorage();
    fetch('/api/rejections', { method: 'DELETE' })
      .then(() => {
        fetchLogSummaries();
        showToast('Rejections log cleared.', 'info');
      })
      .catch(err => {
        fetchLogSummaries();
        showToast('Rejections log cleared locally.', 'info');
      });
  }
}

// ==========================================
// RENDER DYNAMIC UI QUEUES & SELECTIONS & TALLIES
// ==========================================

function updateDashboardMetrics() {
  fetchLogSummaries();
  const stats = state && state.summaryStats;
  const activeCount = stats ? stats.totalActive : state.ctrbs.filter(c => ['dismantled', 'visual_passed', 'baker_passed', 'dimension_passed'].includes(c.status)).length;
  document.getElementById('stat-active-ctrbs').innerText = activeCount.toLocaleString();

  const mountedCount = stats ? stats.totalMounted : state.ctrbs.filter(c => c.status === 'mounted').length;
  document.getElementById('stat-mounted-ctrbs').innerText = mountedCount.toLocaleString();

  const rejectedCount = stats ? stats.totalRejections : state.rejections.length;
  document.getElementById('stat-rejected-parts').innerText = rejectedCount.toLocaleString();

  const ageWarningCount = state.ctrbs.filter(c => ['dismantled', 'visual_passed', 'baker_passed', 'dimension_passed'].includes(c.status) && c.ageMonths > 120).length;
  document.getElementById('stat-age-warnings').innerText = ageWarningCount.toLocaleString();

  // Component Source Traceability Tally Calculations
  let cupOrigRej = 0, cupNewRej = 0, cupReuseRej = 0;
  let coneOrigRej = 0, coneNewRej = 0, coneReuseRej = 0;
  state.rejections.forEach(r => {
    const src = (r.componentSource || '').toLowerCase();
    const comp = (r.component || '').toLowerCase();
    if (comp.includes('cup') || comp.includes('outer ring')) {
      if (src === 'original') cupOrigRej++;
      else if (src === 'new') cupNewRej++;
      else if (src === 'reusable') cupReuseRej++;
    } else if (comp.includes('cone')) {
      if (src === 'original') coneOrigRej++;
      else if (src === 'new') coneNewRej++;
      else if (src === 'reusable') coneReuseRej++;
    }
  });

  let cupOrigUsed = 0, cupNewUsed = 0, cupReuseUsed = 0, cupLegacyUsed = 0;
  let coneOrigUsed = 0, coneNewUsed = 0, coneReuseUsed = 0, coneLegacyUsed = 0;
  let summaryBakerTestedCones = 0;
  let summaryIncompatibleCones = 0;
  let summaryReplacementRetries = 0;

  state.ctrbs.forEach(c => {
    if (c.bakerDetails) {
      const bd = c.bakerDetails;
      if (bd.cup && bd.cup.result === 'passed') {
        const src = (bd.cup.source || '').toLowerCase();
        if (src === 'original') cupOrigUsed++;
        else if (src === 'new') cupNewUsed++;
        else if (src === 'reusable') cupReuseUsed++;
        else cupLegacyUsed++;
      }
      
      if (bd.conePosition1 && bd.conePosition1.attempts) {
        const attempts = bd.conePosition1.attempts;
        attempts.forEach((a, index) => {
          if (a.compatibility === 'invalid') {
            summaryIncompatibleCones++;
          } else {
            summaryBakerTestedCones++;
          }
          if (index > 0) {
            summaryReplacementRetries++;
          }
        });

        const passed = attempts.find(a => a.bakerResult === 'passed');
        if (passed) {
          const src = (passed.source || '').toLowerCase();
          if (src === 'original') coneOrigUsed++;
          else if (src === 'new') coneNewUsed++;
          else if (src === 'reusable') coneReuseUsed++;
          else coneLegacyUsed++;
        }
      }

      if (bd.conePosition2 && bd.conePosition2.attempts) {
        const attempts = bd.conePosition2.attempts;
        attempts.forEach((a, index) => {
          if (a.compatibility === 'invalid') {
            summaryIncompatibleCones++;
          } else {
            summaryBakerTestedCones++;
          }
          if (index > 0) {
            summaryReplacementRetries++;
          }
        });

        const passed = attempts.find(a => a.bakerResult === 'passed');
        if (passed) {
          const src = (passed.source || '').toLowerCase();
          if (src === 'original') coneOrigUsed++;
          else if (src === 'new') coneNewUsed++;
          else if (src === 'reusable') coneReuseUsed++;
          else coneLegacyUsed++;
        }
      }
    } else {
      if (['baker_passed', 'dimension_passed', 'mounted'].includes(c.status)) {
        cupLegacyUsed++;
        coneLegacyUsed += 2;
      }
    }
  });

  const cupOrigUsedEl = document.getElementById('tally-cup-orig-used');
  if (cupOrigUsedEl) cupOrigUsedEl.innerText = cupOrigUsed;
  const cupNewUsedEl = document.getElementById('tally-cup-new-used');
  if (cupNewUsedEl) cupNewUsedEl.innerText = cupNewUsed;
  const cupReuseUsedEl = document.getElementById('tally-cup-reuse-used');
  if (cupReuseUsedEl) cupReuseUsedEl.innerText = cupReuseUsed;
  const cupLegacyUsedEl = document.getElementById('tally-cup-legacy-used');
  if (cupLegacyUsedEl) cupLegacyUsedEl.innerText = cupLegacyUsed;
  const cupOrigRejEl = document.getElementById('tally-cup-orig-rej');
  if (cupOrigRejEl) cupOrigRejEl.innerText = cupOrigRej;
  const cupNewRejEl = document.getElementById('tally-cup-new-rej');
  if (cupNewRejEl) cupNewRejEl.innerText = cupNewRej;
  const cupReuseRejEl = document.getElementById('tally-cup-reuse-rej');
  if (cupReuseRejEl) cupReuseRejEl.innerText = cupReuseRej;

  const coneOrigUsedEl = document.getElementById('tally-cone-orig-used');
  if (coneOrigUsedEl) coneOrigUsedEl.innerText = coneOrigUsed;
  const coneNewUsedEl = document.getElementById('tally-cone-new-used');
  if (coneNewUsedEl) coneNewUsedEl.innerText = coneNewUsed;
  const coneReuseUsedEl = document.getElementById('tally-cone-reuse-used');
  if (coneReuseUsedEl) coneReuseUsedEl.innerText = coneReuseUsed;
  const coneLegacyUsedEl = document.getElementById('tally-cone-legacy-used');
  if (coneLegacyUsedEl) coneLegacyUsedEl.innerText = coneLegacyUsed;
  const coneOrigRejEl = document.getElementById('tally-cone-orig-rej');
  if (coneOrigRejEl) coneOrigRejEl.innerText = coneOrigRej;
  const coneNewRejEl = document.getElementById('tally-cone-new-rej');
  if (coneNewRejEl) coneNewRejEl.innerText = coneNewRej;
  const coneReuseRejEl = document.getElementById('tally-cone-reuse-rej');
  if (coneReuseRejEl) coneReuseRejEl.innerText = coneReuseRej;

  const summaryTestedEl = document.getElementById('summary-baker-tested-cones');
  if (summaryTestedEl) summaryTestedEl.innerText = summaryBakerTestedCones;
  const summaryIncompatEl = document.getElementById('summary-incompatible-cones');
  if (summaryIncompatEl) summaryIncompatEl.innerText = summaryIncompatibleCones;
  const summaryRetriesEl = document.getElementById('summary-replacement-retries');
  if (summaryRetriesEl) summaryRetriesEl.innerText = summaryReplacementRetries;

  const hotAxleContainer = document.getElementById('hot-axle-summary-container');
  const hotAxleMounts = state.mounts.filter(m => m.status === 'hot_axle');

  if (hotAxleMounts.length > 0) {
    let alertHTML = `
      <div class="hot-axle-banner" style="margin-bottom: 12px; padding: 12px 16px;">
        <h3 style="font-size:0.95rem;"><i data-lucide="alert-triangle"></i> ${hotAxleMounts.length} HOT AXLE EVENT(S) PENDING</h3>
        <p style="font-size:0.8rem; margin-top:2px;">Audits needed for the following wheel assemblies:</p>
      </div>
      <div style="display:flex; flex-direction:column; gap:6px;">
    `;
    hotAxleMounts.forEach(m => {
      alertHTML += `
        <div style="background-color:var(--bg-secondary); border: 1px solid rgba(239,68,68,0.3); border-radius:6px; padding:8px 12px; display:flex; justify-content:space-between; align-items:center;">
          <div>
            <span style="font-weight:600; font-size:0.85rem; color:#f87171;">Wheel: ${m.wheelNo}</span>
            <p style="font-size:0.7rem; color:var(--text-muted);">Axle: ${m.axleNo} • Date: ${m.hotAxleReportedDate}</p>
          </div>
          <button class="btn btn-danger btn-sm" style="padding:4px 8px; font-size:0.75rem;" onclick="diagnoseWheelFromDashboard('${m.wheelNo}')">Trace</button>
        </div>
      `;
    });
    alertHTML += '</div>';
    hotAxleContainer.innerHTML = alertHTML;
    safeCreateIcons();
  } else {
    hotAxleContainer.innerHTML = `
      <div class="info-box">
        No active Hot Axle events reported recently. Use the **Search & Diagnostics** tab to simulate or track hot axle issues by wheel number.
      </div>
      <div style="text-align: center; padding: 20px 0;">
        <i data-lucide="check-circle" style="width: 48px; height: 48px; color: var(--success); margin-bottom: 10px;"></i>
        <p style="font-size: 0.9rem; color: var(--text-secondary);">All mounted assemblies operating within safe temperatures.</p>
      </div>
    `;
    safeCreateIcons();
  }
  if (typeof checkOverdueCTRBs === 'function') checkOverdueCTRBs();
}

function diagnoseWheelFromDashboard(wheelNo) {
  document.querySelector('.nav-item[data-section="tracking"]').click();
  document.getElementById('diagnose-wheel-no').value = wheelNo;
  triggerHotAxleTrace();
}

function renderDailyTally() {
  const makes = ['NBC', 'Timken', 'FAG', 'KOYO', 'SKF'];
  const ids = {
    NBC: 'brenco',
    Timken: 'timken',
    FAG: 'fag',
    KOYO: 'koyo',
    SKF: 'skf'
  };

  let totals = { dismantled: 0, visual: 0, dim: 0, mounted: 0 };

  makes.forEach(m => {
    const makeCtrbs = state.ctrbs.filter(c => c.make === m || (m === 'NBC' && c.make === 'NBC'));
    
    const countDismantled = makeCtrbs.length;
    const countVisual = makeCtrbs.filter(c => ['visual_passed', 'dimension_passed', 'mounted'].includes(c.status)).length;
    const countDim = makeCtrbs.filter(c => ['dimension_passed', 'mounted'].includes(c.status)).length;
    const countMounted = makeCtrbs.filter(c => c.status === 'mounted').length;
    
    const totalMake = countMounted;

    const prefix = ids[m];
    document.getElementById(`tally-${prefix}-dismantled`).innerText = countDismantled;
    document.getElementById(`tally-${prefix}-visual`).innerText = countVisual;
    document.getElementById(`tally-${prefix}-dim`).innerText = countDim;
    document.getElementById(`tally-${prefix}-mounted`).innerText = countMounted;
    document.getElementById(`tally-${prefix}-total`).innerText = totalMake;

    totals.dismantled += countDismantled;
    totals.visual += countVisual;
    totals.dim += countDim;
    totals.mounted += countMounted;
  });

  document.getElementById('tally-total-dismantled').innerText = totals.dismantled;
  document.getElementById('tally-total-visual').innerText = totals.visual;
  document.getElementById('tally-total-dim').innerText = totals.dim;
  document.getElementById('tally-total-mounted').innerText = totals.mounted;
  document.getElementById('tally-total-total').innerText = totals.mounted;
}

function renderQueues() {
  const tbody = document.getElementById('dashboard-queue-table');
  const queueCtrbs = state.ctrbs.filter(c => ['dismantled', 'visual_passed', 'baker_passed', 'dimension_passed'].includes(c.status));
  
  if (queueCtrbs.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; color: var(--text-muted);">No CTRBs in queue. Register a CTRB under the **1. Dismantling** tab.</td>
      </tr>
    `;
  } else {
    tbody.innerHTML = queueCtrbs.map(c => {
      let phaseBadge = '';
      let actionText = '';
      if (c.status === 'dismantled') {
        phaseBadge = '<span class="badge badge-muted">1. Dismantled</span>';
        actionText = '<span style="color:var(--warning); font-weight:600;">Run Visual Inspection</span>';
      } else if (c.status === 'visual_passed') {
        phaseBadge = '<span class="badge badge-info">2. Visual Passed</span>';
        actionText = '<span style="color:var(--accent-color); font-weight:600;">Run Baker Roundness</span>';
      } else if (c.status === 'baker_passed') {
        phaseBadge = '<span class="badge badge-primary">2.5. Baker Passed</span>';
        actionText = '<span style="color:var(--info); font-weight:600;">Fill Dimension Sheet</span>';
      } else if (c.status === 'dimension_passed') {
        phaseBadge = '<span class="badge badge-success">3. R-01 Signed</span>';
        actionText = '<span style="color:var(--success); font-weight:600;">Ready for Mounting</span>';
      }

      const ageBadge = c.ageMonths > 120 ? 
        `<span style="color:var(--danger); font-weight:600;">${(c.ageMonths/12).toFixed(1)} Yrs (Over-age)</span>` : 
        `<span>${(c.ageMonths/12).toFixed(1)} Yrs</span>`;

      const monthStr = c.mfgMonth ? c.mfgMonth.toString().padStart(2, '0') : (c.ctrbNo ? c.ctrbNo.split('-')[0] : '');
      const yearStr = c.mfgYear ? c.mfgYear : (c.ctrbNo ? '20' + c.ctrbNo.split('-')[1] : '');

      return `
        <tr>
          <td><strong>${c.ctrbNo}</strong> (Cl-${c.ctrbClass})</td>
          <td>${c.make}</td>
          <td>${monthStr}/${yearStr}</td>
          <td>${ageBadge}</td>
          <td>${phaseBadge}</td>
          <td>${actionText}</td>
        </tr>
      `;
    }).join('');
  }
}

function updateCTRBSearchSuggestions() {
  const datalist = document.getElementById('ctrb-search-suggestions');
  if (!datalist) return;

  datalist.innerHTML = '';
  const uniqueCtrbs = new Set();

  if (window.state && Array.isArray(window.state.ctrbs)) {
    window.state.ctrbs.forEach(c => {
      if (c.ctrbNo) uniqueCtrbs.add(c.ctrbNo);
      if (c.ctrbId) uniqueCtrbs.add(c.ctrbId);
    });
  }

  if (window.state && Array.isArray(window.state.ctrbLogs)) {
    window.state.ctrbLogs.forEach(l => {
      if (l.ctrbNo) uniqueCtrbs.add(l.ctrbNo);
      if (l.ctrbId) uniqueCtrbs.add(l.ctrbId);
    });
  }

  Array.from(uniqueCtrbs).sort().forEach(val => {
    const opt = document.createElement('option');
    opt.value = val;
    datalist.appendChild(opt);
  });
}
window.updateCTRBSearchSuggestions = updateCTRBSearchSuggestions;

function populateDropdowns() {
  const visVal = visualSelect.value;
  const bakerSelect = document.getElementById('baker-ctrb-select');
  const bakerVal = bakerSelect ? bakerSelect.value : '';
  const dimVal = dimensionSelect.value;
  const leftSelect = document.getElementById('mount-ctrb-left');
  const rightSelect = document.getElementById('mount-ctrb-right');
  const leftVal = leftSelect ? leftSelect.value : '';
  const rightVal = rightSelect ? rightSelect.value : '';

  const visSearch = (document.getElementById('visual-ctrb-search')?.value || '').trim().toLowerCase();
  const bakerSearch = (document.getElementById('baker-ctrb-search')?.value || '').trim().toLowerCase();
  const dimSearch = (document.getElementById('dimension-ctrb-search')?.value || '').trim().toLowerCase();
  const leftSearch = (document.getElementById('mount-left-ctrb-search')?.value || '').trim().toLowerCase();
  const rightSearch = (document.getElementById('mount-right-ctrb-search')?.value || '').trim().toLowerCase();

  const getDisplayLabel = (c) => {
    if (c.ctrbId && c.jobNo) {
      return `${c.ctrbId} / JOB ${c.jobNo}`;
    }
    return c.ctrbNo;
  };

  const buildDeckButtons = (ctrbs, currentVal) => {
    if (ctrbs.length === 0) {
      return `<div style="padding: 10px; text-align: center; color: var(--text-muted); grid-column: 1 / -1;">No matching jobs found.</div>`;
    }
    return ctrbs.map(c => {
      const val = c.jobId || c.ctrbNo;
      const isActive = val === currentVal ? 'active' : '';
      return `<button type="button" class="btn-toggle ${isActive}" data-value="${val}">${getDisplayLabel(c)} (${c.make} - Cl ${c.ctrbClass})</button>`;
    }).join('');
  };

  // 1. Visual
  const visCtrbs = state.ctrbs.filter(c => c.status === 'dismantled' && (c.ctrbNo.toLowerCase().includes(visSearch) || (c.ctrbId || '').toLowerCase().includes(visSearch)));
  const deckVisual = document.getElementById('deck-visual-ctrb');
  if (deckVisual) {
    deckVisual.innerHTML = buildDeckButtons(visCtrbs, visVal);
  }

  // 2. Baker
  if (bakerSelect) {
    const bakerCtrbs = state.ctrbs.filter(c => c.status === 'visual_passed' && (c.ctrbNo.toLowerCase().includes(bakerSearch) || (c.ctrbId || '').toLowerCase().includes(bakerSearch)));
    const deckBaker = document.getElementById('deck-baker-ctrb');
    if (deckBaker) {
      deckBaker.innerHTML = buildDeckButtons(bakerCtrbs, bakerVal);
    }
  }

  // 3. Dimension
  const dimCtrbs = state.ctrbs.filter(c => c.status === 'baker_passed' && (c.ctrbNo.toLowerCase().includes(dimSearch) || (c.ctrbId || '').toLowerCase().includes(dimSearch)));
  const deckDim = document.getElementById('deck-dimension-ctrb');
  if (deckDim) {
    deckDim.innerHTML = buildDeckButtons(dimCtrbs, dimVal);
  }

  // 4. Mounting Left (excluding currently selected Right CTRB)
  const mountCtrbs = state.ctrbs.filter(c => c.status === 'dimension_passed');
  const mountCtrbsLeft = mountCtrbs.filter(c => {
    const val = c.jobId || c.ctrbNo;
    if (rightVal && (val === rightVal || c.ctrbNo === rightVal || c.ctrbId === rightVal)) return false;
    return c.ctrbNo.toLowerCase().includes(leftSearch) || (c.ctrbId || '').toLowerCase().includes(leftSearch);
  });
  const deckMountLeft = document.getElementById('deck-mount-ctrb-left');
  if (deckMountLeft) {
    deckMountLeft.innerHTML = buildDeckButtons(mountCtrbsLeft, leftVal);
  }

  // 5. Mounting Right (excluding currently selected Left CTRB)
  const mountCtrbsRight = mountCtrbs.filter(c => {
    const val = c.jobId || c.ctrbNo;
    if (leftVal && (val === leftVal || c.ctrbNo === leftVal || c.ctrbId === leftVal)) return false;
    return c.ctrbNo.toLowerCase().includes(rightSearch) || (c.ctrbId || '').toLowerCase().includes(rightSearch);
  });
  const deckMountRight = document.getElementById('deck-mount-ctrb-right');
  if (deckMountRight) {
    deckMountRight.innerHTML = buildDeckButtons(mountCtrbsRight, rightVal);
  }

  // Sync inputs
  visualSelect.value = visVal;
  if (bakerSelect) bakerSelect.value = bakerVal;
  dimensionSelect.value = dimVal;
  if (leftSelect) leftSelect.value = leftVal;
  if (rightSelect) rightSelect.value = rightVal;

  updateCTRBSearchSuggestions();
}
window.populateDropdowns = populateDropdowns;

// ==========================================
// EXCEL REPORTS GENERATION (BY DATE RANGE)
// ==========================================

function downloadExcelFile(wb, filename) {
  let b64 = '';
  try {
    b64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
  } catch (e) {
    console.error('Failed to write base64 workbook:', e);
    showToast('Failed to prepare spreadsheet data.', 'danger');
    return;
  }

  // 1. Android webview bridge check
  if (window.AndroidBridge && window.AndroidBridge.downloadFile) {
    try {
      window.AndroidBridge.downloadFile(b64, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      showToast('Sent to Android download manager.', 'success');
      return;
    } catch (err) {
      console.warn('AndroidBridge download failed, falling back to HTTP POST:', err);
    }
  }

  // 2. HTTP POST route download (guarantees download on Chrome/Safari/mobile browser/restricted WebViews)
  try {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = '/api/download-excel';
    form.style.display = 'none';

    const inputData = document.createElement('input');
    inputData.type = 'hidden';
    inputData.name = 'base64Data';
    inputData.value = b64;
    form.appendChild(inputData);

    const inputName = document.createElement('input');
    inputName.type = 'hidden';
    inputName.name = 'filename';
    inputName.value = filename;
    form.appendChild(inputName);

    document.body.appendChild(form);
    form.submit();
    document.body.removeChild(form);
  } catch (err) {
    console.error('Universal POST form submit fallback failed:', err);
    // Ultimate client-side fallback
    try {
      XLSX.writeFile(wb, filename);
      showToast('Exported via fallback download.', 'success');
    } catch (err2) {
      showToast('Export failed on this device.', 'danger');
    }
  }
}

function exportCtrbOverhaulExcel() {
  const fromStr = document.getElementById('export-from-date').value;
  const toStr = document.getElementById('export-to-date').value;

  if (!fromStr || !toStr) {
    showToast('Please enter both From and To dates.', 'warning');
    return;
  }

  const fromDate = new Date(fromStr);
  const toDate = new Date(toStr);
  toDate.setHours(23, 59, 59, 999);

  const filtered = state.ctrbs.filter(c => {
    const recordDate = (c.sheetDetails && c.sheetDetails.date) || c.dismantleDate;
    if (!recordDate) return false;
    const d = new Date(recordDate);
    return d >= fromDate && d <= toDate;
  });

  if (filtered.length === 0) {
    showToast('No CTRB overhaul records found in the selected date range.', 'warning');
    return;
  }

  const headers = [
    "CTRB Number", "Class", "Make", "Overhaul Date", "Age (Months)", "Status",
    "Cup OD Left (mm)", "Cup OD Right (mm)", "Cup CB Left (mm)", "Cup CB Right (mm)",
    "Cup L Check", "Cup R Check", "Cone Bore ID (mm)", "Cage Pocket Gap (mm)", "Cage Flange Gap (mm)",
    "Cone Check", "Seal Wear Path", "Spacer Parallel (mm)", "Lateral Play (mm)", "Grease Weight (g)", "Grease Brand",
    "Assembled By", "Cup Checked By", "Cone Checked By", "JE/SSE Supervisor Sign-off", "Remarks"
  ];

  const rows = filtered.map(c => {
    const sd = c.sheetDetails || {};
    const sig = c.signatures || {};
    return [
      c.ctrbNo, c.ctrbClass, c.make, sd.date || c.dismantleDate, c.ageMonths, c.status.toUpperCase(),
      sd.cupODL || "", sd.cupODR || "", sd.cupCBL || "", sd.cupCBR || "",
      sd.cupDefectsLStatus || "", sd.cupDefectsRStatus || "", sd.coneBore || "",
      sd.conePocketGap || "", sd.coneFlangeGap || "", sd.coneDefectsStatus || "",
      sd.sealRingStatus || "", sd.spacerParallel || "", sd.lateralPlay || "",
      sd.greaseWeight || "", sd.greaseMake || "",
      sig.assembled || "", sig.cupChecked || "", sig.coneChecked || "", sig.sseJe || "", sd.remark || ""
    ];
  });

  const ws = XLSX.utils.aoa_to_sheet([["R/CTRB/OVERHAUL/01 - Daily CTRB Overhaul Logs"], headers, ...rows]);
  const wb = XLSX.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "CTRB Overhaul Report");
  const filename = `CTRB_Overhaul_Report_${fromStr}_to_${toStr}.xlsx`;
  downloadExcelFile(wb, filename);
}

function exportWheelMountExcel() {
  const fromStr = document.getElementById('export-from-date').value;
  const toStr = document.getElementById('export-to-date').value;

  if (!fromStr || !toStr) {
    showToast('Please enter both From and To dates.', 'warning');
    return;
  }

  const fromDate = new Date(fromStr);
  const toDate = new Date(toStr);
  toDate.setHours(23, 59, 59, 999);

  const filtered = state.mounts.filter(m => {
    if (!m.mountDate) return false;
    const d = new Date(m.mountDate);
    return d >= fromDate && d <= toDate;
  });

  if (filtered.length === 0) {
    showToast('No Wheel Mounting records found in the selected date range.', 'warning');
    return;
  }

  const headers = [
    "Wheel Set No.", "Axle No.", "Mount Date", "Assembly Status", "Operator",
    "LH: CTRB Make", "LH: CTRB Serial No.", "LH: Shoulder Dia (S.D.) (mm)",
    "LH: Journal Point 1 (mm)", "LH: Journal Point 2 (mm)", "LH: Journal Point 3 (mm)",
    "LH: Press-on Force (Tons)", "LH: Mounted Play (mm)",
    "RH: CTRB Make", "RH: CTRB Serial No.", "RH: Shoulder Dia (S.D.) (mm)",
    "RH: Journal Point 1 (mm)", "RH: Journal Point 2 (mm)", "RH: Journal Point 3 (mm)",
    "RH: Press-on Force (Tons)", "RH: Mounted Play (mm)"
  ];

  const rows = filtered.map(m => [
    m.wheelNo, m.axleNo, m.mountDate, m.status.toUpperCase(), m.mountingWorkerId || "",
    m.makeL || "", m.ctrbLeft, m.sdL || "", m.jd1L || "", m.jd2L || "", m.jd3L || "", m.pressL || "", m.playL || "",
    m.makeR || "", m.ctrbRight, m.sdR || "", m.jd1R || "", m.jd2R || "", m.jd3R || "", m.pressR || "", m.playR || ""
  ]);

  const ws = XLSX.utils.aoa_to_sheet([["R/WS/BN-MNTG - CTRB E-Class Mounting Logs"], headers, ...rows]);
  const wb = XLSX.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Mounting Report");
  const filename = `CTRB_Mounting_Report_${fromStr}_to_${toStr}.xlsx`;
  downloadExcelFile(wb, filename);
}


// ==========================================
// ANALYTICS & CHART RENDERING
// ==========================================

let makeChartObj = null;
let rejectionChartObj = null;

function renderCharts() {
  const makeCtx = document.getElementById('makeChart');
  const rejectionCtx = document.getElementById('rejectionChart');
  
  if (!makeCtx || !rejectionCtx) return;

  if (typeof Chart === 'undefined') {
    console.warn('Chart.js CDN is offline. Charts cannot be rendered.');
    return;
  }

  if (makeChartObj) makeChartObj.destroy();
  if (rejectionChartObj) rejectionChartObj.destroy();

  const makesData = { NBC: 0, Timken: 0, FAG: 0, KOYO: 0, SKF: 0 };
  if (state && state.summaryStats && state.summaryStats.makeCounts) {
    Object.keys(makesData).forEach(k => {
      makesData[k] = state.summaryStats.makeCounts[k] || 0;
    });
  } else {
    state.ctrbs.forEach(c => {
      if (makesData[c.make] !== undefined) makesData[c.make]++;
    });
  }

  makeChartObj = new Chart(makeCtx, {
    type: 'doughnut',
    data: {
      labels: Object.keys(makesData),
      datasets: [{
        data: Object.values(makesData),
        backgroundColor: ['#1d4ed8', '#0284c7', '#15803d', '#d97706', '#7c3aed'],
        borderWidth: 2,
        borderColor: '#ffffff'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'right',
          labels: { color: '#334155', font: { family: 'Inter, sans-serif', size: 11 } }
        }
      }
    }
  });

  const componentsRejection = (state && state.summaryStats && state.summaryStats.componentRejections)
    ? state.summaryStats.componentRejections
    : { 'Outer Ring (Cup)': 0, 'Cone Assemblies': 0, 'Auxiliary Spacer/Ring': 0, 'End Cap / Fasteners': 0 };
  if (!(state && state.summaryStats && state.summaryStats.componentRejections)) {
    state.rejections.forEach(r => {
      if (r.component.includes('Cup') || r.component.includes('Outer Ring')) {
        componentsRejection['Outer Ring (Cup)']++;
      } else if (r.component.includes('Cone') || r.component.includes('Roller')) {
        componentsRejection['Cone Assemblies']++;
      } else if (r.component.includes('End Cap') || r.component.includes('Fasteners') || r.component.includes('Thread')) {
        componentsRejection['End Cap / Fasteners']++;
      } else {
        componentsRejection['Auxiliary Spacer/Ring']++;
      }
    });
  }

  rejectionChartObj = new Chart(rejectionCtx, {
    type: 'bar',
    data: {
      labels: Object.keys(componentsRejection),
      datasets: [{
        label: 'Scrapped Count',
        data: Object.values(componentsRejection),
        backgroundColor: '#ef4444',
        borderRadius: 4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false }
      },
      scales: {
        y: {
          ticks: { color: '#475569', font: { family: 'Inter, sans-serif' } },
          grid: { color: 'rgba(15, 23, 42, 0.08)' }
        },
        x: {
          ticks: { color: '#475569', font: { family: 'Inter, sans-serif' } },
          grid: { display: false }
        }
      }
    }
  });
}

// ==========================================
// CTRB REGISTRATION & LIFECYCLE LOG MODULE
// ==========================================

function playBeep(success) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    
    if (success) {
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } else {
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    }
  } catch (e) {
    console.warn('Web Audio beep unsupported/blocked:', e);
  }
}

function triggerVibration() {
  if (navigator.vibrate) {
    navigator.vibrate([100, 50, 100]);
  }
}

function checkCtrbStatus() {
  const ctrbId = document.getElementById('master_ctrb_id').value.trim();
  if (!ctrbId) {
    showToast('Please fill all CTRB Identification inputs.', 'warning');
    return;
  }

  const make = document.getElementById('lifecycle-ctrb-make').value;
  const mfgMonth = document.getElementById('lifecycle-mfg-month').value;
  const mfgYear = document.getElementById('lifecycle-mfg-year').value;
  const serialNo = document.getElementById('lifecycle-ctrb-serial').value.trim();

  // Age in months calculation
  const mYear = parseInt(mfgYear, 10);
  const mMonth = parseInt(mfgMonth, 10);
  const today = new Date();
  const regYear = today.getFullYear();
  const regMonth = today.getMonth() + 1;

  if (mYear > regYear || (mYear === regYear && mMonth > regMonth)) {
    showToast("Manufacturing date cannot exceed today's date.", "danger");
    return;
  }

  const ageMonths = (regYear - mYear) * 12 + (regMonth - mMonth);

  const panel = document.getElementById('lifecycle-state-panel');
  panel.style.display = 'block';

  // Check 1: Permanently Rejected
  const hasRejection = state.ctrbs.some(c => 
    ((c.ctrbId || '').trim() === ctrbId.trim() || (c.ctrbNo || '').trim() === ctrbId.trim()) && c.status === 'visual_rejected'
  ) || state.ctrbLogs.some(log => 
    (log.ctrbId || '').trim() === ctrbId.trim() && log.status === 'permanently_rejected'
  );

  if (hasRejection) {
    const rejJob = state.ctrbs.find(c => 
      ((c.ctrbId || '').trim() === ctrbId.trim() || (c.ctrbNo || '').trim() === ctrbId.trim()) && c.status === 'visual_rejected'
    );
    const rejDate = rejJob ? rejJob.dismantleDate : (today.toISOString().split('T')[0]);
    const rejWorker = rejJob ? rejJob.visualWorkerId : 'JE-INSPECTOR';
    
    panel.innerHTML = `
      <div class="info-box" style="border-color: var(--danger); background: #fef2f2; color: #991b1b; padding: 16px; border-radius: 8px;">
        <h3 style="margin-top: 0; font-size: 1.1rem; color: #ef4444; display: flex; align-items: center; gap: 8px;">
          <i data-lucide="alert-octagon"></i> CTRB PERMANENTLY REJECTED
        </h3>
        <p style="margin: 8px 0; font-size: 0.9rem;">The Cup for this CTRB failed visual inspection and has been scrapped. It cannot re-enter service.</p>
        <div style="background: rgba(0,0,0,0.2); padding: 12px; border-radius: 6px; font-size: 0.82rem; margin-top: 10px; line-height: 1.6;">
          <div>• <strong>CTRB ID:</strong> ${ctrbId}</div>
          <div>• <strong>Rejected Job:</strong> ${rejJob ? `Job ${rejJob.jobNo}` : 'N/A'}</div>
          <div>• <strong>Date of Rejection:</strong> ${rejDate}</div>
          <div>• <strong>Inspector ID:</strong> ${rejWorker}</div>
        </div>
      </div>
    `;
    safeCreateIcons();
    playBeep(false);
    triggerVibration();
    return;
  }

  // Over-Age warning check (20-Year limit is warning only)
  const ageWarningHTML = ageMonths > 240 ? `
    <div class="info-box" style="border-color: var(--danger); background: #fef2f2; color: #991b1b; padding: 12px; border-radius: 6px; margin-bottom: 12px; font-size: 0.85rem; display: flex; align-items: center; gap: 8px; line-height: 1.4;">
      <i data-lucide="alert-triangle" style="color: #ef4444; flex-shrink: 0; width: 18px; height: 18px;"></i>
      <div>
        <strong>⚠️ OVER-AGE WARNING:</strong> This CTRB is ${formatAge(ageMonths)} old, exceeding the 20-year Indian Railways service limit. Proceed with caution.
      </div>
    </div>
  ` : '';

  // Check 3: Active Job Exists
  const activeJob = getActiveJob(ctrbId);
  if (activeJob) {
    panel.innerHTML = `
      <div class="info-box" style="border-color: var(--warning); background: #fffbeb; color: #92400e; padding: 16px; border-radius: 8px;">
        <h3 style="margin-top: 0; font-size: 1.1rem; color: #f59e0b; display: flex; align-items: center; gap: 8px;">
          <i data-lucide="alert-triangle"></i> CTRB ALREADY REGISTERED
        </h3>
        <p style="margin: 8px 0; font-size: 0.9rem;">This CTRB is currently undergoing overhaul processing. A new job cannot be created.</p>
        <div style="background: rgba(0,0,0,0.2); padding: 12px; border-radius: 6px; font-size: 0.82rem; margin-top: 10px; line-height: 1.6; color: var(--text-primary);">
          <div>• <strong>CTRB ID:</strong> ${ctrbId}</div>
          <div>• <strong>Active Job:</strong> Job ${activeJob.jobNo || 1}</div>
          <div>• <strong>Receipt Date:</strong> ${activeJob.dismantleDate || activeJob.receiptDate}</div>
          <div>• <strong>Current Stage:</strong> <span class="badge badge-info">${activeJob.status}</span></div>
        </div>
        <button type="button" class="btn btn-primary" onclick="openActiveJob('${activeJob.status}', '${activeJob.jobId || activeJob.ctrbNo}')" style="width: 100%; height: 44px; margin-top: 15px; font-weight: 600;">
          <i data-lucide="external-link"></i> OPEN EXISTING JOB
        </button>
        <button type="button" class="btn btn-secondary" onclick="requestDuplicateJobApproval('${ctrbId}')" style="width: 100%; height: 44px; margin-top: 10px; font-weight: 600; background: var(--bg-primary); border: 1px solid var(--border-color); color: var(--text-primary);">
          <i data-lucide="shield-alert"></i> REQUEST ADMIN APPROVAL TO CREATE NEW JOB
        </button>
      </div>
    `;
    safeCreateIcons();
    playBeep(false);
    triggerVibration();
    return;
  }

  // Check 4: Existing vs New CTRB Master
  const master = findCtrbMaster(make, mfgMonth, mfgYear, serialNo);
  const operatorName = JSON.parse(localStorage.getItem('ctrb_tracker_session') || '{}').username || 'REG-WORKER';

  if (master) {
    const prevJobs = state.ctrbs.filter(c => (c.ctrbId || '').trim() === ctrbId.trim() || (c.ctrbNo || '').trim() === ctrbId.trim());
    prevJobs.sort((a, b) => (a.jobNo || 1) - (b.jobNo || 1));
    const nextJobNo = prevJobs.length > 0 ? (prevJobs[prevJobs.length - 1].jobNo || 1) + 1 : 2;

    let historyHTML = '';
    if (prevJobs.length > 0) {
      historyHTML = `
        <div style="margin-top: 15px; margin-bottom: 15px;">
          <h4 style="margin: 0 0 8px; font-size: 0.85rem; color: var(--text-secondary); text-transform: uppercase;">Previous Job History</h4>
          <div style="max-height: 150px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding-right: 4px;">
            ${prevJobs.map(j => `
              <div style="background: rgba(255,255,255,0.02); border: 1px solid var(--border-color); padding: 10px; border-radius: 6px; font-size: 0.78rem;">
                <div style="display: flex; justify-content: space-between; font-weight: 600; color: var(--text-primary);">
                  <span>Job ${j.jobNo}</span>
                  <span class="badge ${j.status === 'mounted' ? 'badge-success' : (j.status === 'visual_rejected' ? 'badge-danger' : 'badge-info')}">${j.status === 'mounted' ? 'Completed' : (j.status === 'visual_rejected' ? 'Scrapped' : j.status)}</span>
                </div>
                <div style="color: var(--text-muted); margin-top: 4px;">
                  Receipt: ${j.dismantleDate || 'N/A'} | Operator: ${j.dismantleWorkerId || 'N/A'}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else {
      historyHTML = `<p style="color: var(--text-muted); font-size: 0.8rem; margin: 8px 0;">No prior overhaul job logs found.</p>`;
    }

    if (master.status === 'permanently_rejected') {
      panel.innerHTML = `
        <div style="background: rgba(239,68,68,0.05); border: 1px solid rgba(239,68,68,0.2); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
          <div class="badge badge-danger" style="margin-bottom: 8px; font-size: 0.7rem; font-weight: 800;">PERMANENTLY REJECTED</div>
          <div style="font-size: 1.1rem; font-weight: 700; color: var(--text-primary); margin-bottom: 6px;">${ctrbId}</div>
          <div style="font-size: 0.85rem; color: var(--text-secondary); line-height: 1.6; margin-bottom: 15px;">
            This CTRB has been marked as <strong>Permanently Rejected / Scrapped</strong> during visual inspection and cannot receive any new overhaul jobs.
          </div>
          ${historyHTML}
        </div>
      `;
      safeCreateIcons();
      playBeep(false);
      triggerVibration();
      return;
    }

    panel.innerHTML = `
      <div style="background: rgba(255,255,255,0.01); border: 1px solid var(--border-color); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
        ${ageWarningHTML}
        <div class="badge badge-success" style="margin-bottom: 8px; font-size: 0.7rem; font-weight: 800;">EXISTING CTRB</div>
        <div style="font-size: 1.1rem; font-weight: 700; color: var(--text-primary); margin-bottom: 6px;">${ctrbId}</div>
        <div style="font-size: 0.85rem; color: var(--text-secondary); line-height: 1.6;">
          <div>Manufacturer: <strong>${make}</strong></div>
          <div>Bearing Class: <strong>Class ${master.ctrbClass || 'E'}</strong></div>
          <div>Age of CTRB: <strong>${formatAge(ageMonths)}</strong></div>
        </div>
        
        ${historyHTML}

        <div style="border-top: 1px dashed var(--border-color); padding-top: 15px; margin-top: 15px;">
          <h4 style="margin: 0 0 12px; font-size: 0.9rem; color: var(--accent-color);">Register Job ${nextJobNo}</h4>
          
          <div class="form-group" style="margin-bottom: 12px;">
            <label>Purpose of Receipt *</label>
            <input type="hidden" id="job-purpose" value="Scheduled Maintenance" required>
            <div class="toggle-grid" data-input-id="job-purpose" style="grid-template-columns: repeat(2, 1fr); gap: 10px;">
              <button type="button" class="btn-toggle active" data-value="Scheduled Maintenance">Scheduled Maint.</button>
              <button type="button" class="btn-toggle" data-value="Hot Axle">Hot Axle</button>
              <button type="button" class="btn-toggle" data-value="Damaged">Damaged</button>
              <button type="button" class="btn-toggle" data-value="Accident">Accident</button>
              <button type="button" class="btn-toggle" data-value="Other">Other</button>
            </div>
          </div>

          <div class="form-group" style="margin-bottom: 12px;">
            <label>Date of Receipt *</label>
            <input type="hidden" id="job-receipt-date" required value="${today.toISOString().split('T')[0]}">
            <button type="button" class="btn-date-trigger" id="btn-trigger-job-receipt-date" data-input-id="job-receipt-date">📅 Select Date</button>
          </div>

          <div class="form-group" style="margin-bottom: 16px;">
            <label>Operator</label>
            <input type="text" readonly value="${operatorName}" style="height: 44px; opacity: 0.7; background: rgba(255,255,255,0.03); font-size: 0.92rem;">
          </div>

          <button type="button" class="btn btn-success" id="btn-submit-job" onclick="submitLifecycleJob('${ctrbId}', ${nextJobNo}, false)" style="width: 100%; height: 48px; font-weight: 600;">
            <i data-lucide="plus-circle"></i> CREATE JOB ${nextJobNo}
          </button>
        </div>
      </div>
    `;
    safeCreateIcons();
    playBeep(true);
    return;
  } else {
    // Case 1: First-Time CTRB (Job 1)
    panel.innerHTML = `
      <div style="background: rgba(255,255,255,0.01); border: 1px solid var(--border-color); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
        ${ageWarningHTML}
        <div class="badge badge-info" style="margin-bottom: 8px; font-size: 0.7rem; font-weight: 800;">NEW CTRB MASTER</div>
        <div style="font-size: 1.1rem; font-weight: 700; color: var(--text-primary); margin-bottom: 6px;">${ctrbId}</div>
        <div style="font-size: 0.85rem; color: var(--text-secondary); line-height: 1.6; margin-bottom: 15px;">
          <div>Manufacturer: <strong>${make}</strong></div>
          <div>Age of CTRB: <strong>${formatAge(ageMonths)}</strong></div>
        </div>

        <div style="border-top: 1px dashed var(--border-color); padding-top: 15px;">
          <h4 style="margin: 0 0 12px; font-size: 0.9rem; color: var(--accent-color);">Register Job 1</h4>
          
          <div class="form-group" style="margin-bottom: 12px;">
            <label>Bearing Class *</label>
            <input type="hidden" id="job-class" value="E" required>
            <div class="toggle-grid" data-input-id="job-class" style="grid-template-columns: repeat(2, 1fr); gap: 10px;">
              <button type="button" class="btn-toggle active" data-value="E">Class E</button>
              <button type="button" class="btn-toggle" data-value="K">Class K</button>
            </div>
          </div>

          <div class="form-group" style="margin-bottom: 12px;">
            <label>Purpose of Receipt *</label>
            <input type="hidden" id="job-purpose" value="Scheduled Maintenance" required>
            <div class="toggle-grid" data-input-id="job-purpose" style="grid-template-columns: repeat(2, 1fr); gap: 10px;">
              <button type="button" class="btn-toggle active" data-value="Scheduled Maintenance">Scheduled Maint.</button>
              <button type="button" class="btn-toggle" data-value="Hot Axle">Hot Axle</button>
              <button type="button" class="btn-toggle" data-value="Damaged">Damaged</button>
              <button type="button" class="btn-toggle" data-value="Accident">Accident</button>
              <button type="button" class="btn-toggle" data-value="Other">Other</button>
            </div>
          </div>

          <div class="form-group" style="margin-bottom: 12px;">
            <label>Date of Receipt *</label>
            <input type="hidden" id="job-receipt-date" required value="${today.toISOString().split('T')[0]}">
            <button type="button" class="btn-date-trigger" id="btn-trigger-job-receipt-date" data-input-id="job-receipt-date">📅 Select Date</button>
          </div>

          <div class="form-group" style="margin-bottom: 16px;">
            <label>Operator</label>
            <input type="text" readonly value="${operatorName}" style="height: 44px; opacity: 0.7; background: rgba(255,255,255,0.03); font-size: 0.92rem;">
          </div>

          <button type="button" class="btn btn-success" id="btn-submit-job" onclick="submitLifecycleJob('${ctrbId}', 1, true)" style="width: 100%; height: 48px; font-weight: 600;">
            <i data-lucide="plus-circle"></i> CREATE JOB 1
          </button>
        </div>
      </div>
    `;
    safeCreateIcons();
    playBeep(true);
    return;
  }
}

function openActiveJob(status, ctrbNo) {
  let sectionId = 'dashboard';
  let selectId = 'lifecycle-ctrb-select';
  if (status === 'dismantled') {
    sectionId = 'module-2a';
    selectId = 'visual-ctrb-select';
  } else if (status === 'visual_passed') {
    sectionId = 'baker';
    selectId = 'baker-ctrb-select';
  } else if (status === 'baker_passed') {
    sectionId = 'dimensions';
    selectId = 'dimension-ctrb-select';
  } else if (status === 'dimension_passed') {
    sectionId = 'mounting';
    selectId = 'mount-ctrb-left';
  }
  
  showSection(sectionId);
  showToast(`Switched to active overhaul stage: ${status}`, 'info');

  if (ctrbNo) {
    setTimeout(() => {
      setToggleValue(selectId, ctrbNo);
    }, 200);
  }
}

function submitLifecycleJob(ctrbId, jobNo, isNew) {
  const btn = document.getElementById('btn-submit-job');
  if (btn) btn.disabled = true;

  const purpose = document.getElementById('job-purpose').value;
  const receiptDate = document.getElementById('job-receipt-date').value;
  const bearingClass = isNew ? document.getElementById('job-class').value : '';

  if (!isNew) {
    const prevJobs = state.ctrbs.filter(c => (c.ctrbId || '').trim() === ctrbId.trim() || (c.ctrbNo || '').trim() === ctrbId.trim());
    if (prevJobs.length > 0) {
      prevJobs.sort((a, b) => (a.jobNo || 1) - (b.jobNo || 1));
      const lastJob = prevJobs[prevJobs.length - 1];
      const lastDate = lastJob.dismantleDate || lastJob.receiptDate || 'N/A';
      const confirmNext = confirm(`This CTRB previously came for overhauling on ${lastDate} (Job ${lastJob.jobNo}).\n\nDo you want to create Job ${jobNo} for another overhaul visit?`);
      if (!confirmNext) {
        if (btn) btn.disabled = false;
        return;
      }
    }
  }

  // Atomic/double submission checks
  const duplicateJob = state.ctrbs.find(c => 
    ((c.ctrbId || '').trim() === ctrbId.trim() || (c.ctrbNo || '').trim() === ctrbId.trim()) && c.jobNo === jobNo
  );
  if (duplicateJob) {
    showToast('This job number has already been registered.', 'danger');
    if (btn) btn.disabled = false;
    return;
  }

  if (getActiveJob(ctrbId)) {
    showToast('This CTRB already has an active job underway.', 'danger');
    if (btn) btn.disabled = false;
    return;
  }

  const make = document.getElementById('lifecycle-ctrb-make').value;
  const mfgMonth = document.getElementById('lifecycle-mfg-month').value;
  const mfgYear = document.getElementById('lifecycle-mfg-year').value;
  const serialNo = document.getElementById('lifecycle-ctrb-serial').value.trim();

  // Age in months calculation
  const mYear = parseInt(mfgYear, 10);
  const mMonth = parseInt(mfgMonth, 10);
  const today = new Date();
  const regYear = today.getFullYear();
  const regMonth = today.getMonth() + 1;

  if (mYear > regYear || (mYear === regYear && mMonth > regMonth)) {
    showToast("Manufacturing date cannot exceed today's date.", "danger");
    if (btn) btn.disabled = false;
    return;
  }

  const rDateVal = new Date(receiptDate);
  const rYear = rDateVal.getFullYear();
  const rMonth = rDateVal.getMonth() + 1;
  const ageMonths = (rYear - mYear) * 12 + (rMonth - mMonth);

  const mm = mfgMonth.toString().padStart(2, '0');
  const yy = mfgYear.toString().slice(-2);
  const legacyNo = `${mm}-${yy}-${serialNo}`;

  let finalClass = bearingClass;

  if (!isNew) {
    const masterRecord = state.ctrbLogs.find(log => (log.ctrbId || '').trim() === ctrbId.trim() || (log.ctrbNo || '').trim() === ctrbId.trim());
    if (masterRecord && masterRecord.status === 'permanently_rejected') {
      showToast('This CTRB is permanently scrapped/rejected and cannot receive new overhaul jobs.', 'danger');
      if (btn) btn.disabled = false;
      return;
    }
    finalClass = masterRecord ? (masterRecord.ctrbClass || 'E') : 'E';
  }

  const newJob = {
    jobId: `${ctrbId}/JOB-${jobNo}`,
    jobNo: jobNo,
    ctrbId: ctrbId,
    ctrbNo: legacyNo,
    make: make,
    ctrbClass: finalClass,
    dismantleDate: receiptDate,
    mfgMonth: mMonth,
    mfgYear: mYear,
    ageMonths: ageMonths,
    status: 'dismantled',
    dismantleRemarks: `Overhaul Visit #${jobNo}`,
    dismantleWorkerId: JSON.parse(localStorage.getItem('ctrb_tracker_session') || '{}').username || 'REG-WORKER',
    createdTimestamp: Date.now(),
    purpose: purpose,
    
    visualWorkerId: null,
    dimensionWorkerId: null,
    mountingWorkerId: null,
    visualDetails: null,
    sheetDetails: null,
    signatures: null,
    mountingDetails: null
  };

  const payload = {
    ctrbId,
    jobNo,
    isNew,
    purpose,
    receiptDate,
    bearingClass: finalClass,
    make,
    mfgMonth: mMonth,
    mfgYear: mYear,
    serialNo,
    ageMonths
  };

  apiJson('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  .then(() => {
    if (isNew && !state.ctrbLogs.some(l => l.ctrbId === ctrbId)) {
      const newMaster = {
        ctrbId: ctrbId,
        ctrbNo: legacyNo,
        make: make,
        mfgMonth: mMonth,
        mfgYear: mYear,
        serialNo: serialNo,
        ctrbClass: finalClass,
        regDate: receiptDate,
        status: 'active'
      };
      state.ctrbLogs.push(newMaster);
    }
    state.ctrbs.push(newJob);
    saveToStorage();

    playBeep(true);
    triggerVibration();
    showToast(`Successfully registered ${ctrbId} / JOB ${jobNo}!`, 'success');

    // Clear form
    document.getElementById('lifecycle-ctrb-make').value = '';
    document.getElementById('lifecycle-mfg-month').value = '';
    document.getElementById('lifecycle-mfg-year').value = '';
    document.getElementById('lifecycle-ctrb-serial').value = '';
    document.getElementById('lifecycle-state-panel').style.display = 'none';

    document.querySelectorAll('.logo-btn').forEach(b => {
      b.style.borderColor = 'var(--border-color)';
      b.style.background = 'rgba(255,255,255,0.02)';
    });

    const searchInput = document.getElementById('search-lifecycle-input');
    if (searchInput) {
      searchInput.value = ctrbId;
      searchLifecycle();
    }
    if (btn) btn.disabled = false;
  })
  .catch(err => {
    console.error(err);
    showToast('Failed to register CTRB. Server may be offline.', 'danger');
    if (btn) btn.disabled = false;
  });
}

function initLifecycleForm() {
  // Logo Grid Buttons
  document.querySelectorAll('.logo-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.logo-btn').forEach(b => {
        b.style.borderColor = 'var(--border-color)';
        b.style.background = 'rgba(255,255,255,0.02)';
      });
      btn.style.borderColor = 'var(--accent-color)';
      btn.style.background = 'rgba(0, 188, 212, 0.08)';

      const makeVal = btn.getAttribute('data-make');
      const makeInput = document.getElementById('lifecycle-ctrb-make');
      if (makeInput) {
        makeInput.value = makeVal;
        makeInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  });

  const btnCheck = document.getElementById('btn-check-ctrb');
  if (btnCheck) {
    btnCheck.addEventListener('click', checkCtrbStatus);
    btnCheck.disabled = true; // Disabled by default
  }

  const btnSearch = document.getElementById('btn-search-lifecycle');
  if (btnSearch) {
    btnSearch.addEventListener('click', searchLifecycle);
  }

  // Bind change/input listeners to registration inputs for real-time ID generation
  const regInputs = [
    'lifecycle-ctrb-make',
    'lifecycle-mfg-month',
    'lifecycle-mfg-year',
    'lifecycle-ctrb-serial'
  ];
  regInputs.forEach(id => {
    const input = document.getElementById(id);
    if (input) {
      input.addEventListener('change', generateCTRBId);
      input.addEventListener('input', generateCTRBId);
    }
  });

  // Run initial generation to show default placeholders
  generateCTRBId();
}

function searchLifecycle() {
  const searchInput = document.getElementById('search-lifecycle-input');
  if (!searchInput) return;
  performUnifiedSearch(searchInput.value, 'lifecycle-timeline-container');
}

// ==========================================
// BAKER MACHINE WEBSOCKET INTEGRATION
// ==========================================
let bakerSocket = null;

function flashField(elementId) {
  const el = document.getElementById(elementId);
  if (el) {
    el.classList.remove('baker-flash');
    void el.offsetWidth; // Trigger reflow to restart animation
    el.classList.add('baker-flash');
    setTimeout(() => el.classList.remove('baker-flash'), 1500);
  }
}

function connectBakerWS(ip) {
  const statusDot = document.getElementById('baker-status-dot');
  const statusText = document.getElementById('baker-status-text');
  const connectBtn = document.getElementById('btn-baker-connect');

  if (bakerSocket) {
    bakerSocket.close();
  }

  statusText.innerText = 'Connecting...';
  if (statusDot) statusDot.style.backgroundColor = 'var(--warning)';

  bakerSocket = new WebSocket(`ws://${ip}:8082`);

  bakerSocket.onopen = () => {
    statusText.innerText = 'Online';
    if (statusDot) statusDot.style.backgroundColor = 'var(--success)';
    if (connectBtn) connectBtn.innerText = 'Disconnect';
    showToast('Connected to Baker Machine PC Server!', 'success');
  };

  bakerSocket.onclose = () => {
    statusText.innerText = 'Offline';
    if (statusDot) statusDot.style.backgroundColor = '#ef4444';
    if (connectBtn) connectBtn.innerText = 'Connect';
    bakerSocket = null;
  };

  bakerSocket.onerror = (err) => {
    console.error('Baker WS Error:', err);
    showToast('Failed to connect to Baker PC WebSocket server.', 'danger');
  };

  bakerSocket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      
      if (data.type === 'baker_measurement') {
        if (data.parameter === 'lateral_play') {
          const valField = document.getElementById('sheet-play-value');
          if (valField) {
            valField.value = data.value;
            validateManualInputs();
            flashField('sheet-play-value');
            showToast(`Baker: Lateral Play set to ${data.value} mm`, 'info');
          }
        } else if (data.parameter === 'grease_weight') {
          const valField = document.getElementById('sheet-grease-value');
          if (valField) {
            valField.value = data.value;
            validateManualInputs();
            flashField('sheet-grease-value');
            showToast(`Baker: Grease Weight set to ${data.value} g`, 'info');
          }
        }
      } else if (data.type === 'mounting_measurement') {
        if (data.side === 'L') {
          const press = document.getElementById('mount-press-l');
          const play = document.getElementById('mount-play-l');
          if (press) { press.value = data.press; flashField('mount-press-l'); }
          if (play) { play.value = data.play; flashField('mount-play-l'); }
        } else if (data.side === 'R') {
          const press = document.getElementById('mount-press-r');
          const play = document.getElementById('mount-play-r');
          if (press) { press.value = data.press; flashField('mount-press-r'); }
          if (play) { play.value = data.play; flashField('mount-play-r'); }
        }
        showToast(`Baker: Received Mounting measurements for side ${data.side}`, 'info');
      }
    } catch (e) {
      console.warn('Malformed Baker WS data:', e);
    }
  };
}

function initBakerWS() {
  const connectBtn = document.getElementById('btn-baker-connect');
  if (connectBtn) {
    connectBtn.addEventListener('click', () => {
      if (bakerSocket) {
        bakerSocket.close();
      } else {
        const ip = prompt('Enter Baker Machine PC IP Address:', 'localhost');
        if (ip) {
          connectBakerWS(ip.trim());
        }
      }
    });
  }
}

// Initialize application
window.addEventListener('DOMContentLoaded', () => {
  checkSession();
  initLifecycleForm();
  initBakerWS();
  initVisualWizardEvents();
  initBakerWizardEvents();
  fetchLogSummaries();

  // Search/Filter dropdown options listeners
  const visInp = document.getElementById('visual-ctrb-search');
  const bakerInp = document.getElementById('baker-ctrb-search');
  const dimInp = document.getElementById('dimension-ctrb-search');
  const leftInp = document.getElementById('mount-left-ctrb-search');
  const rightInp = document.getElementById('mount-right-ctrb-search');

  if (visInp) visInp.addEventListener('input', populateDropdowns);
  if (bakerInp) bakerInp.addEventListener('input', populateDropdowns);
  if (dimInp) dimInp.addEventListener('input', populateDropdowns);
  if (leftInp) leftInp.addEventListener('input', populateDropdowns);
  if (rightInp) rightInp.addEventListener('input', populateDropdowns);

  // Bind change event listeners to dynamic mounting queue selectors
  document.getElementById('mount-ctrb-left')?.addEventListener('change', () => updateMountedCtrbDetails('left'));
  document.getElementById('mount-ctrb-right')?.addEventListener('change', () => updateMountedCtrbDetails('right'));

  // Bind registration form Enter/submit cleanly to checkCtrbStatus()
  const form = document.getElementById('lifecycle-reg-form');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (typeof checkCtrbStatus === 'function') {
        checkCtrbStatus();
      }
    });
  }

  const closeDupModal = () => {
    const modal = document.getElementById('duplicate-modal');
    if (modal) modal.style.display = 'none';
  };
  const btnYes = document.getElementById('btn-duplicate-yes');
  if (btnYes) btnYes.addEventListener('click', closeDupModal);
  const btnNo = document.getElementById('btn-duplicate-no');
  if (btnNo) btnNo.addEventListener('click', closeDupModal);


  const searchInput = document.getElementById('search-lifecycle-input');
  if (searchInput) {
    searchInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        searchLifecycle();
      }
    });
  }

  initLifecycleAutocomplete();
});

function initLifecycleAutocomplete() {
  const searchInput = document.getElementById('search-lifecycle-input');
  const autocompleteContainer = document.getElementById('search-lifecycle-autocomplete');
  if (!searchInput || !autocompleteContainer) return;

  searchInput.addEventListener('input', () => {
    const val = searchInput.value.trim().toLowerCase().replace(/-/g, '');
    if (!val) {
      autocompleteContainer.style.display = 'none';
      return;
    }

    // Aggregate unique CTRBs from both state.ctrbLogs and state.ctrbs
    const allUnique = [];
    const seen = new Set();

    // 1. Process Master Logs (state.ctrbLogs)
    (state.ctrbLogs || []).forEach(m => {
      const mStr = m.mfgMonth ? m.mfgMonth.toString().padStart(2, '0') : (m.ctrbNo ? m.ctrbNo.split('-')[0] : '');
      const yStr = m.mfgYear ? m.mfgYear.toString().slice(-2) : (m.ctrbNo ? m.ctrbNo.split('-')[1] : '');
      const sStr = m.serialNo || (m.ctrbNo ? m.ctrbNo.split('-')[2] : '');
      const makeCode = getCtrbMakeCode(m.make);
      const ctrbId = m.ctrbId || `${makeCode}-${mStr}${yStr}-${sStr}`;
      
      const key = ctrbId.toLowerCase().replace(/-/g, '');
      if (key && !seen.has(key)) {
        seen.add(key);
        allUnique.push({
          ctrbId: ctrbId,
          ctrbNo: m.ctrbNo || `${mStr}-${yStr}-${sStr}`,
          make: m.make || '',
          ctrbClass: m.ctrbClass || 'E',
          status: m.status || 'active',
          serialNo: sStr
        });
      }
    });

    // 2. Process Jobs (state.ctrbs)
    (state.ctrbs || []).forEach(j => {
      const mStr = j.mfgMonth ? j.mfgMonth.toString().padStart(2, '0') : (j.ctrbNo ? j.ctrbNo.split('-')[0] : '');
      const yStr = j.mfgYear ? j.mfgYear.toString().slice(-2) : (j.ctrbNo ? j.ctrbNo.split('-')[1] : '');
      const sStr = j.serialNo || (j.ctrbNo ? j.ctrbNo.split('-')[2] : '');
      const makeCode = getCtrbMakeCode(j.make);
      const ctrbId = j.ctrbId || `${makeCode}-${mStr}${yStr}-${sStr}`;
      
      const key = ctrbId.toLowerCase().replace(/-/g, '');
      if (key && !seen.has(key)) {
        seen.add(key);
        allUnique.push({
          ctrbId: ctrbId,
          ctrbNo: j.ctrbNo || `${mStr}-${yStr}-${sStr}`,
          make: j.make || '',
          ctrbClass: j.ctrbClass || 'E',
          status: j.status === 'visual_rejected' || j.status === 'baker_rejected' ? 'permanently_rejected' : 'active',
          serialNo: sStr
        });
      }
    });

    // Filter matches by substring
    const matches = allUnique.filter(log => {
      const idNorm = (log.ctrbId || '').toLowerCase().replace(/-/g, '');
      const noNorm = (log.ctrbNo || '').toLowerCase().replace(/-/g, '');
      const serialNorm = (log.serialNo || '').toLowerCase().replace(/-/g, '');
      return idNorm.includes(val) || noNorm.includes(val) || serialNorm.includes(val);
    });

    if (matches.length === 0) {
      autocompleteContainer.innerHTML = `
        <div style="padding: 8px 12px; color: var(--text-secondary); font-size: 0.85rem; opacity: 0.6;">No matching CTRBs found</div>
      `;
      autocompleteContainer.style.display = 'block';
      return;
    }

    let html = '';
    matches.slice(0, 10).forEach(m => {
      const statusText = m.status === 'permanently_rejected' || m.status === 'Rejected' ? '⛔ Scrapped' : 'Active';
      html += `
        <div class="autocomplete-item" data-ctrb-id="${m.ctrbId}" style="padding: 10px 12px; cursor: pointer; border-bottom: 1px solid rgba(255,255,255,0.02); font-size: 0.85rem; color: var(--text-secondary); transition: background 0.15s ease; display: flex; justify-content: space-between; align-items: center;">
          <div>
            <strong style="color: var(--text-primary);">${m.ctrbId}</strong>
            <span style="margin-left: 8px; font-size: 0.78rem;">(Make: ${m.make} | Class ${m.ctrbClass || 'E'})</span>
          </div>
          <span style="font-size: 0.75rem; color: ${m.status === 'permanently_rejected' || m.status === 'Rejected' ? 'var(--danger)' : 'var(--success)'};">${statusText}</span>
        </div>
      `;
    });

    autocompleteContainer.innerHTML = html;
    autocompleteContainer.style.display = 'block';

    // Add click and hover listeners to items
    autocompleteContainer.querySelectorAll('.autocomplete-item').forEach(item => {
      item.addEventListener('click', () => {
        const ctrbId = item.getAttribute('data-ctrb-id');
        searchInput.value = ctrbId;
        autocompleteContainer.style.display = 'none';
        performUnifiedSearch(ctrbId, 'lifecycle-timeline-container');
      });
      item.addEventListener('mouseenter', () => {
        item.style.background = 'rgba(255,255,255,0.05)';
      });
      item.addEventListener('mouseleave', () => {
        item.style.background = 'transparent';
      });
    });
  });

  // Hide autocomplete when clicking outside
  document.addEventListener('click', (e) => {
    if (e.target !== searchInput && e.target !== autocompleteContainer && !autocompleteContainer.contains(e.target)) {
      autocompleteContainer.style.display = 'none';
    }
  });

  // Show suggestions again on focus if input has value
  searchInput.addEventListener('focus', () => {
    if (searchInput.value.trim()) {
      searchInput.dispatchEvent(new Event('input'));
    }
  });
}

// ==========================================
// OVERDUE QUEUE MONITORING & POPUP ALERTS
// ==========================================
let overdueAlertShown = false;

function checkOverdueCTRBs() {
  // Never interrupt log-only Super Admin (Higher Authority) with shop-floor overdue popups
  try {
    const sess = JSON.parse(localStorage.getItem('ctrb_tracker_session') || 'null');
    if (sess && sess.role === 'super_admin') {
      const m = document.getElementById('overdue-alert-modal');
      if (m) m.style.display = 'none';
      return;
    }
  } catch (_) {}

  const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
  const overdueJobs = state.ctrbs.filter(c => 
    ['dismantled', 'visual_passed', 'baker_passed', 'dimension_passed'].includes(c.status) &&
    (Date.now() - (c.createdTimestamp || 0) > threeDaysMs)
  );

  // Update Tally badge
  const badge = document.getElementById('badge-overdue-count');
  if (badge) {
    badge.innerText = `${overdueJobs.length} Alerts`;
  }

  // Update Summary Panel
  const container = document.getElementById('overdue-summary-container');
  if (container) {
    if (overdueJobs.length === 0) {
      container.innerHTML = `
        <div class="info-box" style="margin:0;">
          All active CTRBs are progressing on schedule. No overdue items.
        </div>
      `;
    } else {
      container.innerHTML = overdueJobs.map(c => {
        const days = ((Date.now() - c.createdTimestamp) / (24 * 60 * 60 * 1000)).toFixed(1);
        return `
          <div style="background-color:rgba(239,68,68,0.05); border: 1px solid rgba(239,68,68,0.2); border-radius:6px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
            <div>
              <span style="font-weight:700; font-size:0.9rem; color:#f87171;">⚠️ CTRB Serial: ${c.ctrbNo.split('-')[2] || c.ctrbNo} (ID: ${c.ctrbId})</span>
              <p style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">Make: ${c.make} • Current Phase: <span class="badge badge-warning">${c.status.toUpperCase()}</span> • Overdue: <strong>${days} Days</strong></p>
            </div>
            <button class="btn btn-danger btn-sm" style="padding:4px 8px; font-size:0.75rem;" onclick="goToCTRBOverhaulPhase('${c.status}', '${c.jobId || c.ctrbNo}')">Overhaul</button>
          </div>
        `;
      }).join('');
    }
  }

  // Pop modal alert ONCE per session load if overdue items exist
  if (overdueJobs.length > 0 && !overdueAlertShown) {
    overdueAlertShown = true;
    const modal = document.getElementById('overdue-alert-modal');
    const modalList = document.getElementById('overdue-modal-list');
    if (modal && modalList) {
      modalList.innerHTML = overdueJobs.map(c => {
        const days = ((Date.now() - c.createdTimestamp) / (24 * 60 * 60 * 1000)).toFixed(1);
        return `
          <div style="background: rgba(255,255,255,0.03); border: 1px solid var(--border-color); padding: 8px 12px; border-radius: 6px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
            <span>Serial: <strong>${c.ctrbNo.split('-')[2] || c.ctrbNo}</strong> (${c.make})</span>
            <span style="color: var(--danger); font-weight: 700;">In Queue: ${days} days</span>
          </div>
        `;
      }).join('');
      modal.style.display = 'flex';
      safeCreateIcons();
    }
  }
}

function closeOverdueAlertModal() {
  const modal = document.getElementById('overdue-alert-modal');
  if (modal) modal.style.display = 'none';
}

function goToCTRBOverhaulPhase(phase, ctrbNo) {
  closeOverdueAlertModal();
  let targetSection = 'ctrb-lifecycle';
  let selectId = 'lifecycle-ctrb-select';
  if (phase === 'dismantled') {
    targetSection = 'module-2a';
    selectId = 'visual-ctrb-select';
  } else if (phase === 'visual_passed') {
    targetSection = 'baker';
    selectId = 'baker-ctrb-select';
  } else if (phase === 'baker_passed') {
    targetSection = 'dimensions';
    selectId = 'dimension-ctrb-select';
  } else if (phase === 'dimension_passed') {
    targetSection = 'mounting';
    selectId = 'mount-ctrb-left';
  }

  const navItem = document.querySelector(`.nav-menu .nav-item[data-section="${targetSection}"]`);
  if (navItem) {
    navItem.click();
    setTimeout(() => {
      setToggleValue(selectId, ctrbNo);
    }, 200);
  }
}

// ==========================================
// DASHBOARD CLICKABLE KPI REPORTS
// ==========================================
function showDashboardKPIReport(kpiName) {
  const modal = document.getElementById('kpi-report-modal');
  const titleText = document.getElementById('kpi-report-title-text');
  const reportBody = document.getElementById('kpi-report-body');
  if (!modal || !titleText || !reportBody) return;

  modal.style.display = 'flex';
  let title = '';
  let html = '';

  if (kpiName === 'in_shop') {
    title = 'In Shop Pipeline Report';
    const activeJobs = state.ctrbs.filter(c => ['dismantled', 'visual_passed', 'baker_passed', 'dimension_passed'].includes(c.status));
    if (activeJobs.length === 0) {
      html = '<p style="text-align:center; color:var(--text-secondary);">No overhaul jobs currently in pipeline.</p>';
    } else {
      html = `
        <div class="table-container">
          <table>
            <thead>
              <tr>
                <th>Job ID</th>
                <th>Make</th>
                <th>Class</th>
                <th>Age</th>
                <th>Current Phase</th>
                <th>Dismantle Date</th>
              </tr>
            </thead>
            <tbody>
              ${activeJobs.map(c => `
                <tr>
                  <td><strong>${c.jobId}</strong></td>
                  <td>${c.make}</td>
                  <td>Class ${c.ctrbClass}</td>
                  <td>${formatAge(c.ageMonths)}</td>
                  <td><span class="badge badge-info">${c.status.toUpperCase()}</span></td>
                  <td>${c.dismantleDate || '-'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }
  } else if (kpiName === 'mounted') {
    title = 'Fully Mounted CTRB Report';
    const mountedJobs = state.ctrbs.filter(c => c.status === 'mounted');
    if (mountedJobs.length === 0) {
      html = '<p style="text-align:center; color:var(--text-secondary);">No CTRBs currently fully mounted.</p>';
    } else {
      html = `
        <div class="table-container">
          <table>
            <thead>
              <tr>
                <th>Job ID</th>
                <th>Make</th>
                <th>Class</th>
                <th>Dismantle Date</th>
                <th>Age</th>
                <th>Mount Details</th>
              </tr>
            </thead>
            <tbody>
              ${mountedJobs.map(c => {
                const md = c.mountingDetails || {};
                return `
                  <tr>
                    <td><strong>${c.jobId}</strong></td>
                    <td>${c.make}</td>
                    <td>Class ${c.ctrbClass}</td>
                    <td>${c.dismantleDate || '-'}</td>
                    <td>${formatAge(c.ageMonths)}</td>
                    <td>Wheel: ${md.wheelNo || '-'} (Axle: ${md.axleNo || '-'})</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    }
  } else if (kpiName === 'rejections') {
    title = 'Parts Rejected Report';
    const rejections = state.rejections;
    if (rejections.length === 0) {
      html = '<p style="text-align:center; color:var(--text-secondary);">No rejections logged yet.</p>';
    } else {
      html = `
        <div class="table-container">
          <table>
            <thead>
              <tr>
                <th>Rejection Date</th>
                <th>CTRB No.</th>
                <th>Make</th>
                <th>Component</th>
                <th>Phase Scrapped</th>
                <th>Defect</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              ${rejections.map(r => `
                <tr>
                  <td>${r.date || '-'}</td>
                  <td><strong>${r.ctrbNo || '-'}</strong></td>
                  <td>${r.make || '-'}</td>
                  <td>${r.component || '-'}</td>
                  <td><span class="badge badge-danger">${r.phase || '-'}</span></td>
                  <td>${r.defectReason || r.defect || '-'}</td>
                  <td>${(r.componentSource || 'UNKNOWN').toUpperCase()}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }
  } else if (kpiName === 'age_warnings') {
    title = 'Age Warnings (>10 Years)';
    const ageWarnings = state.ctrbs.filter(c => ['dismantled', 'visual_passed', 'dimension_passed'].includes(c.status) && c.ageMonths > 120);
    if (ageWarnings.length === 0) {
      html = '<p style="text-align:center; color:var(--text-secondary);">No over-age bearings in pipeline.</p>';
    } else {
      html = `
        <div class="table-container">
          <table>
            <thead>
              <tr>
                <th>Job ID</th>
                <th>Make</th>
                <th>Mfg Month/Year</th>
                <th>Age (Months)</th>
                <th>Age (Years)</th>
                <th>Current Phase</th>
              </tr>
            </thead>
            <tbody>
              ${ageWarnings.map(c => `
                <tr style="background: rgba(239, 68, 68, 0.03);">
                  <td><strong>${c.jobId}</strong></td>
                  <td>${c.make}</td>
                  <td>${String(c.mfgMonth).padStart(2,'0')}/${c.mfgYear}</td>
                  <td style="color: var(--danger); font-weight:700;">${c.ageMonths} months</td>
                  <td style="color: var(--danger); font-weight:700;">${(c.ageMonths / 12).toFixed(1)} years</td>
                  <td><span class="badge badge-warning">${c.status.toUpperCase()}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }
  }

  titleText.innerText = title;
  reportBody.innerHTML = html;
  safeCreateIcons();
}

function closeKPIReportModal() {
  const modal = document.getElementById('kpi-report-modal');
  if (modal) modal.style.display = 'none';
}

// ==========================================
// CTRB DELETION & ADMIN APPROVAL FLOW
// ==========================================
let pendingDeleteCtrbId = '';

function handleDeleteCtrbClick(ctrbId) {
  const sessionStr = localStorage.getItem('ctrb_tracker_session');
  if (!sessionStr) return;
  const session = JSON.parse(sessionStr);

  if (session.role === 'admin') {
    const confirmDelete = confirm(`[ADMIN CONFIRMATION] Are you sure you want to permanently delete CTRB ${ctrbId}? This will remove the master record, all its overhaul jobs, and all rejections. This action is irreversible.`);
    if (confirmDelete) {
      deleteCtrb(ctrbId);
    }
  } else {
    pendingDeleteCtrbId = ctrbId;
    const modal = document.getElementById('delete-request-modal');
    const label = document.getElementById('delete-request-ctrb-id');
    const reasonText = document.getElementById('delete-request-reason');
    if (modal && label && reasonText) {
      label.innerText = ctrbId;
      reasonText.value = '';
      modal.style.display = 'flex';
      safeCreateIcons();
    }
  }
}

function closeDeleteRequestModal() {
  const modal = document.getElementById('delete-request-modal');
  if (modal) modal.style.display = 'none';
  pendingDeleteCtrbId = '';
}

function submitDeleteRequest() {
  const reasonText = document.getElementById('delete-request-reason');
  const reason = reasonText ? reasonText.value.trim() : '';
  if (!reason) {
    showToast('Please provide a reason for deletion.', 'warning');
    return;
  }

  const sessionStr = localStorage.getItem('ctrb_tracker_session');
  if (!sessionStr) return;
  const session = JSON.parse(sessionStr);

  const reqObj = {
    id: 'delreq-' + Date.now(),
    ctrbId: pendingDeleteCtrbId,
    requestedBy: session.username,
    role: session.role,
    reason: reason,
    timestamp: Date.now(),
    status: 'pending'
  };

  fetch('/api/delete-requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reqObj)
  })
  .then(res => res.json())
  .then(data => {
    if (data.success) {
      showToast('Deletion request submitted to Admin for approval.', 'success');
      closeDeleteRequestModal();
    } else {
      showToast('Failed to submit deletion request.', 'danger');
    }
  })
  .catch(err => {
    console.error('Error submitting delete request:', err);
    showToast('Failed to connect to server.', 'danger');
  });
}

function deleteCtrb(ctrbId) {
  fetch(`/api/ctrbs/${encodeURIComponent(ctrbId)}`, {
    method: 'DELETE'
  })
  .then(res => res.json())
  .then(data => {
    if (data.success) {
      showToast(`CTRB ${ctrbId} deleted successfully.`, 'success');
      state.ctrbs = state.ctrbs.filter(c => c.ctrbId !== ctrbId && c.ctrbNo !== ctrbId);
      state.ctrbLogs = state.ctrbLogs.filter(c => c.ctrbId !== ctrbId && c.ctrbNo !== ctrbId);
      state.rejections = state.rejections.filter(r => r.ctrbId !== ctrbId && r.ctrbNo !== ctrbId);
      
      saveToStorage();
      updateDashboardMetrics();
      renderQueues();
      populateDropdowns();
      renderDailyTally();
      
      const timelineContainer = document.getElementById('lifecycle-timeline-container');
      if (timelineContainer) {
        timelineContainer.innerHTML = `
          <div class="info-box" style="text-align: center; color: var(--text-secondary); margin: 0;">
            Enter a CTRB Number above to display its complete lifecycle chronology logs.
          </div>
        `;
      }
    } else {
      showToast('Failed to delete CTRB.', 'danger');
    }
  })
  .catch(err => {
    console.error('Error deleting CTRB:', err);
    showToast('Failed to connect to backend for deletion.', 'danger');
  });
}

function loadPendingDeleteRequests() {
  const deletionsCard = document.getElementById('admin-pending-deletions-card');
  const sessionStr = localStorage.getItem('ctrb_tracker_session');
  if (!sessionStr) return;
  const session = JSON.parse(sessionStr);

  if (session.role !== 'admin' || !deletionsCard) return;

  fetch('/api/delete-requests')
  .then(res => res.json())
  .then(requests => {
    const badge = document.getElementById('badge-pending-deletions-count');
    if (badge) badge.innerText = `${requests.length} Pending`;

    const container = document.getElementById('pending-deletions-container');
    if (!container) return;

    if (requests.length === 0) {
      container.innerHTML = '<p style="padding:10px 0; text-align:center; color:var(--text-secondary);">No pending deletion approval requests.</p>';
    } else {
      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th>Requested By</th>
              <th>CTRB ID</th>
              <th>Reason for Deletion</th>
              <th>Request Time</th>
              <th style="text-align:center;">Action</th>
            </tr>
          </thead>
          <tbody>
            ${requests.map(r => `
              <tr>
                <td><strong>${r.requestedBy}</strong> (${r.role})</td>
                <td><strong style="color:var(--accent-color);">${r.ctrbId}</strong></td>
                <td>${r.reason}</td>
                <td>${new Date(r.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}, ${new Date(r.timestamp).toLocaleDateString()}</td>
                <td style="text-align:center;">
                  <div style="display:flex; gap:6px; justify-content:center; align-items:center;">
                    <button class="btn btn-success btn-sm" onclick="approveDeleteRequest('${r.id}', '${r.ctrbId}')" style="padding:4px 8px; font-size:0.7rem; height:26px;">Approve</button>
                    <button class="btn btn-secondary btn-sm" onclick="rejectDeleteRequest('${r.id}')" style="padding:4px 8px; font-size:0.7rem; height:26px;">Reject</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
      safeCreateIcons();
    }
  })
  .catch(err => console.log('Error fetching pending deletion requests:', err));
}

function approveDeleteRequest(requestId, ctrbId) {
  const confirmApprove = confirm(`Approve deletion of CTRB ${ctrbId}? This will execute the permanent delete operation.`);
  if (!confirmApprove) return;

  apiJson(`/api/ctrbs/${encodeURIComponent(ctrbId)}`, { method: 'DELETE' })
  .then(data => {
    if (!data || !data.success) throw new Error('Failed to delete CTRB during approval.');
    return apiJson('/api/delete-requests/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: requestId, status: 'approved' })
    });
  })
  .then(() => {
    showToast(`Deletion request approved. CTRB ${ctrbId} has been deleted.`, 'success');
    
    state.ctrbs = state.ctrbs.filter(c => c.ctrbId !== ctrbId && c.ctrbNo !== ctrbId);
    state.ctrbLogs = state.ctrbLogs.filter(c => c.ctrbId !== ctrbId && c.ctrbNo !== ctrbId);
    state.rejections = state.rejections.filter(r => r.ctrbId !== ctrbId && r.ctrbNo !== ctrbId);
    
    saveToStorage();
    updateDashboardMetrics();
    renderQueues();
    populateDropdowns();
    renderDailyTally();
    loadPendingDeleteRequests();
  })
  .catch(err => {
    console.error('Error approving delete request:', err);
    showToast(`Failed to approve deletion: ${err.message}`, 'danger');
  });
}

function rejectDeleteRequest(requestId) {
  const confirmReject = confirm(`Reject this deletion request?`);
  if (!confirmReject) return;

  apiJson('/api/delete-requests/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: requestId, status: 'rejected' })
  })
  .then(data => {
    if (data && data.success) {
      showToast('Deletion request rejected.', 'info');
      loadPendingDeleteRequests();
    } else {
      showToast('Failed to reject deletion request.', 'danger');
    }
  })
  .catch(err => {
    console.error('Error rejecting delete request:', err);
    showToast(`Failed to reject deletion request: ${err.message}`, 'danger');
  });
}

function requestDuplicateJobApproval(ctrbId) {
  const reason = prompt("Enter remarks/reason for requesting another overhaul job for this active CTRB:", "");
  if (reason === null) return;
  if (!reason.trim()) {
    showToast("Reason/remarks are required to submit request.", "warning");
    return;
  }

  // Get next job number by checking logs and active jobs count
  const prevJobs = state.ctrbs.filter(c => (c.ctrbId || '').trim() === ctrbId.trim() || (c.ctrbNo || '').trim() === ctrbId.trim());
  const nextJobNo = prevJobs.length > 0 ? (prevJobs[prevJobs.length - 1].jobNo || 1) + 1 : 2;

  const make = document.getElementById('lifecycle-ctrb-make').value;
  const mfgMonth = document.getElementById('lifecycle-mfg-month').value;
  const mfgYear = document.getElementById('lifecycle-mfg-year').value;
  const serialNo = document.getElementById('lifecycle-ctrb-serial').value.trim();
  const receiptDate = document.getElementById('job-receipt-date')?.value || new Date().toISOString().split('T')[0];

  const mYear = parseInt(mfgYear, 10);
  const mMonth = parseInt(mfgMonth, 10);
  const rDateVal = new Date(receiptDate);
  const rYear = rDateVal.getFullYear();
  const rMonth = rDateVal.getMonth() + 1;
  const ageMonths = (rYear - mYear) * 12 + (rMonth - mMonth);

  const mm = mfgMonth.toString().padStart(2, '0');
  const yy = mfgYear.toString().slice(-2);
  const legacyNo = `${mm}-${yy}-${serialNo}`;

  const payload = {
    ctrbId,
    ctrbNo: legacyNo,
    make,
    mfgMonth: mMonth,
    mfgYear: mYear,
    serialNo,
    ageMonths,
    receiptDate,
    purpose: 'Duplicate Job Overhaul Request'
  };

  const session = JSON.parse(localStorage.getItem('ctrb_tracker_session') || '{}');
  const requestId = 'req_' + Date.now();

  const requestPayload = {
    id: requestId,
    ctrbId,
    jobNo: nextJobNo,
    payload,
    requestedBy: session.username || 'REG-WORKER',
    role: session.role || 'operator',
    reason,
    timestamp: Date.now(),
    status: 'pending'
  };

  apiJson('/api/duplicate-job-requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestPayload)
  })
  .then(data => {
    if (!data || !data.success) throw new Error((data && data.error) || 'Request rejected by server');
    showToast(`Request submitted to Admin for Job ${nextJobNo} creation.`, 'success');
    if (session.role === 'admin') {
      loadPendingDuplicateRequests();
    }
  })
  .catch(err => {
    console.error('Error submitting request:', err);
    showToast(`Failed to submit request: ${err.message}`, 'danger');
  });
}
window.requestDuplicateJobApproval = requestDuplicateJobApproval;

function loadPendingDuplicateRequests() {
  const duplicatesCard = document.getElementById('admin-pending-duplicates-card');
  const sessionStr = localStorage.getItem('ctrb_tracker_session');
  if (!sessionStr) return;
  const session = JSON.parse(sessionStr);

  if (session.role !== 'admin' || !duplicatesCard) return;

  fetch('/api/duplicate-job-requests')
  .then(res => res.json())
  .then(requests => {
    const badge = document.getElementById('badge-pending-duplicates-count');
    if (badge) badge.innerText = `${requests.length} Pending`;

    const container = document.getElementById('pending-duplicates-container');
    if (!container) return;

    if (requests.length === 0) {
      container.innerHTML = '<p style="padding:10px 0; text-align:center; color:var(--text-secondary);">No pending duplicate job creation requests.</p>';
    } else {
      container.innerHTML = `
        <table>
          <thead>
            <tr>
              <th>Requested By</th>
              <th>CTRB ID</th>
              <th>Job No</th>
              <th>Reason / Remarks</th>
              <th>Request Time</th>
              <th style="text-align:center;">Action</th>
            </tr>
          </thead>
          <tbody>
            ${requests.map(r => `
              <tr>
                <td><strong>${r.requestedBy}</strong> (${r.role})</td>
                <td><strong style="color:var(--accent-color);">${r.ctrbId}</strong></td>
                <td>Job ${r.jobNo}</td>
                <td>${r.reason}</td>
                <td>${new Date(r.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}, ${new Date(r.timestamp).toLocaleDateString()}</td>
                <td style="text-align:center;">
                  <div style="display:flex; gap:6px; justify-content:center; align-items:center;">
                    <button class="btn btn-success btn-sm" onclick="approveDuplicateRequest('${r.id}', '${r.ctrbId}')" style="padding:4px 8px; font-size:0.7rem; height:26px;">Approve</button>
                    <button class="btn btn-secondary btn-sm" onclick="rejectDuplicateRequest('${r.id}')" style="padding:4px 8px; font-size:0.7rem; height:26px;">Reject</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
      safeCreateIcons();
    }
  })
  .catch(err => console.log('Error fetching pending duplicate requests:', err));
}
window.loadPendingDuplicateRequests = loadPendingDuplicateRequests;

function approveDuplicateRequest(requestId, ctrbId) {
  const confirmApprove = confirm(`Approve creation of next job for CTRB ${ctrbId}?`);
  if (!confirmApprove) return;

  apiJson('/api/duplicate-job-requests/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: requestId })
  })
  .then(data => {
    if (!data || !data.success) throw new Error((data && data.error) || 'Failed to approve request.');
    showToast(`Duplicate job request approved. New job ${data.jobId || ''} created.`, 'success');
    return apiJson('/api/state');
  })
  .then(syncData => {
    if (syncData && syncData.ctrbs) {
      state = syncData;
      localStorage.setItem('ctrb_tracker_ctrbs', JSON.stringify(state.ctrbs));
      localStorage.setItem('ctrb_tracker_mounts', JSON.stringify(state.mounts));
      localStorage.setItem('ctrb_tracker_rejections', JSON.stringify(state.rejections));
      localStorage.setItem('ctrb_tracker_ctrb_logs', JSON.stringify(state.ctrbLogs));
      localStorage.setItem('ctrb_tracker_baker_measurements', JSON.stringify(state.bakerMeasurements || []));
      localStorage.setItem('ctrb_tracker_bulk_inventory_logs', JSON.stringify(state.bulkInventoryLogs || []));
      localStorage.setItem('ctrb_tracker_cone_inspection_logs', JSON.stringify(state.coneInspectionLogs || []));
      
      updateDashboardMetrics();
      renderQueues();
      populateDropdowns();
      renderDailyTally();
      renderCharts();
      updateBulkCountersUI();
      updateConePipelineUI();
      loadPendingDuplicateRequests();
    }
  })
  .catch(err => {
    console.error('Error approving request:', err);
    showToast(`Failed to approve duplicate request: ${err.message}`, 'danger');
  });
}
window.approveDuplicateRequest = approveDuplicateRequest;

function rejectDuplicateRequest(requestId) {
  const confirmReject = confirm(`Reject this duplicate job creation request?`);
  if (!confirmReject) return;

  fetch('/api/duplicate-job-requests/reject', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: requestId })
  })
  .then(res => res.json())
  .then(data => {
    if (data.success) {
      showToast('Duplicate job creation request rejected.', 'info');
      loadPendingDuplicateRequests();
    } else {
      showToast('Failed to reject duplicate job creation request.', 'danger');
    }
  })
  .catch(err => {
    console.error('Error rejecting request:', err);
    showToast('Failed to reject request.', 'danger');
  });
}
window.rejectDuplicateRequest = rejectDuplicateRequest;

function handleBakerFileImport(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const data = new Uint8Array(e.target.result);
      const workbook = XLSX.read(data, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[sheetName];

      const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, range: 11 });
      if (!rows || rows.length < 4) {
        showToast('Invalid Baker report file structure.', 'danger');
        return;
      }

      const headers = rows[0];
      const dateIdx = headers.indexOf('Date');
      const makeIdx = headers.indexOf('Make');
      const mmyyIdx = headers.indexOf('MMYY');
      const uniqueNoIdx = headers.indexOf('Unique No.');
      const cupCb1Idx = headers.indexOf('CUP CB-1');
      const cupCb1OvaIdx = headers.indexOf('CUP CB-1 OVA');
      const cupOd1Idx = headers.indexOf('CUP OD-1');
      const cupOd1OvaIdx = headers.indexOf('CUP OD-1 OVA');
      const cupCb2Idx = headers.indexOf('CUP CB-2');
      const cupCb2OvaIdx = headers.indexOf('CUP CB-2 OVA');
      const cupOd2Idx = headers.indexOf('CUP OD-2');
      const cupOd2OvaIdx = headers.indexOf('CUP OD-2 OVA');
      const cone1BoreIdx = headers.indexOf('Cone-1 Bore');
      const cone2BoreIdx = headers.indexOf('Cone-2 Bore');
      const remarksIdx = headers.indexOf('Remarks');

      if (uniqueNoIdx === -1) {
        showToast('Baker Excel report missing critical column "Unique No.".', 'danger');
        return;
      }

      const records = [];
      for (let i = 3; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length === 0) continue;
        const uniqueNo = row[uniqueNoIdx];
        if (!uniqueNo || String(uniqueNo).trim() === '') continue;

        records.push({
          uniqueNo: String(uniqueNo).trim(),
          date: dateIdx !== -1 ? (row[dateIdx] || null) : null,
          make: makeIdx !== -1 ? (row[makeIdx] || null) : null,
          mmyy: mmyyIdx !== -1 ? (row[mmyyIdx] || null) : null,
          cupCb1: cupCb1Idx !== -1 ? (parseFloat(row[cupCb1Idx]) || null) : null,
          cupCb1Ova: cupCb1OvaIdx !== -1 ? (parseFloat(row[cupCb1OvaIdx]) || null) : null,
          cupOd1: cupOd1Idx !== -1 ? (parseFloat(row[cupOd1Idx]) || null) : null,
          cupOd1Ova: cupOd1OvaIdx !== -1 ? (parseFloat(row[cupOd1OvaIdx]) || null) : null,
          cupCb2: cupCb2Idx !== -1 ? (parseFloat(row[cupCb2Idx]) || null) : null,
          cupCb2Ova: cupCb2OvaIdx !== -1 ? (parseFloat(row[cupCb2OvaIdx]) || null) : null,
          cupOd2: cupOd2Idx !== -1 ? (parseFloat(row[cupOd2Idx]) || null) : null,
          cupOd2Ova: cupOd2OvaIdx !== -1 ? (parseFloat(row[cupOd2OvaIdx]) || null) : null,
          cone1Bore: cone1BoreIdx !== -1 ? (parseFloat(row[cone1BoreIdx]) || null) : null,
          cone2Bore: cone2BoreIdx !== -1 ? (parseFloat(row[cone2BoreIdx]) || null) : null,
          remarks: remarksIdx !== -1 ? (row[remarksIdx] || '') : ''
        });
      }

      if (records.length === 0) {
        showToast('No valid measurement records found in report.', 'warning');
        return;
      }

      fetch('/api/baker-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(records)
      })
      .then(res => res.json())
      .then(data => {
        if (data.success) {
          showToast(`Successfully imported ${data.count} Baker measurements!`, 'success');
          event.target.value = '';
          initStorage();
        } else {
          showToast(`Import failed: ${data.error}`, 'danger');
        }
      })
      .catch(err => {
        console.error('Import connection error:', err);
        showToast('Connection failed during report import.', 'danger');
      });

    } catch (err) {
      console.error('SheetJS parse error:', err);
      showToast('Error reading Excel report. Verify format.', 'danger');
    }
  };
  reader.readAsArrayBuffer(file);
}

window.checkOverdueCTRBs = checkOverdueCTRBs;
window.closeOverdueAlertModal = closeOverdueAlertModal;
window.goToCTRBOverhaulPhase = goToCTRBOverhaulPhase;
window.openActiveJob = openActiveJob;
window.showDashboardKPIReport = showDashboardKPIReport;
window.closeKPIReportModal = closeKPIReportModal;
window.handleDeleteCtrbClick = handleDeleteCtrbClick;
window.closeDeleteRequestModal = closeDeleteRequestModal;
window.submitDeleteRequest = submitDeleteRequest;
window.approveDeleteRequest = approveDeleteRequest;
window.rejectDeleteRequest = rejectDeleteRequest;
window.loadPendingDeleteRequests = loadPendingDeleteRequests;
window.handleBakerFileImport = handleBakerFileImport;
window.setCompStatus = setCompStatus;

window.openInspectionSection = function(sectionId) {
  // Ensure the main visual inspection wrapper is visible
  const wrapper = document.getElementById('visual-inspection-wrapper');
  if (wrapper && wrapper.style.display === 'none') {
    wrapper.style.display = 'block';
  }

  // Legacy hub-and-spoke elements were replaced by the direct Phase 2A Cup Inspection layout
  const hub = document.getElementById('phase2-hub');
  const spokeContainer = document.getElementById('phase2-spoke-container');
  if (!hub || !spokeContainer) {
    return;
  }

  if (sectionId === 'hub') {
    spokeContainer.style.display = 'none';
    hub.style.display = 'block';
  } else {
    // Map legacy section IDs or step names to their modern counterparts
    let targetPanelId = sectionId;
    if (sectionId === 'section-cup' || sectionId === 'section-cup-step1') {
      targetPanelId = 'panel-cup';
    } else if (sectionId === 'section-cone' || sectionId === 'section-cone-step2') {
      targetPanelId = 'panel-cone-left';
    } else if (sectionId === 'section-spacer') {
      targetPanelId = 'panel-spacer';
    } else if (sectionId === 'section-endcap') {
      targetPanelId = 'panel-auxiliary';
    } else if (sectionId === 'section-prep') {
      targetPanelId = 'panel-mandatory-renewals';
    }

    hub.style.display = 'none';
    spokeContainer.style.display = 'block';
    
    // Hide all child panels
    const panels = spokeContainer.querySelectorAll('.phase2-panel');
    panels.forEach(p => p.style.display = 'none');

    // Show target panel
    const target = document.getElementById(targetPanelId);
    if (target) {
      target.style.display = 'block';
    } else {
      console.warn(`Spoke panel element with ID ${targetPanelId} not found!`);
    }
  }

  // Snap view to top of page
  window.scrollTo({ top: 0, behavior: 'instant' });

  // Update status badges and summary counts in real-time
  const visualSelectEl = document.getElementById('visual-ctrb-select');
  const ctrbNo = visualSelectEl ? visualSelectEl.value : '';
  if (ctrbNo) {
    savePhase2Draft(ctrbNo);
    updateHubStatusAndSummary(ctrbNo);
  }

  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
};

window.forceRenderSection = function(targetId) {
  window.openInspectionSection(targetId);
};
window.setBakerCupStatus = setBakerCupStatus;
window.setBakerConeStatus = setBakerConeStatus;
window.resetForm = resetForm;

// ============================================================================
// GLOVED-HAND TOUCH-FRIENDLY UI CONTROLLER LOGIC (GLOBAL DELEGATORS)
// ============================================================================

function updateDateTriggerLabels() {
  document.querySelectorAll('.btn-date-trigger[data-input-id]').forEach(btn => {
    const inputId = btn.getAttribute('data-input-id');
    const input = document.getElementById(inputId);
    if (!input || !input.value) return;
    
    // Parse value (YYYY-MM-DD)
    const dateParts = input.value.split('-');
    if (dateParts.length === 3) {
      const year = dateParts[0];
      const month = parseInt(dateParts[1], 10);
      const day = dateParts[2];
      
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthStr = months[month - 1] || '';
      btn.innerText = `📅 ${day}-${monthStr}-${year}`;
    }
  });
}
window.updateDateTriggerLabels = updateDateTriggerLabels;

function syncTogglesFromInputs() {
  document.querySelectorAll('.toggle-grid[data-input-id]').forEach(container => {
    const inputId = container.getAttribute('data-input-id');
    const input = document.getElementById(inputId);
    if (!input) return;
    const value = input.value;
    container.querySelectorAll('.btn-toggle').forEach(btn => {
      if (btn.getAttribute('data-value') === value) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });
  });
  updateDateTriggerLabels();
}
window.syncTogglesFromInputs = syncTogglesFromInputs;

function minimizeVisualSection() {
  window.openInspectionSection('hub');
}
window.minimizeVisualSection = minimizeVisualSection;

// Global Delegator for Toggle Buttons
document.addEventListener('click', function(e) {
  const btn = e.target.closest('.btn-toggle');
  if (!btn) return;
  
  const container = btn.closest('[data-input-id]');
  if (!container) return;
  
  const inputId = container.getAttribute('data-input-id');
  const input = document.getElementById(inputId);
  if (!input) return;

  // Set active button state
  container.querySelectorAll('.btn-toggle').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');

  // Update hidden input value
  input.value = btn.getAttribute('data-value') || '';

  // Trigger change event
  input.dispatchEvent(new Event('change', { bubbles: true }));
});

// Global Delegator for Giant +/- Stepper Buttons
document.addEventListener('click', function(e) {
  const btn = e.target.closest('.btn-stepper');
  if (!btn) return;
  
  const container = btn.closest('.stepper-container');
  if (!container) return;
  
  const input = container.querySelector('input[type="number"]');
  if (!input) return;

  const min = parseFloat(input.getAttribute('min'));
  const max = parseFloat(input.getAttribute('max'));
  
  // Get dynamic step value from data-step attribute, default to +/- 1
  let step = 1;
  if (btn.getAttribute('data-step')) {
    step = parseFloat(btn.getAttribute('data-step'));
  } else {
    step = btn.classList.contains('plus') ? 1 : -1;
  }

  let val = parseFloat(input.value);
  if (isNaN(val)) {
    val = parseFloat(input.getAttribute('min')) || 0;
  }
  val += step;

  // Bound checks
  if (!isNaN(min) && val < min) val = min;
  if (!isNaN(max) && val > max) val = max;

  // Round to step decimal precision
  const stepStr = step.toString();
  const decimals = stepStr.indexOf('.') !== -1 ? (stepStr.split('.')[1] || '').length : 0;
  input.value = val.toFixed(decimals);

  // Trigger input and change events
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
});

// Click delegator for Phase 2 Hub navigation buttons using data-target routing
document.addEventListener('click', function(e) {
  const card = e.target.closest('#visual-nav-hub .nav-card');
  if (!card) return;
  const targetId = card.getAttribute('data-target');
  if (targetId) {
    setVisualTab(targetId);
  }
});

// Automatically trigger toggle syncing when DOM is fully loaded or updated
document.addEventListener('DOMContentLoaded', () => {
  syncTogglesFromInputs();
});
// Hook into original app init or dynamic events
const origInitApp = window.initApp;
window.initApp = function() {
  if (typeof origInitApp === 'function') origInitApp();
  syncTogglesFromInputs();
};

// ============================================================================
// CUSTOM ATM-STYLE ON-SCREEN NUMPAD & VIRTUAL KEYBOARD CONTROLLER
// ============================================================================
let activeNumpadInput = null;

function showVirtualNumpad(inputEl) {
  activeNumpadInput = inputEl;
  const sheet = document.getElementById('virtual-numpad-sheet');
  if (sheet) sheet.classList.add('show');
}
window.showVirtualNumpad = showVirtualNumpad;

function closeVirtualNumpad() {
  const sheet = document.getElementById('virtual-numpad-sheet');
  if (sheet) sheet.classList.remove('show');
  activeNumpadInput = null;
}
window.closeVirtualNumpad = closeVirtualNumpad;

function numpadKeyPress(key) {
  if (!activeNumpadInput) return;
  
  let val = activeNumpadInput.value || '';
  
  if (key === 'backspace') {
    val = val.slice(0, -1);
  } else if (key === 'clear') {
    val = '';
  } else if (key === '.') {
    if (!val.includes('.')) {
      val += '.';
    }
  } else {
    val += key;
  }
  
  activeNumpadInput.value = val;
  activeNumpadInput.dispatchEvent(new Event('input', { bubbles: true }));
  activeNumpadInput.dispatchEvent(new Event('change', { bubbles: true }));
}
window.numpadKeyPress = numpadKeyPress;

// Global focus listener for inputmode="none" targets
document.addEventListener('focusin', function(e) {
  if (e.target && e.target.tagName === 'INPUT' && e.target.getAttribute('inputmode') === 'none') {
    showVirtualNumpad(e.target);
  }
});

// Close numpad when clicking outside target input and keyboard sheet
document.addEventListener('mousedown', function(e) {
  if (!activeNumpadInput) return;
  if (e.target.closest('#virtual-numpad-sheet')) return;
  if (e.target === activeNumpadInput) return;
  // If it's a stepper button associated with the active input, don't close it
  if (e.target.closest('.stepper-container') && e.target.closest('.stepper-container').querySelector('input') === activeNumpadInput) return;
  closeVirtualNumpad();
});

// ============================================================================
// OVERSIZED CUSTOM CALENDAR DATE PICKER & RANGE SELECTOR CONTROLLER
// ============================================================================
let datePickerTargetInputId = null;
let datePickerSelectionMode = 'single'; // 'single' or 'range'
let datePickerCurrentYear = 2026;
let datePickerCurrentMonth = 7; // 0-indexed (August is 7)
let datePickerSelectedStartDate = null; // YYYY-MM-DD
let datePickerSelectedEndDate = null; // YYYY-MM-DD

function openCustomDatePicker(inputId, mode = 'single') {
  datePickerTargetInputId = inputId;
  datePickerSelectionMode = mode;
  
  const modal = document.getElementById('custom-datepicker-modal');
  const sidebar = document.getElementById('datepicker-sidebar');
  if (!modal) return;
  
  // Configure sidebar for range exports
  if (sidebar) {
    sidebar.style.display = (mode === 'range') ? 'flex' : 'none';
  }
  
  // Determine standard init date
  let defaultDate = new Date();
  if (inputId) {
    const input = document.getElementById(inputId);
    if (input && input.value) {
      const parsed = new Date(input.value);
      if (!isNaN(parsed.getTime())) defaultDate = parsed;
    }
  }
  
  datePickerCurrentYear = defaultDate.getFullYear();
  datePickerCurrentMonth = defaultDate.getMonth();
  
  // Clear or load current selections
  if (mode === 'single') {
    const input = document.getElementById(inputId);
    datePickerSelectedStartDate = input ? input.value : '';
    datePickerSelectedEndDate = null;
  } else {
    const fromInput = document.getElementById('export-from-date');
    const toInput = document.getElementById('export-to-date');
    datePickerSelectedStartDate = fromInput ? fromInput.value : '';
    datePickerSelectedEndDate = toInput ? toInput.value : '';
  }
  
  renderDatePickerCalendar();
  modal.classList.add('show');
}
window.openCustomDatePicker = openCustomDatePicker;

function closeCustomDatePicker() {
  const modal = document.getElementById('custom-datepicker-modal');
  if (modal) modal.classList.remove('show');
}
window.closeCustomDatePicker = closeCustomDatePicker;

function navigateCalendarMonth(dir) {
  datePickerCurrentMonth += dir;
  if (datePickerCurrentMonth < 0) {
    datePickerCurrentMonth = 11;
    datePickerCurrentYear--;
  } else if (datePickerCurrentMonth > 11) {
    datePickerCurrentMonth = 0;
    datePickerCurrentYear++;
  }
  renderDatePickerCalendar();
}
window.navigateCalendarMonth = navigateCalendarMonth;

function renderDatePickerCalendar() {
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const daysHeader = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  
  const label = document.getElementById('datepicker-month-year-label');
  if (label) label.innerText = `${months[datePickerCurrentMonth]} ${datePickerCurrentYear}`;
  
  const grid = document.getElementById('datepicker-grid');
  if (!grid) return;
  
  let html = '';
  
  // Day headers
  daysHeader.forEach(h => {
    html += `<div class="datepicker-day-header">${h}</div>`;
  });
  
  // Calculate day offsets
  const firstDay = new Date(datePickerCurrentYear, datePickerCurrentMonth, 1).getDay();
  const totalDays = new Date(datePickerCurrentYear, datePickerCurrentMonth + 1, 0).getDate();
  
  // Empty boxes before day 1
  for (let i = 0; i < firstDay; i++) {
    html += `<button type="button" class="datepicker-day-btn empty" disabled></button>`;
  }
  
  // Days of month
  for (let d = 1; d <= totalDays; d++) {
    const monthStr = (datePickerCurrentMonth + 1).toString().padStart(2, '0');
    const dayStr = d.toString().padStart(2, '0');
    const dateStr = `${datePickerCurrentYear}-${monthStr}-${dayStr}`;
    
    let stateClass = '';
    if (datePickerSelectionMode === 'single') {
      if (dateStr === datePickerSelectedStartDate) stateClass = 'selected';
    } else {
      if (dateStr === datePickerSelectedStartDate) stateClass = 'selected';
      else if (dateStr === datePickerSelectedEndDate) stateClass = 'selected';
      else if (datePickerSelectedStartDate && datePickerSelectedEndDate && dateStr > datePickerSelectedStartDate && dateStr < datePickerSelectedEndDate) {
        stateClass = 'in-range';
      }
    }
    
    html += `<button type="button" class="datepicker-day-btn ${stateClass}" onclick="selectCalendarDate('${dateStr}')">${d}</button>`;
  }
  
  grid.innerHTML = html;
}
window.renderDatePickerCalendar = renderDatePickerCalendar;

function selectCalendarDate(dateStr) {
  if (datePickerSelectionMode === 'single') {
    datePickerSelectedStartDate = dateStr;
    const input = document.getElementById(datePickerTargetInputId);
    if (input) {
      input.value = dateStr;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    updateDateTriggerLabels();
    closeCustomDatePicker();
  } else {
    // Range selection
    if (!datePickerSelectedStartDate || (datePickerSelectedStartDate && datePickerSelectedEndDate)) {
      datePickerSelectedStartDate = dateStr;
      datePickerSelectedEndDate = null;
    } else if (datePickerSelectedStartDate && !datePickerSelectedEndDate) {
      if (dateStr < datePickerSelectedStartDate) {
        datePickerSelectedStartDate = dateStr;
      } else {
        datePickerSelectedEndDate = dateStr;
      }
    }
    
    renderDatePickerCalendar();
    
    // Auto confirm if both dates are chosen
    if (datePickerSelectedStartDate && datePickerSelectedEndDate) {
      const fromInput = document.getElementById('export-from-date');
      const toInput = document.getElementById('export-to-date');
      if (fromInput) fromInput.value = datePickerSelectedStartDate;
      if (toInput) toInput.value = datePickerSelectedEndDate;
      
      const triggerBtn = document.getElementById('btn-trigger-export-range');
      if (triggerBtn) {
        const formatDateLabel = (d) => {
          const parts = d.split('-');
          const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          return `${parts[2]}-${months[parseInt(parts[1], 10) - 1]}`;
        };
        triggerBtn.innerText = `📅 ${formatDateLabel(datePickerSelectedStartDate)} to ${formatDateLabel(datePickerSelectedEndDate)}`;
      }
      
      if (fromInput) fromInput.dispatchEvent(new Event('change', { bubbles: true }));
      closeCustomDatePicker();
    }
  }
}
window.selectCalendarDate = selectCalendarDate;

function selectQuickDateRange(rangeType) {
  const todayObj = new Date();
  let startStr = '';
  let endStr = todayObj.toISOString().split('T')[0];
  
  if (rangeType === 'today') {
    startStr = endStr;
  } else if (rangeType === 'yesterday') {
    const yesterday = new Date(todayObj);
    yesterday.setDate(todayObj.getDate() - 1);
    startStr = yesterday.toISOString().split('T')[0];
    endStr = startStr;
  } else if (rangeType === 'last7') {
    const last7 = new Date(todayObj);
    last7.setDate(todayObj.getDate() - 7);
    startStr = last7.toISOString().split('T')[0];
  } else if (rangeType === 'thismonth') {
    const firstDay = new Date(todayObj.getFullYear(), todayObj.getMonth(), 1);
    startStr = firstDay.toISOString().split('T')[0];
  }
  
  datePickerSelectedStartDate = startStr;
  datePickerSelectedEndDate = endStr;
  
  const fromInput = document.getElementById('export-from-date');
  const toInput = document.getElementById('export-to-date');
  if (fromInput) fromInput.value = startStr;
  if (toInput) toInput.value = endStr;
  
  const triggerBtn = document.getElementById('btn-trigger-export-range');
  if (triggerBtn) {
    const formatDateLabel = (d) => {
      const parts = d.split('-');
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return `${parts[2]}-${months[parseInt(parts[1], 10) - 1]}`;
    };
    triggerBtn.innerText = `📅 ${formatDateLabel(startStr)} to ${formatDateLabel(endStr)}`;
  }
  
  if (fromInput) fromInput.dispatchEvent(new Event('change', { bubbles: true }));
  closeCustomDatePicker();
}
window.selectQuickDateRange = selectQuickDateRange;

// Global Delegator for Date Picker triggers
document.addEventListener('click', function(e) {
  const btn = e.target.closest('.btn-date-trigger');
  if (!btn) return;
  
  if (btn.id === 'btn-trigger-export-range') {
    openCustomDatePicker('', 'range');
  } else {
    const inputId = btn.getAttribute('data-input-id');
    if (inputId) {
      openCustomDatePicker(inputId, 'single');
    }
  }
});

// Auto-Concatenation Logic for CTRB ID Generation
function generateCTRBId() {
  const makeInput = document.getElementById('lifecycle-ctrb-make');
  const monthInput = document.getElementById('lifecycle-mfg-month');
  const yearInput = document.getElementById('lifecycle-mfg-year');
  const serialInput = document.getElementById('lifecycle-ctrb-serial');
  const displayCard = document.getElementById('ctrb-id-display-card');
  const masterIdInput = document.getElementById('master_ctrb_id');
  const btnCheck = document.getElementById('btn-check-ctrb');

  if (!makeInput || !monthInput || !yearInput || !serialInput || !displayCard || !masterIdInput) return;

  const makeVal = makeInput.value || '';
  const monthVal = monthInput.value || '';
  const yearVal = yearInput.value || '';
  const serialVal = serialInput.value || '';

  // 1. Make Char
  let makeChar = '_';
  if (makeVal) {
    makeChar = getCtrbMakeCode(makeVal);
  }

  // 2. Month-Year
  let mm = '__';
  if (monthVal) {
    mm = monthVal.toString().padStart(2, '0');
  }

  let yy = '__';
  if (yearVal) {
    yy = yearVal.toString().slice(-2);
  }

  const dateStr = (mm === '__' && yy === '__') ? '____' : `${mm}${yy}`;

  // 3. 6-Digit Serial (left-aligned with underscores)
  let serialStr = '______';
  if (serialVal) {
    serialStr = serialVal.substring(0, 6).padEnd(6, '_');
  }

  // Display value with spaces
  const displayMake = makeChar;
  const displayDate = dateStr.split('').join(' ');
  const displaySerial = serialStr.split('').join(' ');
  displayCard.innerText = `${displayMake} - ${displayDate} - ${displaySerial}`;

  // Check if everything is fully completed
  const isMakeComplete = makeVal.length > 0;
  const isDateComplete = monthVal.length > 0 && yearVal.length > 0;
  const isSerialComplete = serialVal.length === 6; // must be exactly 6 digits!

  if (isMakeComplete && isDateComplete && isSerialComplete) {
    const finalId = `${makeChar}-${monthVal.toString().padStart(2, '0')}${yearVal.toString().slice(-2)}-${serialVal}`;
    masterIdInput.value = finalId;
    if (btnCheck) {
      btnCheck.disabled = false;
      btnCheck.style.opacity = '1';
      btnCheck.style.cursor = 'pointer';
    }
  } else {
    masterIdInput.value = '';
    if (btnCheck) {
      btnCheck.disabled = true;
      btnCheck.style.opacity = '0.5';
      btnCheck.style.cursor = 'not-allowed';
    }
  }
}
window.generateCTRBId = generateCTRBId;

// Scope to Module 2A
(function initCupInspectionUI() {
    function setupUI() {
        const btnAccept = document.getElementById('btn-cup-accept'); 
        const btnReject = document.getElementById('btn-cup-reject'); 
        const rejectionUI = document.getElementById('cup-rejection-ui');
        const btnAddReason = document.getElementById('btn-add-cup-reason');
        const reasonsContainer = document.getElementById('cup-reasons-container');
        const finalizeBtn = document.getElementById('btn-finalize-cup');
        const remarksInput = document.getElementById('cup-reject-remarks');

        if (!finalizeBtn) return; // Exit safely if not on Module 2A

        // Toggle Accept/Reject UI
        if (btnAccept) {
            if (!btnAccept.dataset || !btnAccept.dataset.listenerAdded) {
                if (btnAccept.dataset) btnAccept.dataset.listenerAdded = 'true';
                btnAccept.addEventListener('click', () => {
                    if(rejectionUI) rejectionUI.style.display = 'none';
                    evaluateFinalize();
                });
            }
        }

        if (btnReject) {
            if (!btnReject.dataset || !btnReject.dataset.listenerAdded) {
                if (btnReject.dataset) btnReject.dataset.listenerAdded = 'true';
                btnReject.addEventListener('click', () => {
                    if(rejectionUI) rejectionUI.style.display = 'block';
                    evaluateFinalize();
                });
            }
        }

        // Dynamic [+] Button Logic
        if (btnAddReason) {
            if (!btnAddReason.dataset || !btnAddReason.dataset.listenerAdded) {
                if (btnAddReason.dataset) btnAddReason.dataset.listenerAdded = 'true';
                btnAddReason.addEventListener('click', () => {
                    const firstRow = reasonsContainer ? reasonsContainer.querySelector('.reason-row') : null;
                    if (!firstRow) return;
                    const newRow = document.createElement('div');
                    newRow.className = 'reason-row';
                    newRow.style = 'display: flex; gap: 10px; align-items: center; margin-top: 10px;';
                    newRow.innerHTML = `
                        ${firstRow.querySelector('select').outerHTML}
                        <button type="button" class="btn btn-danger btn-remove-reason" style="width: 50px; height: 54px; font-weight: bold;">X</button>
                    `;
                    newRow.querySelector('.btn-remove-reason').addEventListener('click', function() {
                        this.parentElement.remove();
                        evaluateFinalize();
                        const ctrbNo = document.getElementById('visual-ctrb-select')?.value;
                        if (ctrbNo) savePhase2Draft(ctrbNo);
                    });
                    newRow.querySelector('select').addEventListener('change', () => {
                        evaluateFinalize();
                        const ctrbNo = document.getElementById('visual-ctrb-select')?.value;
                        if (ctrbNo) savePhase2Draft(ctrbNo);
                    });
                    reasonsContainer.appendChild(newRow);
                    evaluateFinalize();
                    const ctrbNo = document.getElementById('visual-ctrb-select')?.value;
                    if (ctrbNo) savePhase2Draft(ctrbNo);
                });
            }
        }

        function evaluateFinalize() {
            let isValid = false;
            const isAccepted = btnAccept && btnAccept.classList.contains('active'); 
            const isRejected = btnReject && btnReject.classList.contains('active');

            if (isAccepted) {
                isValid = true;
            } else if (isRejected) {
                const selects = document.querySelectorAll('.cup-reject-reason-select');
                const selectedValues = Array.from(selects).map(s => s.value).filter(v => v !== "");
                
                if (selectedValues.length > 0) {
                    if (selectedValues.includes('Other') && (!remarksInput || remarksInput.value.trim() === '')) {
                        isValid = false;
                    } else {
                        isValid = true;
                    }
                }
            }

            if (isValid) {
                if (typeof finalizeBtn.removeAttribute === 'function') {
                    finalizeBtn.removeAttribute('disabled');
                } else {
                    finalizeBtn.disabled = false;
                }
                finalizeBtn.classList.remove('disabled', 'opacity-50', 'cursor-not-allowed');
            } else {
                if (typeof finalizeBtn.setAttribute === 'function') {
                    finalizeBtn.setAttribute('disabled', 'true');
                } else {
                    finalizeBtn.disabled = true;
                }
                finalizeBtn.classList.add('disabled', 'opacity-50', 'cursor-not-allowed');
            }
        }

        window.evaluateCupFinalizeState = evaluateFinalize;

        if (remarksInput) {
            if (!remarksInput.dataset || !remarksInput.dataset.listenerAdded) {
                if (remarksInput.dataset) remarksInput.dataset.listenerAdded = 'true';
                remarksInput.addEventListener('input', () => {
                    evaluateFinalize();
                    const ctrbNo = document.getElementById('visual-ctrb-select')?.value;
                    if (ctrbNo) savePhase2Draft(ctrbNo);
                });
            }
        }

        evaluateFinalize();
    }

    window.initCupRejectionUI = setupUI;
    window.initializeCupValidation = setupUI;

    // Listen to changes globally
    document.addEventListener('change', (e) => {
        if (e.target && e.target.classList && typeof e.target.classList.contains === 'function' && e.target.classList.contains('cup-reject-reason-select')) {
            if (typeof window.evaluateCupFinalizeState === 'function') window.evaluateCupFinalizeState();
            const ctrbNo = document.getElementById('visual-ctrb-select')?.value;
            if (ctrbNo) savePhase2Draft(ctrbNo);
        }
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setupUI);
    } else {
        setupUI();
    }
})();

function setConeInspectStatus(status) {
  const okBtn = document.getElementById('btn-cone-accept');
  const defectBtn = document.getElementById('btn-cone-reject');
  const rejectionUI = document.getElementById('cone-rejection-ui');
  
  if (status === 'ok') {
    if (okBtn) okBtn.classList.add('active');
    if (defectBtn) defectBtn.classList.remove('active');
    if (rejectionUI) rejectionUI.style.display = 'none';
  } else {
    if (defectBtn) defectBtn.classList.add('active');
    if (okBtn) okBtn.classList.remove('active');
    if (rejectionUI) rejectionUI.style.display = 'block';
  }
  if (typeof window.evaluateConeFinalizeState === 'function') {
    window.evaluateConeFinalizeState();
  }
  savePhase2CDraft();
}
window.setConeInspectStatus = setConeInspectStatus;

function savePhase2CDraft() {
  const getToggleStatus = () => {
    const defBtn = document.getElementById('btn-cone-reject');
    return defBtn && defBtn.classList.contains('active') ? 'defect' : 'ok';
  };
  const selects = document.querySelectorAll('.cone-reject-reason-select');
  const selectedReasons = Array.from(selects).map(s => s.value).filter(v => v !== "");
  const data = {
    workerId: document.getElementById('cone-worker-id')?.value || '',
    make: document.getElementById('cone-make')?.value || '',
    mfgMonth: document.getElementById('cone-mfg-month')?.value || '',
    mfgYear: document.getElementById('cone-mfg-year')?.value || '',
    status: getToggleStatus(),
    reasons: selectedReasons,
    remarks: document.getElementById('cone-reject-remarks')?.value || ''
  };
  localStorage.setItem('draft_phase2c', JSON.stringify(data));
}
window.savePhase2CDraft = savePhase2CDraft;

function loadPhase2CDraft() {
  const raw = localStorage.getItem('draft_phase2c');
  if (!raw) return;
  try {
    const draft = JSON.parse(raw);
    if (draft.workerId && document.getElementById('cone-worker-id')) {
      document.getElementById('cone-worker-id').value = draft.workerId;
    }
    if (draft.make && document.getElementById('cone-make')) {
      document.getElementById('cone-make').value = draft.make;
    }
    if (draft.mfgMonth && document.getElementById('cone-mfg-month')) {
      document.getElementById('cone-mfg-month').value = draft.mfgMonth;
    }
    if (draft.mfgYear && document.getElementById('cone-mfg-year')) {
      document.getElementById('cone-mfg-year').value = draft.mfgYear;
    }
    if (draft.status) {
      setConeInspectStatus(draft.status);
    }
    
    const reasons = draft.reasons || [];
    const reasonsContainer = document.getElementById('cone-reasons-container');
    if (reasonsContainer && reasons.length > 0) {
      // Clear extra rows first
      const rows = reasonsContainer.querySelectorAll('.reason-row');
      for (let i = 1; i < rows.length; i++) {
        rows[i].remove();
      }
      const firstRow = rows[0];
      const firstSelect = firstRow ? firstRow.querySelector('select') : null;
      if (firstSelect) firstSelect.value = reasons[0] || '';
      
      for (let i = 1; i < reasons.length; i++) {
        const newRow = document.createElement('div');
        newRow.className = 'reason-row';
        newRow.style = 'display: flex; gap: 10px; align-items: center; margin-top: 10px;';
        newRow.innerHTML = `
            ${firstRow.querySelector('select').outerHTML}
            <button type="button" class="btn btn-danger btn-remove-reason" style="width: 50px; height: 54px; font-weight: bold;">X</button>
        `;
        const select = newRow.querySelector('select');
        select.value = reasons[i];
        
        newRow.querySelector('.btn-remove-reason').addEventListener('click', function() {
            this.parentElement.remove();
            if (typeof window.evaluateConeFinalizeState === 'function') window.evaluateConeFinalizeState();
            savePhase2CDraft();
        });
        select.addEventListener('change', () => {
            if (typeof window.evaluateConeFinalizeState === 'function') window.evaluateConeFinalizeState();
            savePhase2CDraft();
        });
        reasonsContainer.appendChild(newRow);
      }
    }
    
    const remarksEl = document.getElementById('cone-reject-remarks');
    if (remarksEl) {
      remarksEl.value = draft.remarks || '';
    }
    
    if (typeof window.evaluateConeFinalizeState === 'function') {
      window.evaluateConeFinalizeState();
    }
  } catch (e) {
    console.error(e);
  }
}
window.loadPhase2CDraft = loadPhase2CDraft;

function updateConePipelineUI() {
  const totalRegistered = (state.ctrbs || []).length;
  const totalCones = totalRegistered * 2;
  const inspectedCones = (state.coneInspectionLogs || []).length;
  const remainingCones = Math.max(0, totalCones - inspectedCones);
  
  const elCtrbs = document.getElementById('cone-pipeline-ctrbs');
  const elIncoming = document.getElementById('cone-pipeline-incoming');
  const elInspected = document.getElementById('cone-pipeline-inspected');
  const elRemaining = document.getElementById('cone-pipeline-remaining');
  
  if (elCtrbs) elCtrbs.innerText = totalRegistered;
  if (elIncoming) elIncoming.innerText = totalCones;
  if (elInspected) elInspected.innerText = inspectedCones;
  if (elRemaining) elRemaining.innerText = remainingCones;
}
window.updateConePipelineUI = updateConePipelineUI;

// Scope to Module 2C
(function initConeInspectionUI() {
    function setupUI() {
        const btnAccept = document.getElementById('btn-cone-accept'); 
        const btnReject = document.getElementById('btn-cone-reject'); 
        const rejectionUI = document.getElementById('cone-rejection-ui');
        const btnAddReason = document.getElementById('btn-add-cone-reason');
        const reasonsContainer = document.getElementById('cone-reasons-container');
        const finalizeBtn = document.getElementById('btn-finalize-cone');
        const remarksInput = document.getElementById('cone-reject-remarks');
        const workerInput = document.getElementById('cone-worker-id');
        const makeSelect = document.getElementById('cone-make');
        const mfgMonth = document.getElementById('cone-mfg-month');
        const mfgYear = document.getElementById('cone-mfg-year');

        if (!finalizeBtn) return; // Exit safely if not on Module 2C

        // Toggle Accept/Reject UI
        if (btnAccept) {
            if (!btnAccept.dataset || !btnAccept.dataset.listenerAdded) {
                if (btnAccept.dataset) btnAccept.dataset.listenerAdded = 'true';
                btnAccept.addEventListener('click', () => {
                    if(rejectionUI) rejectionUI.style.display = 'none';
                    evaluateFinalize();
                });
            }
        }

        if (btnReject) {
            if (!btnReject.dataset || !btnReject.dataset.listenerAdded) {
                if (btnReject.dataset) btnReject.dataset.listenerAdded = 'true';
                btnReject.addEventListener('click', () => {
                    if(rejectionUI) rejectionUI.style.display = 'block';
                    evaluateFinalize();
                });
            }
        }

        // Dynamic [+] Button Logic
        if (btnAddReason) {
            if (!btnAddReason.dataset || !btnAddReason.dataset.listenerAdded) {
                if (btnAddReason.dataset) btnAddReason.dataset.listenerAdded = 'true';
                btnAddReason.addEventListener('click', () => {
                    const firstRow = reasonsContainer ? reasonsContainer.querySelector('.reason-row') : null;
                    if (!firstRow) return;
                    const newRow = document.createElement('div');
                    newRow.className = 'reason-row';
                    newRow.style = 'display: flex; gap: 10px; align-items: center; margin-top: 10px;';
                    newRow.innerHTML = `
                        ${firstRow.querySelector('select').outerHTML}
                        <button type="button" class="btn btn-danger btn-remove-reason" style="width: 50px; height: 54px; font-weight: bold;">X</button>
                    `;
                    newRow.querySelector('.btn-remove-reason').addEventListener('click', function() {
                        this.parentElement.remove();
                        evaluateFinalize();
                        savePhase2CDraft();
                    });
                    newRow.querySelector('select').addEventListener('change', () => {
                        evaluateFinalize();
                        savePhase2CDraft();
                    });
                    reasonsContainer.appendChild(newRow);
                    evaluateFinalize();
                    savePhase2CDraft();
                });
            }
        }

        function evaluateFinalize() {
            let isValid = false;
            const isAccepted = btnAccept && btnAccept.classList.contains('active'); 
            const isRejected = btnReject && btnReject.classList.contains('active');
            
            const hasWorker = workerInput && workerInput.value.trim().length > 0;
            const hasMake = makeSelect && makeSelect.value.length > 0;
            const hasMonth = mfgMonth && mfgMonth.value >= 1 && mfgMonth.value <= 12;
            const hasYear = mfgYear && mfgYear.value >= 1990 && mfgYear.value <= 2035;

            if (hasWorker && hasMake && hasMonth && hasYear) {
                if (isAccepted) {
                    isValid = true;
                } else if (isRejected) {
                    const selects = document.querySelectorAll('.cone-reject-reason-select');
                    const selectedValues = Array.from(selects).map(s => s.value).filter(v => v !== "");
                    
                    if (selectedValues.length > 0) {
                        if (selectedValues.includes('Other') && (!remarksInput || remarksInput.value.trim() === '')) {
                            isValid = false;
                        } else {
                            isValid = true;
                        }
                    }
                }
            }

            if (isValid) {
                if (typeof finalizeBtn.removeAttribute === 'function') {
                    finalizeBtn.removeAttribute('disabled');
                } else {
                    finalizeBtn.disabled = false;
                }
                finalizeBtn.classList.remove('disabled', 'opacity-50', 'cursor-not-allowed');
            } else {
                if (typeof finalizeBtn.setAttribute === 'function') {
                    finalizeBtn.setAttribute('disabled', 'true');
                } else {
                    finalizeBtn.disabled = true;
                }
                finalizeBtn.classList.add('disabled', 'opacity-50', 'cursor-not-allowed');
            }
        }

        window.evaluateConeFinalizeState = evaluateFinalize;

        const bindSave = (el) => {
            if (el) {
                el.addEventListener('input', () => { evaluateFinalize(); savePhase2CDraft(); });
                el.addEventListener('change', () => { evaluateFinalize(); savePhase2CDraft(); });
            }
        };
        bindSave(workerInput);
        bindSave(makeSelect);
        bindSave(mfgMonth);
        bindSave(mfgYear);
        bindSave(remarksInput);

        if (finalizeBtn) {
            if (!finalizeBtn.dataset || !finalizeBtn.dataset.listenerAdded) {
                if (finalizeBtn.dataset) finalizeBtn.dataset.listenerAdded = 'true';
                finalizeBtn.addEventListener('click', submitConeInspection);
            }
        }

        evaluateFinalize();
    }

    window.initConeRejectionUI = setupUI;
    window.initializeConeValidation = setupUI;

    // Listen to changes globally
    document.addEventListener('change', (e) => {
        if (e.target && e.target.classList && typeof e.target.classList.contains === 'function' && e.target.classList.contains('cone-reject-reason-select')) {
            if (typeof window.evaluateConeFinalizeState === 'function') window.evaluateConeFinalizeState();
            savePhase2CDraft();
        }
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setupUI);
    } else {
        setupUI();
    }
})();

function submitConeInspection() {
  const workerId = document.getElementById('cone-worker-id').value.trim();
  const make = document.getElementById('cone-make').value;
  const month = parseInt(document.getElementById('cone-mfg-month').value, 10);
  const year = parseInt(document.getElementById('cone-mfg-year').value, 10);

  if (!workerId) {
    showToast('Please enter the Workman ID.', 'warning');
    return;
  }
  if (!make) {
    showToast('Please select the Cone Make.', 'warning');
    return;
  }
  if (isNaN(month) || month < 1 || month > 12) {
    showToast('Please enter a valid month (1-12).', 'warning');
    return;
  }
  if (isNaN(year) || year < 1990 || year > 2050) {
    showToast('Please enter a valid year.', 'warning');
    return;
  }

  // Future date check validation
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  if (year > currentYear || (year === currentYear && month > currentMonth)) {
    showToast('Mfg Date cannot be in the future.', 'warning');
    return;
  }

  const okBtn = document.getElementById('btn-cone-accept');
  const isRejected = okBtn && !okBtn.classList.contains('active');
  
  if (isRejected) {
    const confirmScrap = confirm("Are you sure this is rejected?");
    if (!confirmScrap) return;
  }

  const selects = document.querySelectorAll('.cone-reject-reason-select');
  const reasons = isRejected ? Array.from(selects).map(s => s.value).filter(v => v !== "").join(', ') : '';
  const remarks = isRejected ? document.getElementById('cone-reject-remarks').value.trim() : '';

  const payload = {
    make,
    mfg_month: month,
    mfg_year: year,
    status: isRejected ? 'rejected' : 'accepted',
    reasons,
    remarks,
    worker_id: workerId
  };

  apiJson('/api/cone-inspection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  .then(data => {
    if (data && data.success) {
      showToast('Cone inspection saved successfully!', 'success');

      // Add to state and save
      if (!Array.isArray(state.coneInspectionLogs)) {
        state.coneInspectionLogs = [];
      }
      state.coneInspectionLogs.push({
        id: data.id,
        timestamp: Date.now(),
        make: payload.make,
        mfgMonth: payload.mfg_month,
        mfgYear: payload.mfg_year,
        status: payload.status,
        reasons: payload.reasons,
        remarks: payload.remarks,
        workerId: payload.worker_id
      });
      localStorage.setItem('ctrb_tracker_cone_inspection_logs', JSON.stringify(state.coneInspectionLogs));

      // If rejected, log to central rejections table & local state
      if (isRejected) {
        const rejPayload = {
          id: 'rej-' + Date.now() + Math.random().toString(36).slice(2, 6),
          date: new Date().toISOString().split('T')[0],
          ctrbNo: 'CONE-SPARE',
          make: payload.make,
          component: 'Cone Assembly',
          defect: `${payload.reasons} (${payload.remarks || ''}) (Scrapped by ${workerId})`,
          phase: 'Cone Inspection',
          jobId: '',
          ctrbId: '',
          jobNo: 0,
          quantity: 1,
          defectivePart: 'Cone',
          defectReason: payload.reasons,
          remarks: payload.remarks,
          operatorId: workerId,
          componentSource: 'Spare/Pipeline'
        };
        state.rejections.push(rejPayload);
        saveToStorage();
        apiJson('/api/rejections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(rejPayload)
        }).catch(err => {
          console.error('Cone rejection sync error:', err);
          showToast(`Rejection sync error: ${err.message}`, 'danger');
        });
      }

      // Reset form
      document.getElementById('cone-make').value = '';
      document.getElementById('cone-mfg-month').value = '';
      document.getElementById('cone-mfg-year').value = '';
      setConeInspectStatus('ok');
      const reasonsContainer = document.getElementById('cone-reasons-container');
      if (reasonsContainer) {
        const rows = reasonsContainer.querySelectorAll('.reason-row');
        for (let i = 1; i < rows.length; i++) {
          rows[i].remove();
        }
        const select = reasonsContainer.querySelector('select');
        if (select) select.value = '';
      }
      const remarksEl = document.getElementById('cone-reject-remarks');
      if (remarksEl) remarksEl.value = '';
      
      localStorage.removeItem('draft_phase2c');
      updateConePipelineUI();
    } else {
      showToast('Failed to save inspection: ' + data.error, 'danger');
    }
  })
  .catch(err => {
    console.error(err);
    showToast('Failed to save inspection. Offline mode active.', 'warning');
  });
}
window.submitConeInspection = submitConeInspection;

function setSpacerInspectStatus(status) {
  const okBtn = document.getElementById('btn-spacer-accept');
  const defectBtn = document.getElementById('btn-spacer-reject');
  const rejectionUI = document.getElementById('spacer-rejection-ui');
  
  if (status === 'ok') {
    if (okBtn) okBtn.classList.add('active');
    if (defectBtn) defectBtn.classList.remove('active');
    if (rejectionUI) rejectionUI.style.display = 'none';
  } else {
    if (defectBtn) defectBtn.classList.add('active');
    if (okBtn) okBtn.classList.remove('active');
    if (rejectionUI) rejectionUI.style.display = 'block';
  }
  if (typeof window.evaluateSpacerFinalizeState === 'function') {
    window.evaluateSpacerFinalizeState();
  }
  saveSpacerDraft();
}
window.setSpacerInspectStatus = setSpacerInspectStatus;

function setSealInspectStatus(status) {
  const okBtn = document.getElementById('btn-seal-accept');
  const defectBtn = document.getElementById('btn-seal-reject');
  const rejectionUI = document.getElementById('seal-rejection-ui');
  
  if (status === 'ok') {
    if (okBtn) okBtn.classList.add('active');
    if (defectBtn) defectBtn.classList.remove('active');
    if (rejectionUI) rejectionUI.style.display = 'none';
  } else {
    if (defectBtn) defectBtn.classList.add('active');
    if (okBtn) okBtn.classList.remove('active');
    if (rejectionUI) rejectionUI.style.display = 'block';
  }
  if (typeof window.evaluateSealFinalizeState === 'function') {
    window.evaluateSealFinalizeState();
  }
  saveSealDraft();
}
window.setSealInspectStatus = setSealInspectStatus;

function saveSpacerDraft() {
  const getToggleStatus = () => {
    const defBtn = document.getElementById('btn-spacer-reject');
    return defBtn && defBtn.classList.contains('active') ? 'defect' : 'ok';
  };
  const selects = document.querySelectorAll('.spacer-reject-reason-select');
  const selectedReasons = Array.from(selects).map(s => s.value).filter(v => v !== "");
  const data = {
    workerId: document.getElementById('spacer-worker-id')?.value || '',
    make: document.getElementById('spacer-make')?.value || '',
    status: getToggleStatus(),
    reasons: selectedReasons,
    remarks: document.getElementById('spacer-reject-remarks')?.value || ''
  };
  localStorage.setItem('draft_spacer', JSON.stringify(data));
}
window.saveSpacerDraft = saveSpacerDraft;

function loadSpacerDraft() {
  const raw = localStorage.getItem('draft_spacer');
  if (!raw) return;
  try {
    const draft = JSON.parse(raw);
    if (draft.workerId && document.getElementById('spacer-worker-id')) {
      document.getElementById('spacer-worker-id').value = draft.workerId;
    }
    if (draft.make && document.getElementById('spacer-make')) {
      document.getElementById('spacer-make').value = draft.make;
    }
    if (draft.status) {
      setSpacerInspectStatus(draft.status);
    }
    
    const reasons = draft.reasons || [];
    const reasonsContainer = document.getElementById('spacer-reasons-container');
    if (reasonsContainer && reasons.length > 0) {
      const rows = reasonsContainer.querySelectorAll('.spacer-reason-row');
      for (let i = 1; i < rows.length; i++) {
        rows[i].remove();
      }
      const firstRow = rows[0];
      const firstSelect = firstRow ? firstRow.querySelector('select') : null;
      if (firstSelect) firstSelect.value = reasons[0] || '';
      
      for (let i = 1; i < reasons.length; i++) {
        const newRow = document.createElement('div');
        newRow.className = 'spacer-reason-row';
        newRow.style = 'display: flex; gap: 8px; align-items: center; margin-top: 8px;';
        newRow.innerHTML = `
            ${firstRow.querySelector('select').outerHTML}
            <button type="button" class="btn btn-danger btn-remove-reason" style="width: 44px; height: 44px; font-weight: bold;">X</button>
        `;
        const select = newRow.querySelector('select');
        select.value = reasons[i];
        
        newRow.querySelector('.btn-remove-reason').addEventListener('click', function() {
            this.parentElement.remove();
            if (typeof window.evaluateSpacerFinalizeState === 'function') window.evaluateSpacerFinalizeState();
            saveSpacerDraft();
        });
        select.addEventListener('change', () => {
            if (typeof window.evaluateSpacerFinalizeState === 'function') window.evaluateSpacerFinalizeState();
            saveSpacerDraft();
        });
        reasonsContainer.appendChild(newRow);
      }
    }
    
    const remarksEl = document.getElementById('spacer-reject-remarks');
    if (remarksEl) {
      remarksEl.value = draft.remarks || '';
    }
    
    if (typeof window.evaluateSpacerFinalizeState === 'function') {
      window.evaluateSpacerFinalizeState();
    }
  } catch (e) {
    console.error(e);
  }
}
window.loadSpacerDraft = loadSpacerDraft;

function saveSealDraft() {
  const getToggleStatus = () => {
    const defBtn = document.getElementById('btn-seal-reject');
    return defBtn && defBtn.classList.contains('active') ? 'defect' : 'ok';
  };
  const selects = document.querySelectorAll('.seal-reject-reason-select');
  const selectedReasons = Array.from(selects).map(s => s.value).filter(v => v !== "");
  const data = {
    workerId: document.getElementById('seal-worker-id')?.value || '',
    make: document.getElementById('seal-make')?.value || '',
    status: getToggleStatus(),
    reasons: selectedReasons,
    remarks: document.getElementById('seal-reject-remarks')?.value || ''
  };
  localStorage.setItem('draft_seal', JSON.stringify(data));
}
window.saveSealDraft = saveSealDraft;

function loadSealDraft() {
  const raw = localStorage.getItem('draft_seal');
  if (!raw) return;
  try {
    const draft = JSON.parse(raw);
    if (draft.workerId && document.getElementById('seal-worker-id')) {
      document.getElementById('seal-worker-id').value = draft.workerId;
    }
    if (draft.make && document.getElementById('seal-make')) {
      document.getElementById('seal-make').value = draft.make;
    }
    if (draft.status) {
      setSealInspectStatus(draft.status);
    }
    
    const reasons = draft.reasons || [];
    const reasonsContainer = document.getElementById('seal-reasons-container');
    if (reasonsContainer && reasons.length > 0) {
      const rows = reasonsContainer.querySelectorAll('.seal-reason-row');
      for (let i = 1; i < rows.length; i++) {
        rows[i].remove();
      }
      const firstRow = rows[0];
      const firstSelect = firstRow ? firstRow.querySelector('select') : null;
      if (firstSelect) firstSelect.value = reasons[0] || '';
      
      for (let i = 1; i < reasons.length; i++) {
        const newRow = document.createElement('div');
        newRow.className = 'seal-reason-row';
        newRow.style = 'display: flex; gap: 8px; align-items: center; margin-top: 8px;';
        newRow.innerHTML = `
            ${firstRow.querySelector('select').outerHTML}
            <button type="button" class="btn btn-danger btn-remove-reason" style="width: 44px; height: 44px; font-weight: bold;">X</button>
        `;
        const select = newRow.querySelector('select');
        select.value = reasons[i];
        
        newRow.querySelector('.btn-remove-reason').addEventListener('click', function() {
            this.parentElement.remove();
            if (typeof window.evaluateSealFinalizeState === 'function') window.evaluateSealFinalizeState();
            saveSealDraft();
        });
        select.addEventListener('change', () => {
            if (typeof window.evaluateSealFinalizeState === 'function') window.evaluateSealFinalizeState();
            saveSealDraft();
        });
        reasonsContainer.appendChild(newRow);
      }
    }
    
    const remarksEl = document.getElementById('seal-reject-remarks');
    if (remarksEl) {
      remarksEl.value = draft.remarks || '';
    }
    
    if (typeof window.evaluateSealFinalizeState === 'function') {
      window.evaluateSealFinalizeState();
    }
  } catch (e) {
    console.error(e);
  }
}
window.loadSealDraft = loadSealDraft;

// Scope to Spacer Inspection
(function initSpacerInspectionUI() {
    function setupUI() {
        const btnAccept = document.getElementById('btn-spacer-accept'); 
        const btnReject = document.getElementById('btn-spacer-reject'); 
        const rejectionUI = document.getElementById('spacer-rejection-ui');
        const btnAddReason = document.getElementById('btn-add-spacer-reason');
        const reasonsContainer = document.getElementById('spacer-reasons-container');
        const finalizeBtn = document.getElementById('btn-finalize-spacer');
        const remarksInput = document.getElementById('spacer-reject-remarks');
        const workerInput = document.getElementById('spacer-worker-id');
        const makeSelect = document.getElementById('spacer-make');

        if (!finalizeBtn) return;

        if (btnAccept) {
            if (!btnAccept.dataset || !btnAccept.dataset.listenerAdded) {
                if (btnAccept.dataset) btnAccept.dataset.listenerAdded = 'true';
                btnAccept.addEventListener('click', () => {
                    if(rejectionUI) rejectionUI.style.display = 'none';
                    evaluateFinalize();
                });
            }
        }

        if (btnReject) {
            if (!btnReject.dataset || !btnReject.dataset.listenerAdded) {
                if (btnReject.dataset) btnReject.dataset.listenerAdded = 'true';
                btnReject.addEventListener('click', () => {
                    if(rejectionUI) rejectionUI.style.display = 'block';
                    evaluateFinalize();
                });
            }
        }

        if (btnAddReason) {
            if (!btnAddReason.dataset || !btnAddReason.dataset.listenerAdded) {
                if (btnAddReason.dataset) btnAddReason.dataset.listenerAdded = 'true';
                btnAddReason.addEventListener('click', () => {
                    const firstRow = reasonsContainer ? reasonsContainer.querySelector('.spacer-reason-row') : null;
                    if (!firstRow) return;
                    const newRow = document.createElement('div');
                    newRow.className = 'spacer-reason-row';
                    newRow.style = 'display: flex; gap: 8px; align-items: center; margin-top: 8px;';
                    newRow.innerHTML = `
                        ${firstRow.querySelector('select').outerHTML}
                        <button type="button" class="btn btn-danger btn-remove-reason" style="width: 44px; height: 44px; font-weight: bold;">X</button>
                    `;
                    newRow.querySelector('.btn-remove-reason').addEventListener('click', function() {
                        this.parentElement.remove();
                        evaluateFinalize();
                        saveSpacerDraft();
                    });
                    newRow.querySelector('select').addEventListener('change', () => {
                        evaluateFinalize();
                        saveSpacerDraft();
                    });
                    reasonsContainer.appendChild(newRow);
                    evaluateFinalize();
                    saveSpacerDraft();
                });
            }
        }

        function evaluateFinalize() {
            let isValid = false;
            const isAccepted = btnAccept && btnAccept.classList.contains('active'); 
            const isRejected = btnReject && btnReject.classList.contains('active');
            
            const hasWorker = workerInput && workerInput.value.trim().length > 0;
            const hasMake = makeSelect && makeSelect.value.length > 0;

            if (hasWorker && hasMake) {
                if (isAccepted) {
                    isValid = true;
                } else if (isRejected) {
                    const selects = document.querySelectorAll('.spacer-reject-reason-select');
                    const selectedValues = Array.from(selects).map(s => s.value).filter(v => v !== "");
                    
                    if (selectedValues.length > 0) {
                        if (selectedValues.includes('Other') && (!remarksInput || remarksInput.value.trim() === '')) {
                            isValid = false;
                        } else {
                            isValid = true;
                        }
                    }
                }
            }

            if (isValid) {
                if (typeof finalizeBtn.removeAttribute === 'function') {
                    finalizeBtn.removeAttribute('disabled');
                } else {
                    finalizeBtn.disabled = false;
                }
                finalizeBtn.classList.remove('disabled', 'opacity-50', 'cursor-not-allowed');
            } else {
                if (typeof finalizeBtn.setAttribute === 'function') {
                    finalizeBtn.setAttribute('disabled', 'true');
                } else {
                    finalizeBtn.disabled = true;
                }
                finalizeBtn.classList.add('disabled', 'opacity-50', 'cursor-not-allowed');
            }
        }

        window.evaluateSpacerFinalizeState = evaluateFinalize;

        const bindSave = (el) => {
            if (el) {
                el.addEventListener('input', () => { evaluateFinalize(); saveSpacerDraft(); });
                el.addEventListener('change', () => { evaluateFinalize(); saveSpacerDraft(); });
            }
        };
        bindSave(workerInput);
        bindSave(makeSelect);
        bindSave(remarksInput);

        if (finalizeBtn) {
            if (!finalizeBtn.dataset || !finalizeBtn.dataset.listenerAdded) {
                if (finalizeBtn.dataset) finalizeBtn.dataset.listenerAdded = 'true';
                finalizeBtn.addEventListener('click', submitSpacerInspection);
            }
        }

        evaluateFinalize();
    }

    window.initializeSpacerValidation = setupUI;

    document.addEventListener('change', (e) => {
        if (e.target && e.target.classList && typeof e.target.classList.contains === 'function' && e.target.classList.contains('spacer-reject-reason-select')) {
            if (typeof window.evaluateSpacerFinalizeState === 'function') window.evaluateSpacerFinalizeState();
            saveSpacerDraft();
        }
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setupUI);
    } else {
        setupUI();
    }
})();

// Scope to Seal Inspection
(function initSealInspectionUI() {
    function setupUI() {
        const btnAccept = document.getElementById('btn-seal-accept'); 
        const btnReject = document.getElementById('btn-seal-reject'); 
        const rejectionUI = document.getElementById('seal-rejection-ui');
        const btnAddReason = document.getElementById('btn-add-seal-reason');
        const reasonsContainer = document.getElementById('seal-reasons-container');
        const finalizeBtn = document.getElementById('btn-finalize-seal');
        const remarksInput = document.getElementById('seal-reject-remarks');
        const workerInput = document.getElementById('seal-worker-id');
        const makeSelect = document.getElementById('seal-make');

        if (!finalizeBtn) return;

        if (btnAccept) {
            if (!btnAccept.dataset || !btnAccept.dataset.listenerAdded) {
                if (btnAccept.dataset) btnAccept.dataset.listenerAdded = 'true';
                btnAccept.addEventListener('click', () => {
                    if(rejectionUI) rejectionUI.style.display = 'none';
                    evaluateFinalize();
                });
            }
        }

        if (btnReject) {
            if (!btnReject.dataset || !btnReject.dataset.listenerAdded) {
                if (btnReject.dataset) btnReject.dataset.listenerAdded = 'true';
                btnReject.addEventListener('click', () => {
                    if(rejectionUI) rejectionUI.style.display = 'block';
                    evaluateFinalize();
                });
            }
        }

        if (btnAddReason) {
            if (!btnAddReason.dataset || !btnAddReason.dataset.listenerAdded) {
                if (btnAddReason.dataset) btnAddReason.dataset.listenerAdded = 'true';
                btnAddReason.addEventListener('click', () => {
                    const firstRow = reasonsContainer ? reasonsContainer.querySelector('.seal-reason-row') : null;
                    if (!firstRow) return;
                    const newRow = document.createElement('div');
                    newRow.className = 'seal-reason-row';
                    newRow.style = 'display: flex; gap: 8px; align-items: center; margin-top: 8px;';
                    newRow.innerHTML = `
                        ${firstRow.querySelector('select').outerHTML}
                        <button type="button" class="btn btn-danger btn-remove-reason" style="width: 44px; height: 44px; font-weight: bold;">X</button>
                    `;
                    newRow.querySelector('.btn-remove-reason').addEventListener('click', function() {
                        this.parentElement.remove();
                        evaluateFinalize();
                        saveSealDraft();
                    });
                    newRow.querySelector('select').addEventListener('change', () => {
                        evaluateFinalize();
                        saveSealDraft();
                    });
                    reasonsContainer.appendChild(newRow);
                    evaluateFinalize();
                    saveSealDraft();
                });
            }
        }

        function evaluateFinalize() {
            let isValid = false;
            const isAccepted = btnAccept && btnAccept.classList.contains('active'); 
            const isRejected = btnReject && btnReject.classList.contains('active');
            
            const hasWorker = workerInput && workerInput.value.trim().length > 0;
            const hasMake = makeSelect && makeSelect.value.length > 0;

            if (hasWorker && hasMake) {
                if (isAccepted) {
                    isValid = true;
                } else if (isRejected) {
                    const selects = document.querySelectorAll('.seal-reject-reason-select');
                    const selectedValues = Array.from(selects).map(s => s.value).filter(v => v !== "");
                    
                    if (selectedValues.length > 0) {
                        if (selectedValues.includes('Other') && (!remarksInput || remarksInput.value.trim() === '')) {
                            isValid = false;
                        } else {
                            isValid = true;
                        }
                    }
                }
            }

            if (isValid) {
                if (typeof finalizeBtn.removeAttribute === 'function') {
                    finalizeBtn.removeAttribute('disabled');
                } else {
                    finalizeBtn.disabled = false;
                }
                finalizeBtn.classList.remove('disabled', 'opacity-50', 'cursor-not-allowed');
            } else {
                if (typeof finalizeBtn.setAttribute === 'function') {
                    finalizeBtn.setAttribute('disabled', 'true');
                } else {
                    finalizeBtn.disabled = true;
                }
                finalizeBtn.classList.add('disabled', 'opacity-50', 'cursor-not-allowed');
            }
        }

        window.evaluateSealFinalizeState = evaluateFinalize;

        const bindSave = (el) => {
            if (el) {
                el.addEventListener('input', () => { evaluateFinalize(); saveSealDraft(); });
                el.addEventListener('change', () => { evaluateFinalize(); saveSealDraft(); });
            }
        };
        bindSave(workerInput);
        bindSave(makeSelect);
        bindSave(remarksInput);

        if (finalizeBtn) {
            if (!finalizeBtn.dataset || !finalizeBtn.dataset.listenerAdded) {
                if (finalizeBtn.dataset) finalizeBtn.dataset.listenerAdded = 'true';
                finalizeBtn.addEventListener('click', submitSealInspection);
            }
        }

        evaluateFinalize();
    }

    window.initializeSealValidation = setupUI;

    document.addEventListener('change', (e) => {
        if (e.target && e.target.classList && typeof e.target.classList.contains === 'function' && e.target.classList.contains('seal-reject-reason-select')) {
            if (typeof window.evaluateSealFinalizeState === 'function') window.evaluateSealFinalizeState();
            saveSealDraft();
        }
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setupUI);
    } else {
        setupUI();
    }
})();

function submitSpacerInspection() {
  const workerId = document.getElementById('spacer-worker-id').value.trim();
  const make = document.getElementById('spacer-make').value;
  const okBtn = document.getElementById('btn-spacer-accept');
  const isRejected = okBtn && !okBtn.classList.contains('active');

  const confirmMsg = isRejected ? "Are you sure this is rejected?" : "Are you sure you want to finalize this Spacer?";
  const ok = confirm(confirmMsg);
  if (!ok) return;

  const selects = document.querySelectorAll('.spacer-reject-reason-select');
  const reasons = isRejected ? Array.from(selects).map(s => s.value).filter(v => v !== "").join(', ') : '';
  const remarks = isRejected ? document.getElementById('spacer-reject-remarks').value.trim() : '';

  const payload = {
    accepted_cones: 0,
    rejected_cones: 0,
    accepted_spacers: isRejected ? 0 : 1,
    rejected_spacers: isRejected ? 1 : 0,
    accepted_seals: 0,
    rejected_seals: 0
  };

  apiJson('/api/bulk-inventory/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  .then(data => {
    if (data && data.success) {
      showToast('Spacer inspection saved successfully!', 'success');

      // Save to memory and local storage
      if (!Array.isArray(state.bulkInventoryLogs)) {
        state.bulkInventoryLogs = [];
      }
      state.bulkInventoryLogs.push({
        id: data.id || ('bulk-' + Date.now()),
        timestamp: Date.now(),
        acceptedCones: 0,
        rejectedCones: 0,
        acceptedSpacers: payload.accepted_spacers,
        rejectedSpacers: payload.rejected_spacers,
        acceptedSeals: 0,
        rejectedSeals: 0
      });
      localStorage.setItem('ctrb_tracker_bulk_inventory_logs', JSON.stringify(state.bulkInventoryLogs));

      if (isRejected) {
        const rejPayload = {
          id: 'rej-' + Date.now() + Math.random().toString(36).slice(2, 6),
          date: new Date().toISOString().split('T')[0],
          ctrbNo: 'SPACER-SPARE',
          make: make,
          component: 'Spacer',
          defect: `${reasons} (${remarks || ''}) (Scrapped by ${workerId})`,
          phase: 'Spacer Inspection',
          jobId: '',
          ctrbId: '',
          jobNo: 0,
          quantity: 1,
          defectivePart: 'Spacer',
          defectReason: reasons,
          remarks: remarks,
          operatorId: workerId,
          componentSource: 'Spare/Pipeline'
        };
        state.rejections.push(rejPayload);
        saveToStorage();
        apiJson('/api/rejections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(rejPayload)
        }).catch(err => {
          console.error('Spacer rejection sync error:', err);
          showToast(`Rejection sync error: ${err.message}`, 'danger');
        });
      }

      // Reset form
      document.getElementById('spacer-make').value = '';
      setSpacerInspectStatus('ok');
      const reasonsContainer = document.getElementById('spacer-reasons-container');
      if (reasonsContainer) {
        const rows = reasonsContainer.querySelectorAll('.spacer-reason-row');
        for (let i = 1; i < rows.length; i++) {
          rows[i].remove();
        }
        const select = reasonsContainer.querySelector('select');
        if (select) select.value = '';
      }
      const remarksEl = document.getElementById('spacer-reject-remarks');
      if (remarksEl) remarksEl.value = '';
      
      localStorage.removeItem('draft_spacer');
      updateBulkCountersUI();
    } else {
      showToast('Failed to save spacer: ' + data.error, 'danger');
    }
  })
  .catch(err => {
    console.error(err);
    showToast('Failed to save spacer. Offline mode active.', 'warning');
  });
}
window.submitSpacerInspection = submitSpacerInspection;

function submitSealInspection() {
  const workerId = document.getElementById('seal-worker-id').value.trim();
  const make = document.getElementById('seal-make').value;
  const okBtn = document.getElementById('btn-seal-accept');
  const isRejected = okBtn && !okBtn.classList.contains('active');

  const confirmMsg = isRejected ? "Are you sure this is rejected?" : "Are you sure you want to finalize this Seal?";
  const ok = confirm(confirmMsg);
  if (!ok) return;

  const selects = document.querySelectorAll('.seal-reject-reason-select');
  const reasons = isRejected ? Array.from(selects).map(s => s.value).filter(v => v !== "").join(', ') : '';
  const remarks = isRejected ? document.getElementById('seal-reject-remarks').value.trim() : '';

  const payload = {
    accepted_cones: 0,
    rejected_cones: 0,
    accepted_spacers: 0,
    rejected_spacers: 0,
    accepted_seals: isRejected ? 0 : 1,
    rejected_seals: isRejected ? 1 : 0
  };

  apiJson('/api/bulk-inventory/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  .then(data => {
    if (data && data.success) {
      showToast('Seal inspection saved successfully!', 'success');

      // Save to memory and local storage
      if (!Array.isArray(state.bulkInventoryLogs)) {
        state.bulkInventoryLogs = [];
      }
      state.bulkInventoryLogs.push({
        id: data.id || ('bulk-' + Date.now()),
        timestamp: Date.now(),
        acceptedCones: 0,
        rejectedCones: 0,
        acceptedSpacers: 0,
        rejectedSpacers: 0,
        acceptedSeals: payload.accepted_seals,
        rejectedSeals: payload.rejected_seals
      });
      localStorage.setItem('ctrb_tracker_bulk_inventory_logs', JSON.stringify(state.bulkInventoryLogs));

      if (isRejected) {
        const rejPayload = {
          id: 'rej-' + Date.now() + Math.random().toString(36).slice(2, 6),
          date: new Date().toISOString().split('T')[0],
          ctrbNo: 'SEAL-SPARE',
          make: make,
          component: 'Seal Wear Ring',
          defect: `${reasons} (${remarks || ''}) (Scrapped by ${workerId})`,
          phase: 'Seal Inspection',
          jobId: '',
          ctrbId: '',
          jobNo: 0,
          quantity: 1,
          defectivePart: 'Seal',
          defectReason: reasons,
          remarks: remarks,
          operatorId: workerId,
          componentSource: 'Spare/Pipeline'
        };
        state.rejections.push(rejPayload);
        saveToStorage();
        apiJson('/api/rejections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(rejPayload)
        }).catch(err => {
          console.error('Seal rejection sync error:', err);
          showToast(`Rejection sync error: ${err.message}`, 'danger');
        });
      }

      // Reset form
      document.getElementById('seal-make').value = '';
      setSealInspectStatus('ok');
      const reasonsContainer = document.getElementById('seal-reasons-container');
      if (reasonsContainer) {
        const rows = reasonsContainer.querySelectorAll('.seal-reason-row');
        for (let i = 1; i < rows.length; i++) {
          rows[i].remove();
        }
        const select = reasonsContainer.querySelector('select');
        if (select) select.value = '';
      }
      const remarksEl = document.getElementById('seal-reject-remarks');
      if (remarksEl) remarksEl.value = '';
      
      localStorage.removeItem('draft_seal');
      updateBulkCountersUI();
    } else {
      showToast('Failed to save seal: ' + data.error, 'danger');
    }
  })
  .catch(err => {
    console.error(err);
    showToast('Failed to save seal. Offline mode active.', 'warning');
  });
}
window.submitSealInspection = submitSealInspection;


