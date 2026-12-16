/* ==========================================================================
   SUPER ADMIN (HIGHER AUTHORITY) EXECUTIVE PORTAL
   Read-Only Traceability, Date-Wise Logs & Custom Report Generator
   ========================================================================== */
(function () {
  const MAKE_COLORS = {
    TIMKEN: '#d97706',
    SKF: '#059669',
    FAG: '#dc2626',
    NBC: '#2563eb',
    KOYO: '#7c3aed',
    OTHER: '#64748b'
  };

  function makeColor(make) {
    const k = String(make || '').toUpperCase();
    return MAKE_COLORS[k] || MAKE_COLORS.OTHER;
  }

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString('en-IN');
  }

  function notify(msg, type = 'info') {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type);
    }
  }

  function computePresetRange(preset) {
    const today = new Date();
    const toIso = (d) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };
    const end = toIso(today);
    if (preset === 'all') return { startDate: '', endDate: '' };
    if (preset === 'today') return { startDate: end, endDate: end };
    const startObj = new Date(today);
    if (preset === '15d') startObj.setDate(today.getDate() - 15);
    else if (preset === '1m') startObj.setMonth(today.getMonth() - 1);
    else if (preset === '1y') startObj.setFullYear(today.getFullYear() - 1);
    return { startDate: toIso(startObj), endDate: end };
  }

  // Chart.js v4 inline plugin: prints exact count on every bar segment + total at bar tip
  const saBarValueLabelsPlugin = {
    id: 'saBarValueLabels',
    afterDatasetsDraw(chart) {
      const { ctx, data, config } = chart;
      const isHorizontal = config && config.options && config.options.indexAxis === 'y';
      ctx.save();
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.textBaseline = 'middle';

      const totals = new Array((data.labels || []).length).fill(0);
      const maxTips = new Array((data.labels || []).length).fill(isHorizontal ? 0 : Infinity);

      data.datasets.forEach((ds, dsIdx) => {
        const meta = chart.getDatasetMeta(dsIdx);
        if (meta.hidden) return;
        meta.data.forEach((bar, i) => {
          const val = Number(ds.data[i] || 0);
          totals[i] += val;
          if (!val) return;
          const props = bar.getProps(['x', 'y', 'base', 'width', 'height'], true);
          if (isHorizontal) {
            const segW = Math.abs(props.x - props.base);
            if (props.x > maxTips[i]) maxTips[i] = props.x;
            if (segW >= 24) {
              ctx.fillStyle = '#ffffff';
              ctx.textAlign = 'center';
              ctx.fillText(fmtNum(val), (props.x + props.base) / 2, props.y);
            }
          } else {
            const segH = Math.abs(props.base - props.y);
            if (props.y < maxTips[i]) maxTips[i] = props.y;
            if (segH >= 18) {
              ctx.fillStyle = '#ffffff';
              ctx.textAlign = 'center';
              ctx.fillText(fmtNum(val), props.x, (props.y + props.base) / 2);
            }
          }
        });
      });

      // Draw total label outside each bar when multiple stacked datasets exist
      if (data.datasets.length > 1) {
        const firstMeta = chart.getDatasetMeta(0);
        if (firstMeta && firstMeta.data) {
          ctx.fillStyle = '#0f2942';
          ctx.font = '800 11px Inter, system-ui, sans-serif';
          firstMeta.data.forEach((bar, i) => {
            if (!totals[i]) return;
            const props = bar.getProps(['x', 'y'], true);
            if (isHorizontal) {
              ctx.textAlign = 'left';
              ctx.fillText(`Total: ${fmtNum(totals[i])}`, maxTips[i] + 6, props.y);
            } else {
              ctx.textAlign = 'center';
              ctx.fillText(fmtNum(totals[i]), props.x, Math.max(12, maxTips[i] - 10));
            }
          });
        }
      }
      ctx.restore();
    }
  };

  const state = {
    initialized: false,
    currentDossier: null,
    currentDateLogs: null,
    activeLogsSubtab: 'hot-axles',
    currentReport: null,
    reportChart: null,
    searchDebounce: null
  };

  async function apiGet(url) {
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // ========================================================================
  // ONE-CLICK SHARING & DOWNLOADS (DEMO-READY: MAILTO + COPY + EML + XLSX + CSV + PDF)
  // ========================================================================
  function openEmailShareModal(subject, bodyText) {
    const modal = document.getElementById('sa-email-share-modal');
    const subjEl = document.getElementById('sa-email-subject');
    const bodyEl = document.getElementById('sa-email-body');
    if (!modal || !subjEl || !bodyEl) return;
    subjEl.value = subject;
    bodyEl.value = bodyText;
    modal.style.display = 'flex';
    if (window.lucide) window.lucide.createIcons();
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  }

  function exportExcel(filename, sheets, meta) {
    if (typeof XLSX === 'undefined') {
      notify('Excel library not loaded.', 'danger');
      return;
    }
    const wb = XLSX.utils.book_new();
    const nowStr = new Date().toLocaleString('en-IN');
    sheets.forEach(({ name, rows }) => {
      const colCount = Math.max(1, ...rows.map(r => (r || []).length));
      const fullRows = [];
      let headerOffset = 0;
      if (meta && meta.title) {
        fullRows.push(['INDIAN RAILWAYS — WAGON REPAIR WORKSHOP, JHANSI (NCR)']);
        fullRows.push([meta.title]);
        fullRows.push([`Period: ${meta.period || 'All Time'}   |   Generated On: ${nowStr}`]);
        fullRows.push([]);
        headerOffset = 4;
      }
      rows.forEach(r => fullRows.push(r));
      const ws = XLSX.utils.aoa_to_sheet(fullRows);
      if (headerOffset && colCount > 1) {
        ws['!merges'] = [
          { s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } },
          { s: { r: 1, c: 0 }, e: { r: 1, c: colCount - 1 } },
          { s: { r: 2, c: 0 }, e: { r: 2, c: colCount - 1 } }
        ];
      }
      // Auto-fit column widths so nothing truncates or shows ###
      const colWidths = [];
      for (let c = 0; c < colCount; c++) {
        let maxLen = 10;
        for (let r = headerOffset; r < fullRows.length; r++) {
          const val = fullRows[r] && fullRows[r][c] != null ? String(fullRows[r][c]) : '';
          if (val.length + 3 > maxLen) maxLen = Math.min(44, val.length + 3);
        }
        colWidths.push({ wch: maxLen });
      }
      ws['!cols'] = colWidths;
      XLSX.utils.book_append_sheet(wb, ws, String(name || 'Report').slice(0, 31));
    });
    XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
    notify(`Downloaded ${filename}`, 'success');
  }

  function printCleanA4Document(title, innerHtml) {
    const printHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${esc(title)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', system-ui, Arial, sans-serif; color: #0f172a; margin: 0; padding: 0; background: #fff; font-size: 12px; line-height: 1.45; }
    .sa-pdf-letterhead { border-bottom: 2.5px solid #0f2942; padding-bottom: 10px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-end; }
    .sa-pdf-chart-frame { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; margin-bottom: 16px; text-align: center; page-break-inside: avoid; break-inside: avoid; }
    .sa-pdf-chart-frame img { max-width: 100%; height: auto; max-height: 112mm; object-fit: contain; display: block; margin: 0 auto; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11.5px; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; break-inside: avoid; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
    th { background: #f1f5f9; color: #0f2942; font-weight: 700; }
    .sa-pdf-footer { margin-top: 20px; padding-top: 12px; border-top: 1px solid #94a3b8; display: flex; justify-content: space-between; font-size: 11px; color: #475569; page-break-inside: avoid; }
    .no-print { display: none !important; }
  </style>
</head>
<body>${innerHtml}</body>
</html>`;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(printHtml);
    doc.close();
    setTimeout(() => {
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } finally {
        setTimeout(() => document.body.removeChild(iframe), 1200);
      }
    }, 250);
  }

  function openExportPreviewModal(payload, initialMode = 'pdf') {
    const modal = document.getElementById('sa-export-preview-modal');
    const titleEl = document.getElementById('sa-preview-modal-title');
    const bodyEl = document.getElementById('sa-preview-body');
    const tabPdf = document.getElementById('btn-sa-preview-tab-pdf');
    const tabExcel = document.getElementById('btn-sa-preview-tab-excel');
    const btnDlPdf = document.getElementById('btn-sa-preview-download-pdf');
    const btnDlExcel = document.getElementById('btn-sa-preview-download-excel');
    const btnClose = document.getElementById('btn-sa-preview-close');
    if (!modal || !bodyEl) return;

    let mode = initialMode;
    let activeSheetIdx = 0;
    const nowStr = new Date().toLocaleString('en-IN');
    const user = getSessionUser();
    const userStr = user ? `${user.username} (${formatRoleLabel(user.role)})` : 'SUPER-ADMIN';
    if (titleEl) titleEl.textContent = `Preview: ${payload.title}`;

    const buildPdfSheetHtml = () => {
      const chartHtml = payload.chartDataUrl
        ? `<div class="sa-pdf-chart-frame"><img src="${payload.chartDataUrl}" alt="Report Chart"></div>`
        : '';
      const tablesHtml = payload.customPdfHtml || payload.sheets.map(sh => {
        const headerRow = sh.rows[0] || [];
        const dataRows = sh.rows.slice(1);
        return `
          <h4 style="margin:14px 0 8px; color:#0f2942; font-size:0.96rem;">${esc(sh.fullTitle || sh.name)}</h4>
          <table class="sa-register-table">
            <thead><tr>${headerRow.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
            <tbody>
              ${dataRows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}
            </tbody>
          </table>
        `;
      }).join('');

      return `
        <div class="sa-pdf-preview-sheet">
          <div class="sa-pdf-letterhead">
            <div>
              <div style="font-size:0.82rem; font-weight:700; color:#475569; letter-spacing:0.6px; text-transform:uppercase;">Indian Railways · North Central Railway</div>
              <div style="font-size:1.25rem; font-weight:800; color:#0f2942; margin-top:2px;">Wagon Repair Workshop, Jhansi — CTRB Overhaul System</div>
              <div style="font-size:1.02rem; font-weight:700; color:#1d4ed8; margin-top:4px;">${esc(payload.title)}</div>
            </div>
            <div style="text-align:right; font-size:0.84rem; color:#334155;">
              <div><strong>Period:</strong> ${esc(payload.period || 'All Time')}</div>
              <div><strong>Generated:</strong> ${esc(nowStr)}</div>
              <div><strong>Officer:</strong> ${esc(userStr)}</div>
            </div>
          </div>
          ${chartHtml}
          ${tablesHtml}
          <div class="sa-pdf-footer">
            <div>Prepared By: _______________________</div>
            <div>Checked By (SSE/In-Charge): _______________________</div>
            <div>Approved By (Dy. CME / CWM): _______________________</div>
          </div>
        </div>
      `;
    };

    const buildExcelPreviewHtml = () => {
      const sh = payload.sheets[activeSheetIdx] || payload.sheets[0] || { name: 'Report', rows: [] };
      const colCount = Math.max(1, ...sh.rows.map(r => (r || []).length));
      const tabsHtml = payload.sheets.length > 1
        ? `<div class="sa-excel-sheet-tabs">${payload.sheets.map((s, idx) => `<button type="button" class="sa-excel-sheet-tab ${idx === activeSheetIdx ? 'active' : ''}" data-sh="${idx}">${esc(s.name)}</button>`).join('')}</div>`
        : '';
      const previewRows = sh.rows.slice(0, 100);
      return `
        <div class="sa-excel-preview-wrap">
          ${tabsHtml}
          <div style="overflow:auto;">
            <table class="sa-excel-preview-table">
              <tbody>
                <tr class="xl-title"><td colspan="${colCount}">INDIAN RAILWAYS — WAGON REPAIR WORKSHOP, JHANSI (NCR)</td></tr>
                <tr class="xl-subtitle"><td colspan="${colCount}">${esc(payload.title)} &nbsp;|&nbsp; Period: ${esc(payload.period || 'All Time')} &nbsp;|&nbsp; Generated: ${esc(nowStr)}</td></tr>
                ${previewRows.map((row, idx) => {
                  const isHdr = idx === 0;
                  const isTotal = !isHdr && String(row[0] || '').toUpperCase().includes('TOTAL');
                  const cls = isHdr ? 'xl-header' : (isTotal ? 'xl-total' : '');
                  return `<tr class="${cls}">${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
          ${sh.rows.length > 100 ? `<p style="margin:10px 0 0; font-size:0.84rem; color:#475569;">Showing first 100 rows in preview. Full ${sh.rows.length} rows will be included in the downloaded Excel file.</p>` : ''}
        </div>
      `;
    };

    const render = () => {
      tabPdf.classList.toggle('active', mode === 'pdf');
      tabExcel.classList.toggle('active', mode === 'excel');
      bodyEl.innerHTML = mode === 'pdf' ? buildPdfSheetHtml() : buildExcelPreviewHtml();
      bodyEl.querySelectorAll('.sa-excel-sheet-tab').forEach(btn => {
        btn.onclick = () => {
          activeSheetIdx = Number(btn.getAttribute('data-sh') || 0);
          render();
        };
      });
    };

    tabPdf.onclick = () => { mode = 'pdf'; render(); };
    tabExcel.onclick = () => { mode = 'excel'; render(); };
    btnClose.onclick = () => { modal.style.display = 'none'; };
    btnDlPdf.onclick = () => printCleanA4Document(payload.filenameBase || payload.title, buildPdfSheetHtml());
    btnDlExcel.onclick = () => exportExcel(`${payload.filenameBase || 'CTRB_Report'}.xlsx`, payload.sheets, { title: payload.title, period: payload.period });

    render();
    modal.style.display = 'flex';
    if (window.lucide) window.lucide.createIcons();
  }

  function exportCsv(filename, rows) {
    const csv = rows.map(r => r.map(cell => {
      const s = String(cell == null ? '' : cell).replace(/"/g, '""');
      return `"${s}"`;
    }).join(',')).join('\r\n');
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename.endsWith('.csv') ? filename : `${filename}.csv`);
    notify(`Downloaded ${filename}`, 'success');
  }

  function triggerPdfPrint(docTitle) {
    const prevTitle = document.title;
    document.title = docTitle || 'Indian Railways CTRB Executive Report';
    window.print();
    setTimeout(() => { document.title = prevTitle; }, 500);
  }

  function getSessionUser() {
    try {
      const raw = localStorage.getItem('ctrb_tracker_session');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function formatRoleLabel(role) {
    if (role === 'super_admin') return 'Super Admin';
    if (role === 'admin') return 'Admin (SSE Incharge)';
    return role || 'Authorized Officer';
  }

  function canReportHotAxle() {
    const u = getSessionUser();
    return Boolean(u && (u.role === 'admin' || u.role === 'super_admin'));
  }

  function showAlreadyReportedModal(info) {
    const modal = document.getElementById('hot-axle-already-modal');
    const body = document.getElementById('ha-already-modal-body');
    if (!modal || !body) {
      alert(`Axle ${info.axleNo || ''} has already been reported as a Hot Axle by ${info.reportedBy || 'Unknown'} (${formatRoleLabel(info.reportedRole)}).`);
      return;
    }
    body.innerHTML = `
      <p style="margin:0 0 12px;">
        Axle <strong>${esc(info.axleNo || info.wheelNo || '')}</strong>
        ${info.wheelNo ? `(Wheelset <strong>${esc(info.wheelNo)}</strong>)` : ''}
        has <strong>already been added to Hot Axle logs</strong>.
      </p>
      <div style="background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px; padding:12px 14px; font-size:0.93rem;">
        <div><strong>Reported By:</strong> ${esc(info.reportedBy || 'Historical Workshop Log')} (${esc(formatRoleLabel(info.reportedRole))})</div>
        <div><strong>Reported On:</strong> ${esc(info.reportedAt || info.reportedDate || 'N/A')}</div>
        ${info.cause ? `<div><strong>Cause:</strong> ${esc(info.cause)}</div>` : ''}
        ${info.depot ? `<div><strong>Depot:</strong> ${esc(info.depot)}</div>` : ''}
      </div>
    `;
    modal.style.display = 'flex';
    const close = () => { modal.style.display = 'none'; };
    const btnOk = document.getElementById('btn-ha-already-ok');
    const btnX = document.getElementById('btn-ha-already-close');
    if (btnOk) btnOk.onclick = close;
    if (btnX) btnX.onclick = close;
    if (window.lucide) window.lucide.createIcons();
  }

  function openHotAxleReportFlow(target, onSuccess) {
    const user = getSessionUser();
    if (!user || (user.role !== 'admin' && user.role !== 'super_admin')) {
      notify('Only Admin or Super Admin can report a Hot Axle.', 'danger');
      return;
    }

    if (target && target.isHotAxle) {
      showAlreadyReportedModal({
        axleNo: target.axleNo,
        wheelNo: target.wheelNo,
        reportedBy: target.hotAxleReportedBy || target.reportedBy || 'Historical Workshop Log',
        reportedRole: target.hotAxleReportedRole || target.reportedRole || 'admin',
        reportedAt: target.hotAxleReportedAt || target.hotAxleReportedDate || target.reportedDate,
        cause: target.failureCause || target.cause,
        depot: target.depot
      });
      return;
    }

    const modal = document.getElementById('hot-axle-report-modal');
    const targetText = document.getElementById('ha-report-target-text');
    const causeEl = document.getElementById('ha-report-cause');
    const depotEl = document.getElementById('ha-report-depot');
    const remarksEl = document.getElementById('ha-report-remarks');
    const btnConfirm = document.getElementById('btn-ha-report-confirm');
    const btnCancel = document.getElementById('btn-ha-report-cancel');
    const btnClose = document.getElementById('btn-ha-report-close');
    if (!modal || !btnConfirm) return;

    if (targetText) {
      targetText.innerHTML = `Are you sure you want to report Axle <strong>${esc(target.axleNo)}</strong> (Wheelset <strong>${esc(target.wheelNo)}</strong>) as a <strong>Hot Axle</strong>? This will be logged under <strong>${esc(user.username)}</strong> (${esc(formatRoleLabel(user.role))}).`;
    }
    if (remarksEl) remarksEl.value = '';
    modal.style.display = 'flex';
    if (window.lucide) window.lucide.createIcons();

    const closeModal = () => { modal.style.display = 'none'; };
    if (btnCancel) btnCancel.onclick = closeModal;
    if (btnClose) btnClose.onclick = closeModal;

    btnConfirm.disabled = false;
    btnConfirm.onclick = async () => {
      btnConfirm.disabled = true;
      try {
        const res = await fetch('/api/hot-axle/report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            axleOrWheel: target.axleNo || target.wheelNo,
            cause: causeEl ? causeEl.value : 'Bearing Overheating',
            depot: depotEl ? depotEl.value : 'JHSW',
            remarks: remarksEl ? remarksEl.value.trim() : '',
            reportedBy: user.username,
            reportedRole: user.role
          })
        });
        const data = await res.json().catch(() => ({}));
        closeModal();
        if (res.status === 409 && data.alreadyReported) {
          showAlreadyReportedModal(data);
          return;
        }
        if (!res.ok) {
          notify(data.error || 'Failed to report Hot Axle.', 'danger');
          return;
        }
        notify(`Axle ${data.axleNo} reported as Hot Axle by ${data.reportedBy}.`, 'success');
        loadQuickHotAxleChips();
        if (typeof onSuccess === 'function') onSuccess(data);
      } catch (err) {
        closeModal();
        notify(err.message || 'Network error while reporting Hot Axle.', 'danger');
      } finally {
        btnConfirm.disabled = false;
      }
    };
  }

  // Expose shared reporter for Admin (app.js) and Super Admin
  window.HotAxleReporter = {
    canReport: canReportHotAxle,
    openReportFlow: openHotAxleReportFlow,
    showAlreadyReportedModal
  };

  // ========================================================================
  // SECTION 1: HOT AXLE INQUIRY & CLEAN PROGRESSIVE-DISCLOSURE DOSSIER
  // ========================================================================
  function resetToBlankSearch() {
    state.currentDossier = null;
    const inp = document.getElementById('sa-axle-search-input');
    const sel = document.getElementById('sa-recent-hot-axle-select');
    const ac = document.getElementById('sa-axle-autocomplete');
    const out = document.getElementById('sa-dossier-output');
    if (inp) inp.value = '';
    if (sel) sel.value = '';
    if (ac) ac.style.display = 'none';
    if (out) {
      out.innerHTML = `
        <div class="sa-empty-state">
          Search an Axle Number above or choose a reported Hot Axle from the list to view its wheelset and bearing records.
        </div>
      `;
    }
    if (inp) inp.focus();
  }

  async function loadQuickHotAxleChips() {
    const sel = document.getElementById('sa-recent-hot-axle-select');
    if (!sel) return;
    try {
      const rows = await apiGet('/api/super-admin/axle-search?hotAxleOnly=1&manualOnly=1');
      if (!rows.length) {
        sel.innerHTML = '<option value="">— No Hot Axles reported yet —</option>';
        return;
      }
      const opts = ['<option value="">— Choose from reported Hot Axles —</option>'];
      rows.slice(0, 20).forEach(r => {
        const dt = r.hot_axle_reported_at || r.hot_axle_reported_date || '';
        const by = r.hot_axle_reported_by ? ` · By ${r.hot_axle_reported_by}` : '';
        opts.push(`<option value="${esc(r.axle_no)}">${esc(r.axle_no)} · Wheel ${esc(r.wheel_no)} · ${esc(r.failureCause || 'Hot Axle')}${esc(by)} (${esc(dt)})</option>`);
      });
      sel.innerHTML = opts.join('');
      sel.onchange = () => {
        if (!sel.value) return;
        const inp = document.getElementById('sa-axle-search-input');
        if (inp) inp.value = sel.value;
        loadAxleDossier(sel.value);
      };
    } catch (err) {
      sel.innerHTML = `<option value="">Unable to load reported hot axles</option>`;
    }
  }

  async function runAxleAutocomplete(query) {
    const ac = document.getElementById('sa-axle-autocomplete');
    if (!ac) return;
    try {
      const rows = await apiGet(`/api/super-admin/axle-search?q=${encodeURIComponent(query)}`);
      if (!rows.length) {
        ac.innerHTML = '<div class="sa-ac-item" style="color:var(--text-secondary); cursor:default;">No matching axle, wheel, or CTRB found.</div>';
        ac.style.display = 'block';
        return;
      }
      ac.innerHTML = rows.slice(0, 10).map(r => `
        <div class="sa-ac-item" data-axle="${esc(r.axle_no || r.wheel_no)}">
          <div>
            <strong style="font-size:0.95rem;">${esc(r.axle_no)}</strong>
            <span style="color:var(--text-secondary);"> &nbsp;·&nbsp; Wheel: ${esc(r.wheel_no)}</span>
            <div style="font-size:0.84rem; color:var(--text-secondary); margin-top:2px;">
              Left: ${esc(r.ctrb_left)} (${esc(r.make_l)}) &nbsp;|&nbsp; Right: ${esc(r.ctrb_right)} (${esc(r.make_r)})
            </div>
          </div>
          <div>
            ${r.status === 'hot_axle'
              ? `<span class="sa-status-tag hot">Hot Axle</span>`
              : `<span class="sa-status-tag normal">Normal</span>`}
          </div>
        </div>
      `).join('');
      ac.style.display = 'block';
      ac.querySelectorAll('.sa-ac-item[data-axle]').forEach(el => {
        el.onclick = () => {
          const val = el.getAttribute('data-axle');
          const inp = document.getElementById('sa-axle-search-input');
          if (inp) inp.value = val;
          ac.style.display = 'none';
          loadAxleDossier(val);
        };
      });
    } catch (err) {
      ac.style.display = 'none';
    }
  }

  function renderCtrbRegisterHtml(c, otherSideKey, otherSideLabel) {
    if (!c) {
      return `<div class="sa-detail-sheet"><p style="margin:0; color:var(--text-secondary);">No bearing record found for this side.</p></div>`;
    }

    const jds = (c.dimensions && c.dimensions.journalDiaMm && c.dimensions.journalDiaMm.length)
      ? c.dimensions.journalDiaMm.map(v => `${v} mm`).join('  /  ')
      : 'Within RDSO Specification';

    const conesRows = (c.cones || []).map(cn => `
      <tr>
        <td><strong>${esc(cn.position)}</strong></td>
        <td>${esc(cn.make)}</td>
        <td>${esc(cn.mfgDate)}</td>
        <td><strong>${esc(cn.source)}</strong></td>
        <td>${esc(String(cn.bakerResult || 'Passed').toUpperCase())}</td>
      </tr>
    `).join('');

    const mustChangeRows = (c.mustChangeParts || []).map(p => `
      <tr>
        <td><strong>${esc(p.item)}</strong></td>
        <td>${p.qty} pcs</td>
        <td>${esc(p.make)}</td>
        <td>Replaced</td>
      </tr>
    `).join('');

    const switchBtn = otherSideKey
      ? `<button type="button" class="btn btn-secondary sa-switch-side-btn no-print" data-side="${esc(otherSideKey)}">View ${esc(otherSideLabel)} Details →</button>`
      : '';

    return `
      <div class="sa-detail-sheet">
        <div class="sa-detail-sheet-header">
          <div>
            <div class="sa-detail-eyebrow">${esc(c.side)} — Complete Bearing Record</div>
            <h3 class="sa-detail-title">${esc(c.ctrbId)} &nbsp;(${esc(c.make)} · Class ${esc(c.ctrbClass)})</h3>
          </div>
          ${switchBtn}
        </div>

        <!-- Table 1: Bearing, Grease & Dimensions -->
        <div class="sa-register-section">
          <h4 class="sa-register-heading">1. Bearing Details, Grease &amp; Mounting Dimensions</h4>
          <table class="sa-register-table">
            <tbody>
              <tr>
                <th>CTRB Number</th><td><strong>${esc(c.ctrbId)}</strong></td>
                <th>Make &amp; Class</th><td>${esc(c.make)} (Class ${esc(c.ctrbClass)})</td>
              </tr>
              <tr>
                <th>Manufacturing Date &amp; Age</th><td>${esc(c.mfgDate)} ${c.ageYears != null ? `(${c.ageYears} years)` : ''}</td>
                <th>Overhaul Date &amp; Visit</th><td>${esc(c.overhaulDate)} (Job #${c.latestJobNo})</td>
              </tr>
              <tr>
                <th>Cup Condition / Baker Test</th><td>${esc(c.cup.source)} — ${esc(String(c.cup.bakerResult || 'Passed').toUpperCase())}</td>
                <th>Grease Make &amp; Quantity</th><td><strong>${esc(c.grease.make)}</strong> (${esc(c.grease.weightGrams)} grams)</td>
              </tr>
              <tr>
                <th>Lateral Play</th><td>${c.dimensions.lateralPlayMm != null ? `${c.dimensions.lateralPlayMm} mm` : 'N/A'}</td>
                <th>Mounting Press Tonnage</th><td>${c.dimensions.mountingPressTon != null ? `${c.dimensions.mountingPressTon} Tonnes` : 'N/A'}</td>
              </tr>
              <tr>
                <th>Shoulder Diameter</th><td>${c.dimensions.shoulderDiaMm != null ? `${c.dimensions.shoulderDiaMm} mm` : 'N/A'}</td>
                <th>Journal Diameters (J1 / J2 / J3)</th><td>${esc(jds)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Table 2: Cones Assembled -->
        <div class="sa-register-section">
          <h4 class="sa-register-heading">2. Cones Assembled</h4>
          <table class="sa-register-table">
            <thead>
              <tr>
                <th>Position</th>
                <th>Make</th>
                <th>Mfg Date</th>
                <th>Condition (New / Refurbished)</th>
                <th>Baker Check</th>
              </tr>
            </thead>
            <tbody>${conesRows}</tbody>
          </table>
        </div>

        <!-- Table 3: Must-Change Parts Replaced -->
        <div class="sa-register-section">
          <h4 class="sa-register-heading">3. Must-Change Items Replaced (RDSO G-81)</h4>
          <table class="sa-register-table">
            <thead>
              <tr>
                <th>Part Name</th>
                <th>Quantity</th>
                <th>Make / Specification</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>${mustChangeRows}</tbody>
          </table>
        </div>

        <!-- Table 4: Responsible Staff -->
        <div class="sa-register-section">
          <h4 class="sa-register-heading">4. Staff Accountability (Who Assembled &amp; In-Charge)</h4>
          <table class="sa-register-table">
            <tbody>
              <tr>
                <th>Assembled By</th><td><strong>${esc(c.personnel.assembledBy)}</strong></td>
                <th>SSE / In-Charge</th><td><strong>${esc(c.personnel.inCharge)}</strong></td>
              </tr>
              <tr>
                <th>Wheel Mounted By</th><td>${esc(c.personnel.mountedBy)}</td>
                <th>Baker Roundness Operator</th><td>${esc(c.personnel.bakerOperator)}</td>
              </tr>
              <tr>
                <th>Visual Inspector</th><td>${esc(c.personnel.visualInspector)}</td>
                <th>Registered By</th><td>${esc(c.personnel.registeredBy)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function buildDossierEmailText(d) {
    const w = d.wheelset;
    const fmtSide = (c) => {
      if (!c) return '  Not Recorded';
      const cones = (c.cones || []).map(x => `${x.position}: ${x.make} (Mfg ${x.mfgDate}, ${x.source})`).join('; ');
      const parts = (c.mustChangeParts || []).map(p => `${p.qty}x ${p.item} [${p.make}]`).join('; ');
      return [
        `  CTRB ID: ${c.ctrbId} | Make: ${c.make} | Mfg: ${c.mfgDate} (${c.ageYears ?? 'N/A'} yrs) | Job #${c.latestJobNo}`,
        `  Grease: ${c.grease.make} (${c.grease.weightGrams} g) | Lateral Play: ${c.dimensions.lateralPlayMm ?? 'N/A'} mm | Press: ${c.dimensions.mountingPressTon ?? 'N/A'} T`,
        `  Cones: ${cones}`,
        `  Must-Change Items: ${parts}`,
        `  Personnel: Assembled By ${c.personnel.assembledBy} | In-Charge ${c.personnel.inCharge} | Mounted By ${c.personnel.mountedBy} | Baker ${c.personnel.bakerOperator}`
      ].join('\n');
    };
    return [
      `INDIAN RAILWAYS — WAGON REPAIR WORKSHOP, JHANSI (NCR)`,
      `EXECUTIVE AXLE & CTRB TRACEABILITY DOSSIER`,
      `============================================================`,
      `Status       : ${w.isHotAxle ? `HOT AXLE REPORTED (${w.hotAxleReportedDate || w.mountDate}) — Cause: ${w.failureCause || 'Under Inquiry'}` : 'NORMAL IN SERVICE'}`,
      `Axle Number  : ${w.axleNo}`,
      `Wheel Number : ${w.wheelNo}`,
      `Mount Date   : ${w.mountDate} | Depot: ${w.depot || 'JHSW'}${w.timeSincePoh ? ` | Time Since POH: ${w.timeSincePoh}` : ''}`,
      ``,
      `LEFT SIDE CTRB:`,
      fmtSide(d.leftCtrb),
      ``,
      `RIGHT SIDE CTRB:`,
      fmtSide(d.rightCtrb),
      ``,
      `Generated from CTRB Overhaul Lifecycle Tracker (Super Admin Portal).`
    ].join('\n');
  }

  function exportDossierExcel(d) {
    const w = d.wheelset;
    const rows = [
      ['Indian Railways — Wagon Repair Workshop, Jhansi (NCR)'],
      ['Axle & CTRB Traceability Dossier'],
      [],
      ['Axle No', w.axleNo, 'Wheel No', w.wheelNo],
      ['Status', w.isHotAxle ? 'HOT AXLE' : 'NORMAL', 'Mount Date', w.mountDate],
      ['Hot Axle Date', w.hotAxleReportedDate || 'N/A', 'Failure Cause', w.failureCause || 'N/A'],
      [],
      ['Side', 'CTRB ID', 'Make', 'Mfg Date', 'Age (Yrs)', 'Grease Make', 'Grease (g)', 'Lateral Play (mm)', 'Press (T)', 'Cone 1', 'Cone 2', 'Must-Change Replaced', 'Assembled By', 'SSE In-Charge', 'Mounted By']
    ];
    [d.leftCtrb, d.rightCtrb].forEach(c => {
      if (!c) return;
      const c1 = c.cones[0] ? `${c.cones[0].make} (${c.cones[0].mfgDate}, ${c.cones[0].source})` : 'N/A';
      const c2 = c.cones[1] ? `${c.cones[1].make} (${c.cones[1].mfgDate}, ${c.cones[1].source})` : 'N/A';
      rows.push([
        c.side, c.ctrbId, c.make, c.mfgDate, c.ageYears ?? '',
        c.grease.make, c.grease.weightGrams, c.dimensions.lateralPlayMm ?? '', c.dimensions.mountingPressTon ?? '',
        c1, c2, '2 Seals, 3 Cap Screws, 1 Locking Plate',
        c.personnel.assembledBy, c.personnel.inCharge, c.personnel.mountedBy
      ]);
    });
    exportExcel(`Axle_Dossier_${w.axleNo}.xlsx`, [{ name: 'Axle Dossier', rows }]);
  }

  function selectCtrbSide(side) {
    const d = state.currentDossier;
    if (!d) return;
    document.querySelectorAll('.sa-ctrb-selector-card').forEach(el => {
      const isMatch = el.getAttribute('data-side') === side;
      el.classList.toggle('selected', isMatch);
      const cue = el.querySelector('.sa-selector-cue');
      if (cue) cue.textContent = isMatch ? 'Showing details below' : 'Click to view full details →';
    });
    const detailWrap = document.getElementById('sa-selected-ctrb-detail');
    if (!detailWrap) return;
    if (side === 'left') {
      detailWrap.innerHTML = renderCtrbRegisterHtml(d.leftCtrb, 'right', 'Right Side CTRB');
    } else {
      detailWrap.innerHTML = renderCtrbRegisterHtml(d.rightCtrb, 'left', 'Left Side CTRB');
    }
    const switchBtn = detailWrap.querySelector('.sa-switch-side-btn');
    if (switchBtn) {
      switchBtn.onclick = () => selectCtrbSide(switchBtn.getAttribute('data-side'));
    }
    detailWrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function loadAxleDossier(key) {
    const out = document.getElementById('sa-dossier-output');
    if (!out || !key) return;
    out.innerHTML = `<div class="sa-empty-state">Searching records for <strong>${esc(key)}</strong>...</div>`;
    try {
      const d = await apiGet(`/api/super-admin/axle-dossier/${encodeURIComponent(key)}`);
      state.currentDossier = d;
      const w = d.wheelset;
      const L = d.leftCtrb;
      const R = d.rightCtrb;

      const selectorCard = (sideKey, sideLabel, c) => `
        <button type="button" class="sa-ctrb-selector-card" data-side="${sideKey}">
          <div class="sa-selector-side">${sideLabel}</div>
          <div class="sa-selector-id">${c ? esc(c.ctrbId) : 'Not Recorded'}</div>
          <div class="sa-selector-meta">
            ${c ? `Make: <strong>${esc(c.make)}</strong> &nbsp;·&nbsp; Mfg: <strong>${esc(c.mfgDate)}</strong> &nbsp;·&nbsp; Class ${esc(c.ctrbClass)}` : 'No bearing data'}
          </div>
          <div class="sa-selector-cue">Click to view full details →</div>
        </button>
      `;

      const showReportBtn = canReportHotAxle();
      const reportBtnHtml = showReportBtn
        ? `<button type="button" class="btn btn-sm" id="btn-sa-report-hot-axle" style="background:${w.isHotAxle ? '#fee2e2' : '#dc2626'}; color:${w.isHotAxle ? '#991b1b' : '#ffffff'}; border:1px solid #dc2626; font-weight:600;">
             <i data-lucide="alert-triangle" style="width:15px; height:15px;"></i> ${w.isHotAxle ? 'Reported as Hot Axle' : 'Report to Hot Axle'}
           </button>`
        : '';

      out.innerHTML = `
        <div class="no-print" style="margin-bottom:14px;">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-sa-back-to-search" style="font-weight:600;">
            ← Back to Search
          </button>
        </div>

        <!-- Step 1: Clean Wheelset Summary -->
        <div class="sa-wheelset-summary-card ${w.isHotAxle ? 'is-hot-axle' : ''}">
          <div class="sa-wheelset-header">
            <div>
              <span class="sa-status-tag ${w.isHotAxle ? 'hot' : 'normal'}">
                ${w.isHotAxle ? 'Hot Axle Reported' : 'Normal In Service'}
              </span>
              <h3 class="sa-wheelset-title">Axle ${esc(w.axleNo)} &nbsp;·&nbsp; Wheelset ${esc(w.wheelNo)}</h3>
            </div>
            <div class="sa-action-btns no-print">
              ${reportBtnHtml}
              <button type="button" class="btn btn-primary btn-sm" id="btn-sa-dossier-email">
                <i data-lucide="mail" style="width:15px; height:15px;"></i> Share Mail
              </button>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-sa-dossier-pdf">
                <i data-lucide="printer" style="width:15px; height:15px;"></i> Download PDF
              </button>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-sa-dossier-excel">
                <i data-lucide="file-spreadsheet" style="width:15px; height:15px;"></i> Excel
              </button>
            </div>
          </div>

          <table class="sa-register-table sa-wheelset-table">
            <tbody>
              <tr>
                <th>Axle Number</th><td><strong>${esc(w.axleNo)}</strong></td>
                <th>Wheelset Number</th><td><strong>${esc(w.wheelNo)}</strong></td>
              </tr>
              <tr>
                <th>Mounting Date</th><td>${esc(w.mountDate)}</td>
                <th>Mounted By</th><td>${esc(w.mountingWorkerId)}</td>
              </tr>
              ${w.isHotAxle ? `
              <tr>
                <th>Hot Axle Reported On</th><td style="color:#b91c1c; font-weight:700;">${esc(w.hotAxleReportedAt || w.hotAxleReportedDate || w.mountDate)}</td>
                <th>Reported By</th><td style="color:#b91c1c; font-weight:700;">${esc(w.hotAxleReportedBy || 'Historical Workshop Log')}${w.hotAxleReportedRole ? ` (${esc(formatRoleLabel(w.hotAxleReportedRole))})` : ''}</td>
              </tr>
              <tr>
                <th>Failure Cause &amp; Depot</th><td colspan="3" style="color:#b91c1c; font-weight:700;">${esc(w.failureCause)} (${esc(w.depot)}${w.timeSincePoh ? ` · ${esc(w.timeSincePoh)}` : ''})${w.hotAxleRemarks ? ` — ${esc(w.hotAxleRemarks)}` : ''}</td>
              </tr>
              ` : ''}
            </tbody>
          </table>
        </div>

        <!-- Step 2: Two Clean Clickable CTRB Cards (Left & Right) -->
        <div class="sa-selector-heading">Mounted Bearings on This Wheelset — Click Either CTRB to View Full Details</div>
        <div class="sa-ctrb-selector-grid">
          ${selectorCard('left', 'Left Side CTRB', L)}
          ${selectorCard('right', 'Right Side CTRB', R)}
        </div>

        <!-- Step 3: Single Selected CTRB Register (Revealed on Click) -->
        <div id="sa-selected-ctrb-detail" style="margin-top:20px;">
          <div class="sa-empty-state no-print">
            Click on the <strong>Left Side CTRB</strong> or <strong>Right Side CTRB</strong> box above to inspect its full parts, cones, grease, dimensions, and staff details.
          </div>
        </div>

        <!-- Print-Only Full Register (ensures PDF includes both Left & Right bearings cleanly) -->
        <div class="sa-print-only-full">
          ${renderCtrbRegisterHtml(L, null, '')}
          ${renderCtrbRegisterHtml(R, null, '')}
        </div>
      `;

      const backBtn = document.getElementById('btn-sa-back-to-search');
      if (backBtn) backBtn.onclick = resetToBlankSearch;

      const reportBtn = document.getElementById('btn-sa-report-hot-axle');
      if (reportBtn) {
        reportBtn.onclick = () => {
          openHotAxleReportFlow(w, () => loadAxleDossier(w.axleNo || w.wheelNo));
        };
      }

      out.querySelectorAll('.sa-ctrb-selector-card').forEach(btn => {
        btn.onclick = () => selectCtrbSide(btn.getAttribute('data-side'));
      });

      const buildDossierPreviewPayload = () => {
        const rows = [
          ['Side', 'CTRB ID', 'Make', 'Mfg Date', 'Age (Yrs)', 'Grease Make', 'Grease (g)', 'Lateral Play (mm)', 'Press (T)', 'Cone 1', 'Cone 2', 'Must-Change Replaced', 'Assembled By', 'SSE In-Charge', 'Mounted By']
        ];
        [d.leftCtrb, d.rightCtrb].forEach(c => {
          if (!c) return;
          const c1 = c.cones[0] ? `${c.cones[0].make} (${c.cones[0].mfgDate}, ${c.cones[0].source})` : 'N/A';
          const c2 = c.cones[1] ? `${c.cones[1].make} (${c.cones[1].mfgDate}, ${c.cones[1].source})` : 'N/A';
          rows.push([
            c.side, c.ctrbId, c.make, c.mfgDate, c.ageYears ?? '',
            c.grease.make, c.grease.weightGrams, c.dimensions.lateralPlayMm ?? '', c.dimensions.mountingPressTon ?? '',
            c1, c2, '2 Seals, 3 Cap Screws, 1 Locking Plate',
            c.personnel.assembledBy, c.personnel.inCharge, c.personnel.mountedBy
          ]);
        });
        const wsSummaryHtml = `
          <table class="sa-register-table" style="margin-bottom:16px;">
            <tbody>
              <tr><th>Axle Number</th><td><strong>${esc(w.axleNo)}</strong></td><th>Wheelset Number</th><td><strong>${esc(w.wheelNo)}</strong></td></tr>
              <tr><th>Mounting Date</th><td>${esc(w.mountDate)}</td><th>Mounted By</th><td>${esc(w.mountingWorkerId)}</td></tr>
              <tr><th>Status</th><td><strong>${w.isHotAxle ? 'HOT AXLE REPORTED' : 'Normal In Service'}</strong></td><th>Reported By</th><td>${w.isHotAxle ? esc(w.hotAxleReportedBy || 'Historical Log') : '—'}</td></tr>
              ${w.isHotAxle ? `<tr><th>Failure Cause &amp; Depot</th><td colspan="3">${esc(w.failureCause)} (${esc(w.depot)}) ${w.hotAxleRemarks ? '— ' + esc(w.hotAxleRemarks) : ''}</td></tr>` : ''}
            </tbody>
          </table>
          ${renderCtrbRegisterHtml(d.leftCtrb, null, '')}
          <div style="height:14px;"></div>
          ${renderCtrbRegisterHtml(d.rightCtrb, null, '')}
        `;
        return {
          title: `${w.isHotAxle ? 'Hot Axle Traceability Dossier' : 'Wheelset Traceability Dossier'} — Axle ${w.axleNo}`,
          period: `Mounted ${w.mountDate}`,
          filenameBase: `Axle_Dossier_${w.axleNo}`,
          chartDataUrl: null,
          customPdfHtml: wsSummaryHtml,
          sheets: [{ name: 'Axle Dossier', rows }]
        };
      };

      document.getElementById('btn-sa-dossier-email').onclick = () => {
        const subj = `${w.isHotAxle ? '[HOT AXLE INQUIRY]' : '[WHEELSET DOSSIER]'} Axle ${w.axleNo} / Wheel ${w.wheelNo} — Jhansi Workshop`;
        openEmailShareModal(subj, buildDossierEmailText(d));
      };
      document.getElementById('btn-sa-dossier-pdf').onclick = () => openExportPreviewModal(buildDossierPreviewPayload(), 'pdf');
      document.getElementById('btn-sa-dossier-excel').onclick = () => openExportPreviewModal(buildDossierPreviewPayload(), 'excel');
      if (window.lucide) window.lucide.createIcons();
    } catch (err) {
      out.innerHTML = `<div class="sa-empty-state" style="color:var(--danger); border-color:#fecaca;">${esc(err.message)}</div>`;
    }
  }

  // ========================================================================
  // SECTION 2: DATE-WISE EXECUTIVE LOGS
  // ========================================================================
  async function loadDateWiseLogs(startDate, endDate) {
    const kpiWrap = document.getElementById('sa-date-logs-kpis');
    const tblWrap = document.getElementById('sa-date-logs-table-wrap');
    if (!kpiWrap || !tblWrap) return;

    kpiWrap.innerHTML = '<div class="panel-card" style="grid-column:1/-1; text-align:center;">Loading executive logs...</div>';
    try {
      const qs = startDate && endDate ? `?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}` : '';
      const data = await apiGet(`/api/super-admin/date-logs${qs}`);
      state.currentDateLogs = data;
      const k = data.kpis;

      kpiWrap.innerHTML = `
        <div class="sa-kpi-card">
          <div class="sa-kpi-label">CTRBs Overhauled</div>
          <div class="sa-kpi-value">${fmtNum(k.totalCtrbsOverhauled)}</div>
          <div class="sa-kpi-sub">Mounted: ${fmtNum(k.mountedCtrbs)} · In Progress: ${fmtNum(k.inProgressCtrbs)}</div>
        </div>
        <div class="sa-kpi-card success">
          <div class="sa-kpi-label">Wheelsets Mounted</div>
          <div class="sa-kpi-value">${fmtNum(k.wheelsetsMounted)}</div>
          <div class="sa-kpi-sub">Paired Left + Right CTRBs</div>
        </div>
        <div class="sa-kpi-card danger">
          <div class="sa-kpi-label">Hot Axles Reported</div>
          <div class="sa-kpi-value">${fmtNum(k.hotAxlesReported)}</div>
          <div class="sa-kpi-sub">Click any axle below for full dossier</div>
        </div>
        <div class="sa-kpi-card warning">
          <div class="sa-kpi-label">Total Rejections</div>
          <div class="sa-kpi-value">${fmtNum(k.totalRejections)}</div>
          <div class="sa-kpi-sub">Cups: ${fmtNum(k.cupRejections)} · Cones: ${fmtNum(k.coneRejections)}</div>
        </div>
        <div class="sa-kpi-card">
          <div class="sa-kpi-label">Must-Change Parts Issued</div>
          <div class="sa-kpi-value">${fmtNum(k.mustChangePartsReplaced)}</div>
          <div class="sa-kpi-sub">Seals: ${fmtNum(k.sealsReplaced)} · Screws: ${fmtNum(k.capScrewsReplaced)} · Plates: ${fmtNum(k.lockingPlatesReplaced)}</div>
        </div>
        <div class="sa-kpi-card success">
          <div class="sa-kpi-label">Grease Consumed</div>
          <div class="sa-kpi-value">${fmtNum(k.greaseConsumedKg)} kg</div>
          <div class="sa-kpi-sub">RDSO G-81 (370–410g / CTRB)</div>
        </div>
      `;

      renderDateLogsSubtab();
    } catch (err) {
      kpiWrap.innerHTML = `<div class="panel-card" style="grid-column:1/-1; color:var(--danger);">${esc(err.message)}</div>`;
    }
  }

  function renderDateLogsSubtab() {
    const tblWrap = document.getElementById('sa-date-logs-table-wrap');
    const data = state.currentDateLogs;
    if (!tblWrap || !data) return;

    if (state.activeLogsSubtab === 'hot-axles') {
      if (!data.hotAxles.length) {
        tblWrap.innerHTML = '<p style="color:var(--text-secondary); padding:12px 0;">No Hot Axle incidents in the selected date range.</p>';
        return;
      }
      tblWrap.innerHTML = `
        <div class="table-container">
          <table>
            <thead>
              <tr>
                <th>Reported Date</th>
                <th>Axle Number</th>
                <th>Wheel Number</th>
                <th>Failure Cause</th>
                <th>Depot / Time</th>
                <th>Left &amp; Right CTRBs</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${data.hotAxles.map(r => `
                <tr>
                  <td>${esc(r.hot_axle_reported_date || r.mount_date)}</td>
                  <td><strong>${esc(r.axle_no)}</strong></td>
                  <td>${esc(r.wheel_no)}</td>
                  <td><span class="sa-badge-hot">${esc(r.failureCause)}</span></td>
                  <td>${esc(r.depot)} · ${esc(r.timeSincePoh)}</td>
                  <td style="font-size:0.8rem;">L: ${esc(r.ctrb_left)} (${esc(r.make_l)})<br>R: ${esc(r.ctrb_right)} (${esc(r.make_r)})</td>
                  <td><button type="button" class="btn btn-primary btn-sm sa-jump-axle" data-axle="${esc(r.axle_no)}">Inspect Dossier</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (state.activeLogsSubtab === 'rejections') {
      tblWrap.innerHTML = `
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap:16px;">
          <div class="table-container">
            <table>
              <thead><tr><th>Component</th><th>Rejected Count</th></tr></thead>
              <tbody>
                ${data.rejectionsByComponent.map(r => `<tr><td><strong>${esc(r.compGroup)}</strong></td><td>${fmtNum(r.count)}</td></tr>`).join('') || '<tr><td colspan="2">No rejections in period.</td></tr>'}
              </tbody>
            </table>
          </div>
          <div class="table-container">
            <table>
              <thead><tr><th>Top Defect Reason</th><th>Make</th><th>Count</th></tr></thead>
              <tbody>
                ${data.topDefects.map(r => `<tr><td>${esc(r.reason)}</td><td><strong>${esc(r.make)}</strong></td><td>${fmtNum(r.count)}</td></tr>`).join('') || '<tr><td colspan="3">No defects in period.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      tblWrap.innerHTML = `
        <div class="table-container">
          <table>
            <thead>
              <tr>
                <th>Mount Date</th>
                <th>Axle Number</th>
                <th>Wheel Number</th>
                <th>Left CTRB</th>
                <th>Right CTRB</th>
                <th>Status</th>
                <th>Inspect</th>
              </tr>
            </thead>
            <tbody>
              ${data.recentMounts.map(r => `
                <tr>
                  <td>${esc(r.mount_date)}</td>
                  <td><strong>${esc(r.axle_no)}</strong></td>
                  <td>${esc(r.wheel_no)}</td>
                  <td>${esc(r.ctrb_left)} (${esc(r.make_l)})</td>
                  <td>${esc(r.ctrb_right)} (${esc(r.make_r)})</td>
                  <td>${r.status === 'hot_axle' ? '<span class="sa-badge-hot">HOT AXLE</span>' : '<span class="sa-badge-normal">NORMAL</span>'}</td>
                  <td><button type="button" class="btn btn-secondary btn-sm sa-jump-axle" data-axle="${esc(r.axle_no)}">Dossier</button></td>
                </tr>
              `).join('') || '<tr><td colspan="7">No wheelsets mounted in period.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    }

    tblWrap.querySelectorAll('.sa-jump-axle').forEach(btn => {
      btn.onclick = () => jumpToAxleDossier(btn.getAttribute('data-axle'));
    });
  }

  function jumpToAxleDossier(axleNo) {
    const nav = document.querySelector('.nav-menu .nav-item[data-section="sa-hot-axle"]');
    if (nav) nav.click();
    const inp = document.getElementById('sa-axle-search-input');
    if (inp) inp.value = axleNo;
    loadAxleDossier(axleNo);
  }

  // ========================================================================
  // SECTION 3: CUSTOM REPORT GENERATOR & CHARTS
  // ========================================================================
  function getSelectedReportMakes() {
    return Array.from(document.querySelectorAll('input[name="sa-report-make"]:checked')).map(el => el.value);
  }

  function destroyReportChart() {
    if (state.reportChart) {
      state.reportChart.destroy();
      state.reportChart = null;
    }
  }

  async function generateCustomReport() {
    const type = document.getElementById('sa-report-type')?.value || 'agewise_cup';
    const startDate = document.getElementById('sa-report-from')?.value || '';
    const endDate = document.getElementById('sa-report-to')?.value || '';
    const makes = getSelectedReportMakes();
    const out = document.getElementById('sa-report-output');
    if (!out) return;

    out.innerHTML = '<div class="panel-card" style="text-align:center; padding:30px;">Generating executive report...</div>';
    destroyReportChart();

    try {
      const qs = new URLSearchParams({ type });
      if (startDate && endDate) {
        qs.set('startDate', startDate);
        qs.set('endDate', endDate);
      }
      if (makes.length && makes.length < 5) {
        qs.set('makes', makes.join(','));
      }
      const data = await apiGet(`/api/super-admin/report?${qs.toString()}`);
      state.currentReport = data;
      renderCustomReportOutput(data);
    } catch (err) {
      out.innerHTML = `<div class="panel-card" style="color:var(--danger); padding:24px;">${esc(err.message)}</div>`;
    }
  }

  const REPORT_TITLES = {
    agewise_cup: 'Age-Wise Cup Received & Rejection (Make-Wise)',
    agewise_cone: 'Age-Wise Cone Received & Rejection (Make-Wise)',
    causewise_cup: 'Cause-Wise Cup Rejection Analysis (Make-Wise + %)',
    causewise_cone: 'Cause-Wise Cone Rejection Analysis (Make-Wise + %)',
    causewise_all: 'Cause-Wise All Component Rejections (Make-Wise + %)',
    component_summary: 'Component-Wise Rejection Summary',
    makewise_comparison: 'Make-Wise Quality & Rejection Rate Comparison',
    monthly_trend: 'Overhaul & Rejection Trend Over Time',
    new_vs_refurb_cones: 'New vs Refurbished Cone Usage by Make',
    hot_axle_causewise: 'Cause-Wise Hot Axle Report & Incident List',
    consumables_grease: 'Must-Change Parts & Grease Consumption',
    production_personnel: 'Overhaul Production & Staff Accountability'
  };

  const PALETTE = ['#1d4ed8', '#dc2626', '#059669', '#d97706', '#7c3aed', '#0891b2', '#be185d', '#475569'];

  function renderFlexibleChart(canvasEl, spec) {
    if (!canvasEl || !spec) return;
    destroyReportChart();
    const selStyle = document.getElementById('sa-chart-type')?.value || 'auto';
    const style = selStyle === 'auto' ? (spec.defaultStyle || 'stacked_bar') : selStyle;
    if (style === 'table_only') return;

    const ctx = canvasEl.getContext('2d');
    if (style === 'doughnut') {
      const labels = spec.doughnutLabels || spec.labels;
      const values = spec.doughnutValues || spec.labels.map((_, idx) =>
        spec.datasets.reduce((sum, ds) => sum + Number(ds.data[idx] || 0), 0)
      );
      const total = values.reduce((a, b) => a + b, 0) || 1;
      state.reportChart = new Chart(ctx, {
        type: 'doughnut',
        data: {
          labels: labels.map((l, i) => `${l}: ${fmtNum(values[i])} (${((values[i] / total) * 100).toFixed(1)}%)`),
          datasets: [{
            data: values,
            backgroundColor: labels.map((l, i) => MAKE_COLORS[String(l).toUpperCase()] || PALETTE[i % PALETTE.length]),
            borderWidth: 2,
            borderColor: '#ffffff'
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'right', labels: { font: { size: 13, weight: '600' }, padding: 14 } }
          }
        }
      });
      return;
    }

    if (style === 'line') {
      state.reportChart = new Chart(ctx, {
        type: 'line',
        data: {
          labels: spec.labels,
          datasets: spec.datasets.map((ds, i) => {
            const col = ds.backgroundColor && typeof ds.backgroundColor === 'string' ? ds.backgroundColor : PALETTE[i % PALETTE.length];
            return {
              label: ds.label,
              data: ds.data,
              borderColor: col,
              backgroundColor: col + '22',
              tension: 0.25,
              borderWidth: 2.5,
              pointRadius: 4,
              fill: false
            };
          })
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'top', labels: { font: { size: 13, weight: '600' } } } },
          scales: {
            x: { title: { display: true, text: spec.xTitle || '', font: { weight: '700' } } },
            y: { beginAtZero: true, title: { display: true, text: spec.yTitle || 'Count', font: { weight: '700' } } }
          }
        }
      });
      return;
    }

    const isHorizontal = style === 'horizontal_bar';
    const isStacked = style === 'stacked_bar' || (style === 'horizontal_bar' && spec.datasets.length > 1);
    state.reportChart = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: spec.labels,
        datasets: spec.datasets.map((ds, i) => ({
          ...ds,
          backgroundColor: ds.backgroundColor || PALETTE[i % PALETTE.length],
          borderRadius: 4
        }))
      },
      options: {
        indexAxis: isHorizontal ? 'y' : 'x',
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: isHorizontal ? { right: 90 } : { top: 22 } },
        plugins: {
          legend: { display: spec.datasets.length > 1, position: 'top', labels: { font: { size: 13, weight: '600' } } }
        },
        scales: {
          x: {
            stacked: isStacked,
            beginAtZero: true,
            title: { display: true, text: isHorizontal ? (spec.yTitle || 'Count') : (spec.xTitle || ''), font: { weight: '700' } }
          },
          y: {
            stacked: isStacked,
            beginAtZero: true,
            title: { display: true, text: isHorizontal ? (spec.xTitle || '') : (spec.yTitle || 'Count'), font: { weight: '700' } },
            ticks: { font: { size: 12, weight: '600' } }
          }
        }
      },
      plugins: [saBarValueLabelsPlugin]
    });
  }

  function renderCustomReportOutput(data) {
    const out = document.getElementById('sa-report-output');
    const periodLabel = data.dateRange && data.dateRange.startDate && data.dateRange.endDate
      ? `${data.dateRange.startDate} to ${data.dateRange.endDate}` : 'All 5 Years (Complete Dataset)';
    const chartStyle = document.getElementById('sa-chart-type')?.value || 'auto';
    const showChart = chartStyle !== 'table_only';

    const wrapChartBox = (title, subtitle, heightPx = 360) => showChart ? `
      <div class="sa-chart-box">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; margin-bottom:14px;">
          <div>
            <h3 style="margin:0; font-size:1.12rem; color:#0f2942;">${esc(title)}</h3>
            ${subtitle ? `<p style="margin:3px 0 0; font-size:0.86rem; color:#475569;">${subtitle}</p>` : ''}
          </div>
          <span style="font-size:0.88rem; color:#475569;">Period: <strong>${esc(periodLabel)}</strong></span>
        </div>
        <div style="height:${heightPx}px;"><canvas id="sa-report-canvas"></canvas></div>
      </div>
    ` : '';

    // 1 & 2. Age-Wise Cup / Cone Matrix
    if (data.type === 'agewise_cup' || data.type === 'agewise_cone') {
      const comp = data.component;
      const buckets = data.buckets;
      const coneBanner = data.coneUsage ? `
        <div class="sa-kpi-grid" style="margin-bottom:16px;">
          <div class="sa-kpi-card"><div class="sa-kpi-label">Total Cones Assembled</div><div class="sa-kpi-value">${fmtNum(data.coneUsage.totalConesAssembled)}</div></div>
          <div class="sa-kpi-card"><div class="sa-kpi-label">New Cones Used</div><div class="sa-kpi-value" style="color:#1d4ed8;">${fmtNum(data.coneUsage.newCones)}</div></div>
          <div class="sa-kpi-card success"><div class="sa-kpi-label">Refurbished Cones Used</div><div class="sa-kpi-value" style="color:#047857;">${fmtNum(data.coneUsage.refurbishedCones)}</div></div>
        </div>
      ` : '';

      out.innerHTML = `
        ${wrapChartBox(`Age-Wise ${comp} Rejection by Make`, `Total Received: <strong>${fmtNum(data.grandTotals.totalReceived)}</strong> · Total Rejected: <strong style="color:#b91c1c;">${fmtNum(data.grandTotals.totalRejected)} (${data.grandTotals.overallPct}%)</strong>`, 360)}
        ${coneBanner}
        <div class="panel-card">
          <h3 style="margin:0 0 12px; font-size:1.05rem; color:#0f2942;">Make-Wise ${esc(comp)} Received vs Rejected by Age Bracket</h3>
          <div class="table-container">
            <table class="sa-matrix-table">
              <thead>
                <tr>
                  <th rowspan="2">Make</th>
                  <th colspan="3">Below 10 yrs</th>
                  <th colspan="3">10–15 yrs</th>
                  <th colspan="3">15–20 yrs</th>
                  <th colspan="3">Above 20 yrs</th>
                  <th colspan="3">Total</th>
                </tr>
                <tr>${buckets.concat(['Total']).map(() => '<th>Rec.</th><th>Rej.</th><th>%</th>').join('')}</tr>
              </thead>
              <tbody>
                ${data.rows.map(r => `
                  <tr>
                    <td>${esc(r.make)}</td>
                    ${buckets.map(b => `<td>${fmtNum(r.buckets[b].received)}</td><td style="color:#b91c1c; font-weight:600;">${fmtNum(r.buckets[b].rejected)}</td><td>${r.buckets[b].pct}%</td>`).join('')}
                    <td><strong>${fmtNum(r.totalReceived)}</strong></td>
                    <td style="color:#b91c1c;"><strong>${fmtNum(r.totalRejected)}</strong></td>
                    <td><strong>${r.overallPct}%</strong></td>
                  </tr>
                `).join('')}
                <tr style="background:#f1f5f9; font-weight:700;">
                  <td>GRAND TOTAL</td>
                  ${buckets.map(b => `<td>${fmtNum(data.grandTotals.buckets[b].received)}</td><td style="color:#b91c1c;">${fmtNum(data.grandTotals.buckets[b].rejected)}</td><td>${data.grandTotals.buckets[b].pct}%</td>`).join('')}
                  <td>${fmtNum(data.grandTotals.totalReceived)}</td>
                  <td style="color:#b91c1c;">${fmtNum(data.grandTotals.totalRejected)}</td>
                  <td>${data.grandTotals.overallPct}%</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      `;

      renderFlexibleChart(document.getElementById('sa-report-canvas'), {
        defaultStyle: 'stacked_bar',
        labels: buckets,
        xTitle: 'Bearing Age Bracket',
        yTitle: `Rejected ${comp}s`,
        datasets: data.rows.map(r => ({
          label: r.make,
          data: buckets.map(b => r.buckets[b].rejected),
          backgroundColor: makeColor(r.make)
        }))
      });
      return;
    }

    // 3, 4, 5. Cause-Wise Cup / Cone / All Rejections
    if (data.type === 'causewise_cup' || data.type === 'causewise_cone' || data.type === 'causewise_all') {
      const causes = data.causes || [];
      const makes = data.makes || [];
      const chartHeight = Math.max(360, causes.length * 46);

      out.innerHTML = `
        ${wrapChartBox(`Cause-Wise ${data.component} Rejection — Make-Wise Breakdown`, `Total Rejected: <strong>${fmtNum(data.grandTotal)}</strong> · Reason with % share &amp; Make color-coding`, chartHeight)}
        <div class="panel-card">
          <div class="table-container">
            <table class="sa-matrix-table">
              <thead>
                <tr><th>Rejection Reason</th>${makes.map(mk => `<th>${esc(mk)}</th>`).join('')}<th>Total</th><th>% Share</th></tr>
              </thead>
              <tbody>
                ${causes.map(c => `
                  <tr>
                    <td>${esc(c.cause)}</td>
                    ${makes.map(mk => `<td>${fmtNum(c.byMake[mk] || 0)}</td>`).join('')}
                    <td><strong>${fmtNum(c.total)}</strong></td>
                    <td><strong>${c.pct}%</strong></td>
                  </tr>
                `).join('') || `<tr><td colspan="${makes.length + 3}">No rejections in selected range.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;

      renderFlexibleChart(document.getElementById('sa-report-canvas'), {
        defaultStyle: 'horizontal_bar',
        labels: causes.map(c => `${c.cause} (${c.pct}%)`),
        xTitle: 'Reason of Rejection (% Share)',
        yTitle: `Number of ${data.component}s Rejected`,
        datasets: makes.map(mk => ({
          label: mk,
          data: causes.map(c => c.byMake[mk] || 0),
          backgroundColor: makeColor(mk)
        }))
      });
      return;
    }

    // 6. Component-Wise Rejection Summary
    if (data.type === 'component_summary') {
      const comps = data.components || [];
      const makes = data.makes || [];
      out.innerHTML = `
        ${wrapChartBox('Component-Wise Rejection Summary', `Total Rejections: <strong>${fmtNum(data.grandTotal)}</strong> across all components`, 340)}
        <div class="panel-card">
          <div class="table-container">
            <table class="sa-matrix-table">
              <thead><tr><th>Component</th>${makes.map(mk => `<th>${esc(mk)}</th>`).join('')}<th>Total</th><th>% Share</th></tr></thead>
              <tbody>
                ${comps.map(c => `
                  <tr>
                    <td>${esc(c.component)}</td>
                    ${makes.map(mk => `<td>${fmtNum(c.byMake[mk] || 0)}</td>`).join('')}
                    <td><strong>${fmtNum(c.total)}</strong></td>
                    <td><strong>${c.pct}%</strong></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
      renderFlexibleChart(document.getElementById('sa-report-canvas'), {
        defaultStyle: 'horizontal_bar',
        labels: comps.map(c => `${c.component} (${c.pct}%)`),
        xTitle: 'Component',
        yTitle: 'Rejected Count',
        datasets: makes.map(mk => ({
          label: mk,
          data: comps.map(c => c.byMake[mk] || 0),
          backgroundColor: makeColor(mk)
        }))
      });
      return;
    }

    // 7. Make-Wise Overall Quality & Rejection Rate Comparison
    if (data.type === 'makewise_comparison') {
      const rows = data.rows || [];
      out.innerHTML = `
        ${wrapChartBox('Make-Wise Quality & Rejection Comparison', 'Overhauled Received vs Mounted vs Total Rejections across Bearing Makes', 360)}
        <div class="panel-card">
          <div class="table-container">
            <table class="sa-matrix-table">
              <thead>
                <tr><th>Make</th><th>Received</th><th>Mounted</th><th>Mount Rate %</th><th>Cup Rej.</th><th>Cup Rej. %</th><th>Cone Rej.</th><th>Total Rej.</th></tr>
              </thead>
              <tbody>
                ${rows.map(r => `
                  <tr>
                    <td>${esc(r.make)}</td>
                    <td>${fmtNum(r.received)}</td>
                    <td style="color:#047857; font-weight:700;">${fmtNum(r.mounted)}</td>
                    <td><strong>${r.mountRatePct}%</strong></td>
                    <td style="color:#b91c1c;">${fmtNum(r.cupRejected)}</td>
                    <td style="color:#b91c1c;"><strong>${r.cupRejPct}%</strong></td>
                    <td>${fmtNum(r.coneRejected)}</td>
                    <td><strong>${fmtNum(r.totalRejections)}</strong></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
      renderFlexibleChart(document.getElementById('sa-report-canvas'), {
        defaultStyle: 'grouped_bar',
        labels: rows.map(r => r.make),
        xTitle: 'Bearing Make',
        yTitle: 'Count',
        datasets: [
          { label: 'Received CTRBs', data: rows.map(r => r.received), backgroundColor: '#1d4ed8' },
          { label: 'Mounted CTRBs', data: rows.map(r => r.mounted), backgroundColor: '#059669' },
          { label: 'Total Rejections', data: rows.map(r => r.totalRejections), backgroundColor: '#dc2626' }
        ]
      });
      return;
    }

    // 8. Monthly / Yearly Trend
    if (data.type === 'monthly_trend') {
      const periods = data.periods || [];
      out.innerHTML = `
        ${wrapChartBox(`${data.granularity || 'Period'} Overhaul & Rejection Trend`, 'Overhauled CTRBs, Mounted CTRBs, and Rejections over time', 360)}
        <div class="panel-card">
          <div class="table-container">
            <table class="sa-matrix-table">
              <thead><tr><th>Period</th><th>CTRBs Overhauled</th><th>Mounted CTRBs</th><th>Total Rejections</th></tr></thead>
              <tbody>
                ${periods.map(p => `<tr><td>${esc(p.period)}</td><td>${fmtNum(p.overhauled)}</td><td style="color:#047857; font-weight:700;">${fmtNum(p.mounted)}</td><td style="color:#b91c1c; font-weight:700;">${fmtNum(p.rejections)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
      renderFlexibleChart(document.getElementById('sa-report-canvas'), {
        defaultStyle: 'line',
        labels: periods.map(p => p.period),
        xTitle: data.granularity || 'Period',
        yTitle: 'Count',
        datasets: [
          { label: 'CTRBs Overhauled', data: periods.map(p => p.overhauled), backgroundColor: '#1d4ed8' },
          { label: 'Mounted CTRBs', data: periods.map(p => p.mounted), backgroundColor: '#059669' },
          { label: 'Rejections', data: periods.map(p => p.rejections), backgroundColor: '#dc2626' }
        ]
      });
      return;
    }

    // 9. New vs Refurbished Cone Usage by Make
    if (data.type === 'new_vs_refurb_cones') {
      const rows = data.rows || [];
      out.innerHTML = `
        ${wrapChartBox('New vs Refurbished Cone Usage by Make', 'Comparison of brand-new cones vs refurbished cones assembled into mounted CTRBs', 340)}
        <div class="panel-card">
          <div class="table-container">
            <table class="sa-matrix-table">
              <thead><tr><th>Make</th><th>Mounted CTRBs</th><th>Total Cones Used</th><th>New Cones</th><th>Refurbished Cones</th><th>New Cone %</th></tr></thead>
              <tbody>
                ${rows.map(r => `<tr><td>${esc(r.make)}</td><td>${fmtNum(r.mountedCtrbs)}</td><td><strong>${fmtNum(r.totalCones)}</strong></td><td style="color:#1d4ed8; font-weight:700;">${fmtNum(r.newCones)}</td><td style="color:#047857; font-weight:700;">${fmtNum(r.refurbishedCones)}</td><td><strong>${r.newPct}%</strong></td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
      renderFlexibleChart(document.getElementById('sa-report-canvas'), {
        defaultStyle: 'stacked_bar',
        labels: rows.map(r => r.make),
        xTitle: 'Bearing Make',
        yTitle: 'Cones Assembled',
        datasets: [
          { label: 'New Cones', data: rows.map(r => r.newCones), backgroundColor: '#1d4ed8' },
          { label: 'Refurbished Cones', data: rows.map(r => r.refurbishedCones), backgroundColor: '#059669' }
        ]
      });
      return;
    }

    // 10. Hot Axle Cause-Wise Report
    if (data.type === 'hot_axle_causewise') {
      const cb = data.causeBreakdown || [];
      out.innerHTML = `
        ${wrapChartBox(`Cause-Wise Hot Axle Report (${fmtNum(data.totalHotAxles)} Incidents)`, 'Click any Axle below to open its full traceability dossier', 300)}
        <div class="panel-card">
          <h3 style="margin:0 0 12px; font-size:1.05rem; color:#0f2942;">Hot Axle Incident List</h3>
          <div class="table-container">
            <table>
              <thead>
                <tr><th>Reported Date</th><th>Axle No</th><th>Wheel No</th><th>Failure Cause</th><th>Depot</th><th>Time Since POH</th><th>Left / Right CTRB</th><th>Dossier</th></tr>
              </thead>
              <tbody>
                ${(data.incidents || []).map(r => `
                  <tr>
                    <td>${esc(r.hot_axle_reported_date || r.mount_date)}</td>
                    <td><strong>${esc(r.axle_no)}</strong></td>
                    <td>${esc(r.wheel_no)}</td>
                    <td><span class="sa-badge-hot">${esc(r.failureCause)}</span></td>
                    <td>${esc(r.depot)}</td>
                    <td>${esc(r.timeSincePoh)}</td>
                    <td style="font-size:0.82rem;">L: ${esc(r.ctrb_left)} (${esc(r.make_l)})<br>R: ${esc(r.ctrb_right)} (${esc(r.make_r)})</td>
                    <td><button type="button" class="btn btn-primary btn-sm sa-jump-axle" data-axle="${esc(r.axle_no)}">Inspect</button></td>
                  </tr>
                `).join('') || '<tr><td colspan="8">No hot axles found for the selected criteria.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
      out.querySelectorAll('.sa-jump-axle').forEach(btn => {
        btn.onclick = () => jumpToAxleDossier(btn.getAttribute('data-axle'));
      });
      renderFlexibleChart(document.getElementById('sa-report-canvas'), {
        defaultStyle: 'horizontal_bar',
        labels: cb.map(x => `${x.cause} (${x.pct}%)`),
        xTitle: 'Failure Cause (%)',
        yTitle: 'Number of Hot Axles',
        datasets: [{
          label: 'Hot Axle Incidents',
          data: cb.map(x => x.count),
          backgroundColor: ['#dc2626', '#ea580c', '#d97706', '#7c3aed']
        }]
      });
      return;
    }

    // 11. Must-Change Consumables & Grease
    if (data.type === 'consumables_grease') {
      const s = data.summary;
      out.innerHTML = `
        ${wrapChartBox('Must-Change Parts Replaced by Bearing Make', `Total Must-Change Parts: <strong>${fmtNum(s.totalMustChangeParts)}</strong> · Grease Consumed: <strong>${fmtNum(s.totalGreaseKg)} kg</strong>`, 320)}
        <div class="sa-kpi-grid" style="margin-bottom:16px;">
          <div class="sa-kpi-card"><div class="sa-kpi-label">CTRBs Processed</div><div class="sa-kpi-value">${fmtNum(s.totalCtrbs)}</div></div>
          <div class="sa-kpi-card"><div class="sa-kpi-label">Grease Seals (2/CTRB)</div><div class="sa-kpi-value">${fmtNum(s.seals)}</div></div>
          <div class="sa-kpi-card"><div class="sa-kpi-label">Cap Screws (3/CTRB)</div><div class="sa-kpi-value">${fmtNum(s.capScrews)}</div></div>
          <div class="sa-kpi-card"><div class="sa-kpi-label">Locking Plates (1/CTRB)</div><div class="sa-kpi-value">${fmtNum(s.lockingPlates)}</div></div>
          <div class="sa-kpi-card success"><div class="sa-kpi-label">Total Grease Consumed</div><div class="sa-kpi-value">${fmtNum(s.totalGreaseKg)} kg</div></div>
        </div>
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap:16px;">
          <div class="panel-card">
            <h3 style="margin:0 0 10px; font-size:1rem;">Must-Change Parts by Bearing Make</h3>
            <div class="table-container">
              <table class="sa-matrix-table">
                <thead><tr><th>Make</th><th>CTRBs</th><th>Seals</th><th>Cap Screws</th><th>Locking Plates</th><th>Total Parts</th></tr></thead>
                <tbody>
                  ${data.byMake.map(r => `<tr><td>${esc(r.make)}</td><td>${fmtNum(r.ctrbs)}</td><td>${fmtNum(r.seals)}</td><td>${fmtNum(r.capScrews)}</td><td>${fmtNum(r.lockingPlates)}</td><td><strong>${fmtNum(r.totalParts)}</strong></td></tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
          <div class="panel-card">
            <h3 style="margin:0 0 10px; font-size:1rem;">Grease Usage by Brand</h3>
            <div class="table-container">
              <table class="sa-matrix-table">
                <thead><tr><th>Grease Make</th><th>CTRBs Greased</th><th>Total Weight (kg)</th></tr></thead>
                <tbody>
                  ${data.byGreaseMake.map(r => `<tr><td>${esc(r.greaseMake)}</td><td>${fmtNum(r.ctrbsGreased)}</td><td><strong>${fmtNum(r.totalKg)} kg</strong></td></tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;
      renderFlexibleChart(document.getElementById('sa-report-canvas'), {
        defaultStyle: 'stacked_bar',
        labels: data.byMake.map(r => r.make),
        xTitle: 'Bearing Make',
        yTitle: 'Parts Replaced',
        datasets: [
          { label: 'Grease Seals', data: data.byMake.map(r => r.seals), backgroundColor: '#1d4ed8' },
          { label: 'Cap Screws', data: data.byMake.map(r => r.capScrews), backgroundColor: '#059669' },
          { label: 'Locking Plates', data: data.byMake.map(r => r.lockingPlates), backgroundColor: '#d97706' }
        ]
      });
      return;
    }

    // 12. Production & Personnel Accountability
    if (data.type === 'production_personnel') {
      out.innerHTML = `
        ${wrapChartBox('Overhaul Production by Bearing Make', 'Received vs Mounted vs Rejected across selected period', 320)}
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap:16px;">
          <div class="panel-card">
            <h3 style="margin:0 0 10px; font-size:1rem;">Overhaul Production by Make</h3>
            <div class="table-container">
              <table class="sa-matrix-table">
                <thead><tr><th>Make</th><th>Received</th><th>Mounted</th><th>Rejected</th><th>In Progress</th></tr></thead>
                <tbody>
                  ${data.byMake.map(r => `<tr><td>${esc(r.make)}</td><td>${fmtNum(r.totalReceived)}</td><td style="color:#047857; font-weight:700;">${fmtNum(r.mounted)}</td><td style="color:#b91c1c;">${fmtNum(r.rejected)}</td><td>${fmtNum(r.inProgress)}</td></tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
          <div class="panel-card">
            <h3 style="margin:0 0 10px; font-size:1rem;">Assembly &amp; In-Charge Accountability</h3>
            <div class="table-container">
              <table class="sa-matrix-table">
                <thead><tr><th>SSE / In-Charge</th><th>Assembled By</th><th>CTRBs Assembled &amp; Mounted</th></tr></thead>
                <tbody>
                  ${data.byPersonnel.map(r => `<tr><td><strong>${esc(r.inCharge)}</strong></td><td>${esc(r.assembledBy)}</td><td><strong>${fmtNum(r.ctrbsAssembled)}</strong></td></tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;
      renderFlexibleChart(document.getElementById('sa-report-canvas'), {
        defaultStyle: 'grouped_bar',
        labels: data.byMake.map(r => r.make),
        xTitle: 'Bearing Make',
        yTitle: 'CTRBs',
        datasets: [
          { label: 'Received', data: data.byMake.map(r => r.totalReceived), backgroundColor: '#1d4ed8' },
          { label: 'Mounted', data: data.byMake.map(r => r.mounted), backgroundColor: '#059669' },
          { label: 'Rejected', data: data.byMake.map(r => r.rejected), backgroundColor: '#dc2626' }
        ]
      });
    }
  }

  function buildCurrentReportTableRows(data) {
    if (!data) return [];
    if (data.type === 'agewise_cup' || data.type === 'agewise_cone') {
      const b = data.buckets;
      const header = ['Make'];
      b.forEach(bk => header.push(`${bk} Rec`, `${bk} Rej`, `${bk} %`));
      header.push('Total Rec', 'Total Rej', 'Overall %');
      const rows = [header];
      data.rows.forEach(r => {
        const line = [r.make];
        b.forEach(bk => line.push(r.buckets[bk].received, r.buckets[bk].rejected, `${r.buckets[bk].pct}%`));
        line.push(r.totalReceived, r.totalRejected, `${r.overallPct}%`);
        rows.push(line);
      });
      const gt = ['GRAND TOTAL'];
      b.forEach(bk => gt.push(data.grandTotals.buckets[bk].received, data.grandTotals.buckets[bk].rejected, `${data.grandTotals.buckets[bk].pct}%`));
      gt.push(data.grandTotals.totalReceived, data.grandTotals.totalRejected, `${data.grandTotals.overallPct}%`);
      rows.push(gt);
      return rows;
    }
    if (data.type.startsWith('causewise_')) {
      const header = ['Rejection Reason', ...data.makes, 'Total', '% Share'];
      const rows = [header];
      data.causes.forEach(c => {
        rows.push([c.cause, ...data.makes.map(mk => c.byMake[mk] || 0), c.total, `${c.pct}%`]);
      });
      return rows;
    }
    if (data.type === 'component_summary') {
      const rows = [['Component', ...data.makes, 'Total', '% Share']];
      data.components.forEach(c => rows.push([c.component, ...data.makes.map(mk => c.byMake[mk] || 0), c.total, `${c.pct}%`]));
      return rows;
    }
    if (data.type === 'makewise_comparison') {
      const rows = [['Make', 'Received', 'Mounted', 'Mount Rate %', 'Cup Rejected', 'Cup Rej %', 'Cone Rejected', 'Total Rejections']];
      data.rows.forEach(r => rows.push([r.make, r.received, r.mounted, `${r.mountRatePct}%`, r.cupRejected, `${r.cupRejPct}%`, r.coneRejected, r.totalRejections]));
      return rows;
    }
    if (data.type === 'monthly_trend') {
      const rows = [['Period', 'CTRBs Overhauled', 'Mounted CTRBs', 'Total Rejections']];
      data.periods.forEach(p => rows.push([p.period, p.overhauled, p.mounted, p.rejections]));
      return rows;
    }
    if (data.type === 'new_vs_refurb_cones') {
      const rows = [['Make', 'Mounted CTRBs', 'Total Cones Used', 'New Cones', 'Refurbished Cones', 'New Cone %']];
      data.rows.forEach(r => rows.push([r.make, r.mountedCtrbs, r.totalCones, r.newCones, r.refurbishedCones, `${r.newPct}%`]));
      return rows;
    }
    if (data.type === 'hot_axle_causewise') {
      const rows = [['Reported Date', 'Axle No', 'Wheel No', 'Failure Cause', 'Depot', 'Time Since POH', 'Left CTRB', 'Right CTRB']];
      data.incidents.forEach(r => rows.push([r.hot_axle_reported_date || r.mount_date, r.axle_no, r.wheel_no, r.failureCause, r.depot, r.timeSincePoh, `${r.ctrb_left} (${r.make_l})`, `${r.ctrb_right} (${r.make_r})`]));
      return rows;
    }
    if (data.type === 'consumables_grease') {
      const rows = [['Make', 'CTRBs', 'Seals', 'Cap Screws', 'Locking Plates', 'Total Must-Change Parts']];
      data.byMake.forEach(r => rows.push([r.make, r.ctrbs, r.seals, r.capScrews, r.lockingPlates, r.totalParts]));
      return rows;
    }
    if (data.type === 'production_personnel') {
      const rows = [['SSE In-Charge', 'Assembled By', 'CTRBs Assembled & Mounted']];
      data.byPersonnel.forEach(r => rows.push([r.inCharge, r.assembledBy, r.ctrbsAssembled]));
      return rows;
    }
    return [];
  }

  function buildReportPreviewPayload() {
    const data = state.currentReport;
    if (!data) return null;
    const period = data.dateRange && data.dateRange.startDate && data.dateRange.endDate
      ? `${data.dateRange.startDate} to ${data.dateRange.endDate}` : 'All 5 Years (Complete Dataset)';
    const canvas = document.getElementById('sa-report-canvas');
    let chartDataUrl = null;
    if (canvas && state.reportChart) {
      try { chartDataUrl = canvas.toDataURL('image/png', 1.0); } catch (_) {}
    }
    const title = REPORT_TITLES[data.type] || data.type.replace(/_/g, ' ').toUpperCase();
    const sheets = [{ name: title.slice(0, 31), fullTitle: title, rows: buildCurrentReportTableRows(data) }];
    if (data.type === 'consumables_grease' && data.byGreaseMake) {
      sheets.push({
        name: 'Grease By Brand',
        rows: [['Grease Brand', 'CTRBs Greased', 'Total Weight (kg)'], ...data.byGreaseMake.map(g => [g.greaseMake, g.ctrbsGreased, g.totalKg])]
      });
    }
    if (data.type === 'production_personnel' && data.byMake) {
      sheets.unshift({
        name: 'Production By Make',
        rows: [['Make', 'Received', 'Mounted', 'Rejected', 'In Progress'], ...data.byMake.map(m => [m.make, m.totalReceived, m.mounted, m.rejected, m.inProgress])]
      });
    }
    return {
      title,
      period,
      filenameBase: `CTRB_Report_${data.type}`,
      chartDataUrl,
      sheets
    };
  }

  function buildReportEmailSummary(data) {
    const period = data.dateRange && data.dateRange.startDate && data.dateRange.endDate
      ? `${data.dateRange.startDate} to ${data.dateRange.endDate}` : 'All 5 Years';
    const rows = buildCurrentReportTableRows(data);
    const preview = rows.slice(0, 18).map(r => r.join(' | ')).join('\n');
    return [
      `INDIAN RAILWAYS — WAGON REPAIR WORKSHOP, JHANSI (NCR)`,
      `EXECUTIVE REPORT: ${data.type.toUpperCase().replace(/_/g, ' ')}`,
      `Period: ${period}`,
      `============================================================`,
      preview,
      rows.length > 18 ? `... (${rows.length - 18} more rows available in Excel/CSV export)` : '',
      ``,
      `Generated from CTRB Overhaul Lifecycle Tracker (Super Admin Portal).`
    ].filter(Boolean).join('\n');
  }

  // ========================================================================
  // INITIALIZATION & EVENT BINDINGS
  // ========================================================================
  function bindEventsOnce() {
    if (state.initialized) return;
    state.initialized = true;

    // 1. Hot Axle Search
    const searchInput = document.getElementById('sa-axle-search-input');
    const ac = document.getElementById('sa-axle-autocomplete');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        clearTimeout(state.searchDebounce);
        state.searchDebounce = setTimeout(() => runAxleAutocomplete(searchInput.value.trim()), 180);
      });
      searchInput.addEventListener('focus', () => {
        runAxleAutocomplete(searchInput.value.trim());
      });
      searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (ac) ac.style.display = 'none';
          loadAxleDossier(searchInput.value.trim());
        }
      });
    }
    document.addEventListener('click', (e) => {
      if (ac && searchInput && !ac.contains(e.target) && e.target !== searchInput) {
        ac.style.display = 'none';
      }
    });
    const btnSearch = document.getElementById('btn-sa-axle-search');
    if (btnSearch) {
      btnSearch.onclick = () => {
        if (ac) ac.style.display = 'none';
        loadAxleDossier(searchInput ? searchInput.value.trim() : '');
      };
    }

    // 2. Date-Wise Logs Presets & Actions
    const logsPresetWrap = document.getElementById('sa-logs-presets');
    if (logsPresetWrap) {
      logsPresetWrap.querySelectorAll('.sa-preset-btn').forEach(btn => {
        btn.onclick = () => {
          logsPresetWrap.querySelectorAll('.sa-preset-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          const { startDate, endDate } = computePresetRange(btn.getAttribute('data-preset'));
          document.getElementById('sa-logs-from').value = startDate;
          document.getElementById('sa-logs-to').value = endDate;
          loadDateWiseLogs(startDate, endDate);
        };
      });
    }
    const btnLogsApply = document.getElementById('btn-sa-logs-apply');
    if (btnLogsApply) {
      btnLogsApply.onclick = () => {
        if (logsPresetWrap) logsPresetWrap.querySelectorAll('.sa-preset-btn').forEach(b => b.classList.remove('active'));
        loadDateWiseLogs(document.getElementById('sa-logs-from').value, document.getElementById('sa-logs-to').value);
      };
    }
    document.querySelectorAll('.sa-subtab').forEach(tab => {
      tab.onclick = () => {
        document.querySelectorAll('.sa-subtab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        state.activeLogsSubtab = tab.getAttribute('data-subtab');
        renderDateLogsSubtab();
      };
    });
    const buildDateLogsPreviewPayload = () => {
      if (!state.currentDateLogs) return null;
      const k = state.currentDateLogs.kpis;
      const dr = state.currentDateLogs.dateRange;
      const period = dr.startDate && dr.endDate ? `${dr.startDate} to ${dr.endDate}` : 'All 5 Years';
      const summaryRows = [
        ['Metric', 'Value'],
        ['CTRBs Overhauled', k.totalCtrbsOverhauled],
        ['Mounted CTRBs', k.mountedCtrbs],
        ['Wheelsets Mounted', k.wheelsetsMounted],
        ['Hot Axles Reported', k.hotAxlesReported],
        ['Total Rejections', k.totalRejections],
        ['Cup Rejections', k.cupRejections],
        ['Cone Rejections', k.coneRejections],
        ['Must-Change Parts Replaced', k.mustChangePartsReplaced],
        ['Grease Consumed (kg)', k.greaseConsumedKg]
      ];
      const haRows = [['Date', 'Axle No', 'Wheel No', 'Cause', 'Depot', 'Left CTRB', 'Right CTRB']];
      state.currentDateLogs.hotAxles.forEach(r => haRows.push([r.hot_axle_reported_date || r.mount_date, r.axle_no, r.wheel_no, r.failureCause, r.depot, r.ctrb_left, r.ctrb_right]));
      return {
        title: 'Date-Wise Executive Workshop Summary',
        period,
        filenameBase: 'CTRB_DateWise_Executive_Logs',
        chartDataUrl: null,
        sheets: [
          { name: 'Summary KPIs', rows: summaryRows },
          { name: 'Hot Axles', rows: haRows }
        ]
      };
    };

    const btnLogsExcel = document.getElementById('btn-sa-logs-excel');
    if (btnLogsExcel) {
      btnLogsExcel.onclick = () => {
        const p = buildDateLogsPreviewPayload();
        if (p) openExportPreviewModal(p, 'excel');
      };
    }
    const btnLogsPdf = document.getElementById('btn-sa-logs-pdf');
    if (btnLogsPdf) {
      btnLogsPdf.onclick = () => {
        const p = buildDateLogsPreviewPayload();
        if (p) openExportPreviewModal(p, 'pdf');
      };
    }
    const btnLogsEmail = document.getElementById('btn-sa-logs-email');
    if (btnLogsEmail) {
      btnLogsEmail.onclick = () => {
        if (!state.currentDateLogs) return;
        const k = state.currentDateLogs.kpis;
        const dr = state.currentDateLogs.dateRange;
        const period = dr.startDate && dr.endDate ? `${dr.startDate} to ${dr.endDate}` : 'All 5 Years';
        const body = [
          `INDIAN RAILWAYS — WAGON REPAIR WORKSHOP, JHANSI (NCR)`,
          `DATE-WISE EXECUTIVE LOG SUMMARY (${period})`,
          `============================================================`,
          `CTRBs Overhauled        : ${fmtNum(k.totalCtrbsOverhauled)} (Mounted: ${fmtNum(k.mountedCtrbs)})`,
          `Wheelsets Mounted       : ${fmtNum(k.wheelsetsMounted)}`,
          `Hot Axles Reported      : ${fmtNum(k.hotAxlesReported)}`,
          `Total Rejections        : ${fmtNum(k.totalRejections)} (Cups: ${fmtNum(k.cupRejections)}, Cones: ${fmtNum(k.coneRejections)})`,
          `Must-Change Parts Issued: ${fmtNum(k.mustChangePartsReplaced)} (Seals: ${fmtNum(k.sealsReplaced)}, Cap Screws: ${fmtNum(k.capScrewsReplaced)}, Locking Plates: ${fmtNum(k.lockingPlatesReplaced)})`,
          `Grease Consumed         : ${fmtNum(k.greaseConsumedKg)} kg`
        ].join('\n');
        openEmailShareModal(`CTRB Executive Summary (${period}) — Jhansi Workshop`, body);
      };
    }

    // 3. Report Generator Presets & Actions
    const repPresetWrap = document.getElementById('sa-report-presets');
    if (repPresetWrap) {
      repPresetWrap.querySelectorAll('.sa-preset-btn').forEach(btn => {
        btn.onclick = () => {
          repPresetWrap.querySelectorAll('.sa-preset-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          const { startDate, endDate } = computePresetRange(btn.getAttribute('data-preset'));
          document.getElementById('sa-report-from').value = startDate;
          document.getElementById('sa-report-to').value = endDate;
          generateCustomReport();
        };
      });
    }
    const repTypeSel = document.getElementById('sa-report-type');
    if (repTypeSel) repTypeSel.onchange = () => generateCustomReport();
    const chartTypeSel = document.getElementById('sa-chart-type');
    if (chartTypeSel) {
      chartTypeSel.onchange = () => {
        if (state.currentReport) renderCustomReportOutput(state.currentReport);
      };
    }
    const btnGen = document.getElementById('btn-sa-generate-report');
    if (btnGen) btnGen.onclick = () => generateCustomReport();
    const btnRepExcel = document.getElementById('btn-sa-report-excel');
    if (btnRepExcel) {
      btnRepExcel.onclick = () => {
        const p = buildReportPreviewPayload();
        if (p) openExportPreviewModal(p, 'excel');
      };
    }
    const btnRepCsv = document.getElementById('btn-sa-report-csv');
    if (btnRepCsv) {
      btnRepCsv.onclick = () => {
        if (!state.currentReport) return;
        exportCsv(`CTRB_Report_${state.currentReport.type}.csv`, buildCurrentReportTableRows(state.currentReport));
      };
    }
    const btnRepPdf = document.getElementById('btn-sa-report-pdf');
    if (btnRepPdf) {
      btnRepPdf.onclick = () => {
        const p = buildReportPreviewPayload();
        if (p) openExportPreviewModal(p, 'pdf');
      };
    }
    const btnRepEmail = document.getElementById('btn-sa-report-email');
    if (btnRepEmail) {
      btnRepEmail.onclick = () => {
        if (!state.currentReport) return;
        const subj = `CTRB Report: ${state.currentReport.type.replace(/_/g, ' ').toUpperCase()} — Jhansi Workshop`;
        openEmailShareModal(subj, buildReportEmailSummary(state.currentReport));
      };
    }

    // 4. Email Share Modal Controls
    const modal = document.getElementById('sa-email-share-modal');
    const closeBtn = document.getElementById('btn-sa-close-email-modal');
    if (closeBtn) closeBtn.onclick = () => { modal.style.display = 'none'; };
    const copyBtn = document.getElementById('btn-sa-copy-email');
    if (copyBtn) {
      copyBtn.onclick = async () => {
        const text = `Subject: ${document.getElementById('sa-email-subject').value}\n\n${document.getElementById('sa-email-body').value}`;
        try {
          await navigator.clipboard.writeText(text);
          notify('Executive summary copied to clipboard!', 'success');
        } catch {
          document.getElementById('sa-email-body').select();
          document.execCommand('copy');
          notify('Summary copied to clipboard!', 'success');
        }
      };
    }
    const emlBtn = document.getElementById('btn-sa-download-eml');
    if (emlBtn) {
      emlBtn.onclick = () => {
        const to = document.getElementById('sa-email-to').value.trim();
        const subj = document.getElementById('sa-email-subject').value;
        const body = document.getElementById('sa-email-body').value;
        const eml = `To: ${to}\r\nSubject: ${subj}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${body}`;
        downloadBlob(new Blob([eml], { type: 'message/rfc822' }), 'CTRB_Executive_Report.eml');
        notify('Downloaded .eml email draft (opens in Outlook/Mail).', 'success');
      };
    }
    const mailtoBtn = document.getElementById('btn-sa-open-mailto');
    if (mailtoBtn) {
      mailtoBtn.onclick = () => {
        const to = encodeURIComponent(document.getElementById('sa-email-to').value.trim());
        const subj = encodeURIComponent(document.getElementById('sa-email-subject').value);
        const body = encodeURIComponent(document.getElementById('sa-email-body').value.slice(0, 1800));
        window.location.href = `mailto:${to}?subject=${subj}&body=${body}`;
        notify('Opened default mail client with pre-filled report.', 'success');
      };
    }
  }

  window.SuperAdminPortal = {
    onSectionActivated(sectionId) {
      bindEventsOnce();
      if (sectionId === 'sa-hot-axle') {
        loadQuickHotAxleChips();
      } else if (sectionId === 'sa-date-logs') {
        if (!state.currentDateLogs) {
          const { startDate, endDate } = computePresetRange('1m');
          const f = document.getElementById('sa-logs-from');
          const t = document.getElementById('sa-logs-to');
          if (f) f.value = startDate;
          if (t) t.value = endDate;
          loadDateWiseLogs(startDate, endDate);
        }
      } else if (sectionId === 'sa-reports') {
        if (!state.currentReport) {
          generateCustomReport();
        }
      }
    },
    jumpToAxleDossier
  };
})();
