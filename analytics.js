(function() {
  let analyticsDatePickerActive = false;
  let charts = {};

  // Decorate global date selection & close handlers safely
  const originalCloseCustomDatePicker = window.closeCustomDatePicker;
  window.closeCustomDatePicker = function() {
    analyticsDatePickerActive = false;
    if (typeof originalCloseCustomDatePicker === 'function') {
      originalCloseCustomDatePicker();
    }
  };

  const originalSelectCalendarDate = window.selectCalendarDate;
  window.selectCalendarDate = function(dateStr) {
    if (analyticsDatePickerActive) {
      if (!window.datePickerSelectedStartDate || (window.datePickerSelectedStartDate && window.datePickerSelectedEndDate)) {
        window.datePickerSelectedStartDate = dateStr;
        window.datePickerSelectedEndDate = null;
      } else if (window.datePickerSelectedStartDate && !window.datePickerSelectedEndDate) {
        if (dateStr < window.datePickerSelectedStartDate) {
          window.datePickerSelectedStartDate = dateStr;
        } else {
          window.datePickerSelectedEndDate = dateStr;
        }
      }
      
      window.renderDatePickerCalendar();
      
      if (window.datePickerSelectedStartDate && window.datePickerSelectedEndDate) {
        const fromInput = document.getElementById('analytics-start-date');
        const toInput = document.getElementById('analytics-end-date');
        if (fromInput) fromInput.value = window.datePickerSelectedStartDate;
        if (toInput) toInput.value = window.datePickerSelectedEndDate;
        
        const triggerBtn = document.getElementById('btn-trigger-analytics-range');
        if (triggerBtn) {
          const formatDateLabel = (d) => {
            const parts = d.split('-');
            const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            return `${parts[2]}-${months[parseInt(parts[1], 10) - 1]}`;
          };
          triggerBtn.innerText = `📅 ${formatDateLabel(window.datePickerSelectedStartDate)} to ${formatDateLabel(window.datePickerSelectedEndDate)}`;
        }
        
        if (fromInput) fromInput.dispatchEvent(new Event('change', { bubbles: true }));
        window.closeCustomDatePicker();
        analyticsDatePickerActive = false;
      }
    } else {
      if (typeof originalSelectCalendarDate === 'function') {
        originalSelectCalendarDate(dateStr);
      }
    }
  };

  const originalSelectQuickDateRange = window.selectQuickDateRange;
  window.selectQuickDateRange = function(rangeType) {
    if (analyticsDatePickerActive) {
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
      
      window.datePickerSelectedStartDate = startStr;
      window.datePickerSelectedEndDate = endStr;
      
      const fromInput = document.getElementById('analytics-start-date');
      const toInput = document.getElementById('analytics-end-date');
      if (fromInput) fromInput.value = startStr;
      if (toInput) toInput.value = endStr;
      
      const triggerBtn = document.getElementById('btn-trigger-analytics-range');
      if (triggerBtn) {
        const formatDateLabel = (d) => {
          const parts = d.split('-');
          const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          return `${parts[2]}-${months[parseInt(parts[1], 10) - 1]}`;
        };
        triggerBtn.innerText = `📅 ${formatDateLabel(startStr)} to ${formatDateLabel(endStr)}`;
      }
      
      if (fromInput) fromInput.dispatchEvent(new Event('change', { bubbles: true }));
      window.closeCustomDatePicker();
      analyticsDatePickerActive = false;
    } else {
      if (typeof originalSelectQuickDateRange === 'function') {
        originalSelectQuickDateRange(rangeType);
      }
    }
  };

  // Safe isolated initialization
  window.initAnalyticsDashboard = function() {
    const wrapper = document.getElementById('analytics-charts-wrapper');
    if (!wrapper) return;

    // Date range trigger listener
    const dateTrigger = document.getElementById('btn-trigger-analytics-range');
    if (dateTrigger) {
      dateTrigger.onclick = function() {
        analyticsDatePickerActive = true;
        window.datePickerSelectedStartDate = document.getElementById('analytics-start-date').value;
        window.datePickerSelectedEndDate = document.getElementById('analytics-end-date').value;
        window.openCustomDatePicker('', 'range');
      };
    }

    // Reset date filter
    const btnReset = document.getElementById('btn-reset-analytics-dates');
    if (btnReset) {
      btnReset.onclick = function() {
        document.getElementById('analytics-start-date').value = '';
        document.getElementById('analytics-end-date').value = '';
        if (dateTrigger) dateTrigger.innerText = '📅 Select Date Range';
        fetchAndRenderAnalytics();
      };
    }

    // Bind change listener on start input to auto fetch
    const fromInput = document.getElementById('analytics-start-date');
    if (fromInput) {
      fromInput.onchange = function() {
        fetchAndRenderAnalytics();
      };
    }

    // Initial load
    fetchAndRenderAnalytics();
  };

  const colors = {
    'NBC': '#3b82f6',
    'NEI': '#3b82f6',
    'NBC/NEI': '#3b82f6',
    'TIMKEN': '#eab308',
    'FAG': '#ef4444',
    'SKF': '#10b981',
    'KOYO': '#8b5cf6',
    'OTHER': '#6b7280'
  };

  function getBrandColor(make) {
    const key = (make || '').toUpperCase();
    if (colors[key]) return colors[key];
    if (key.includes('NBC') || key.includes('NEI')) return colors['NBC'];
    return colors['OTHER'];
  }

  function fetchAnalyticsJson(url, label) {
    return fetch(url).then(async (res) => {
      let body = null;
      try { body = await res.json(); } catch (_) {}
      if (!res.ok) {
        const msg = (body && body.error) || `HTTP ${res.status} loading ${label}`;
        throw new Error(msg);
      }
      if (!Array.isArray(body)) {
        throw new Error(`Invalid response format for ${label}`);
      }
      return body;
    });
  }

  function fetchAndRenderAnalytics() {
    const startInput = document.getElementById('analytics-start-date');
    const endInput = document.getElementById('analytics-end-date');
    const startDate = startInput ? startInput.value : '';
    const endDate = endInput ? endInput.value : '';
    
    let urlParams = '';
    if (startDate && endDate) {
      urlParams = `?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`;
    }

    // 1. Fetch Agewise Rejection
    fetchAnalyticsJson(`/api/analytics/agewise${urlParams}`, 'agewise analytics')
      .then(data => renderAgewiseCharts(data))
      .catch(err => {
        console.error('Error fetching agewise analytics:', err);
        if (typeof window.showToast === 'function') window.showToast(`Analytics error: ${err.message}`, 'danger');
      });

    // 2. Fetch Causewise Rejection
    fetchAnalyticsJson(`/api/analytics/causewise${urlParams}`, 'causewise analytics')
      .then(data => renderCausewiseCharts(data))
      .catch(err => {
        console.error('Error fetching causewise analytics:', err);
        if (typeof window.showToast === 'function') window.showToast(`Analytics error: ${err.message}`, 'danger');
      });

    // 3. Fetch Hot Axle Outturn
    fetchAnalyticsJson(`/api/analytics/hot-axle${urlParams}`, 'hot-axle analytics')
      .then(data => renderHotAxleTable(data))
      .catch(err => {
        console.error('Error fetching hot axle analytics:', err);
        if (typeof window.showToast === 'function') window.showToast(`Analytics error: ${err.message}`, 'danger');
      });
  }

  function renderAgewiseCharts(data) {
    const ageBuckets = ['Below 10 yrs', '10-15 yrs', '15-20 yrs', 'Above 20 yrs'];
    
    // Group counts by make and bucket
    const makeTotals = {};
    const cupData = {};
    const coneData = {};

    data.forEach(row => {
      const make = row.make || 'OTHER';
      makeTotals[make] = (makeTotals[make] || 0) + row.count;
      
      if (!cupData[make]) cupData[make] = {};
      if (!coneData[make]) coneData[make] = {};
      
      cupData[make][row.age_bucket] = row.cup_rejected;
      coneData[make][row.age_bucket] = row.cone_rejected;
    });

    const uniqueMakes = Object.keys(makeTotals);

    // Build datasets for Cup Agewise (Grouped Bar Chart)
    const cupDatasets = uniqueMakes.map(make => {
      const datasetData = ageBuckets.map(bucket => {
        const count = cupData[make][bucket] || 0;
        const total = makeTotals[make] || 1;
        return parseFloat(((count / total) * 100).toFixed(1));
      });
      return {
        label: make,
        data: datasetData,
        backgroundColor: getBrandColor(make),
        borderRadius: 4
      };
    });

    // Build datasets for Cone Agewise
    const coneDatasets = uniqueMakes.map(make => {
      const datasetData = ageBuckets.map(bucket => {
        const count = coneData[make][bucket] || 0;
        const total = makeTotals[make] || 1;
        return parseFloat(((count / total) * 100).toFixed(1));
      });
      return {
        label: make,
        data: datasetData,
        backgroundColor: getBrandColor(make),
        borderRadius: 4
      };
    });

    // Render Cup Agewise Chart
    if (charts['agewise-cup']) charts['agewise-cup'].destroy();
    const ctxCup = document.getElementById('canvas-agewise-cup').getContext('2d');
    charts['agewise-cup'] = new Chart(ctxCup, {
      type: 'bar',
      data: {
        labels: ageBuckets,
        datasets: cupDatasets
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            min: 0,
            max: 120,
            ticks: {
              callback: value => value + '%'
            }
          }
        },
        plugins: {
          legend: { position: 'bottom' }
        }
      }
    });

    // Render Cone Agewise Chart
    if (charts['agewise-cone']) charts['agewise-cone'].destroy();
    const ctxCone = document.getElementById('canvas-agewise-cone').getContext('2d');
    charts['agewise-cone'] = new Chart(ctxCone, {
      type: 'bar',
      data: {
        labels: ageBuckets,
        datasets: coneDatasets
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            min: 0,
            max: 120,
            ticks: {
              callback: value => value + '%'
            }
          }
        },
        plugins: {
          legend: { position: 'bottom' }
        }
      }
    });
  }

  function renderCausewiseCharts(data) {
    const cupCauses = ['Water mark/rusted', 'Indentation', 'Oversize', 'Pitted/corrosion', 'Brinelling', 'Spalls/Flaking', 'Broken', 'Elect. Burn', 'Age > 20', 'Other'];
    const coneCauses = ['Excess gap', 'spall', 'over size', 'cage damage', 'smearing/discolour', 'electric burn', 'pitted', 'rusted/water marks', 'Above 20 Years', 'Other'];

    // Structure: make -> component_type -> cause -> count
    const causeData = {};
    const makesSet = new Set();

    data.forEach(row => {
      const make = row.make || 'OTHER';
      const compType = row.component_type || 'Other';
      makesSet.add(make);
      if (!causeData[make]) causeData[make] = { 'Cup': {}, 'Cone': {}, 'Other': {} };
      if (!causeData[make][compType]) causeData[make][compType] = {};
      causeData[make][compType][row.defect_cause] = (causeData[make][compType][row.defect_cause] || 0) + (row.count || 0);
    });

    const uniqueMakes = Array.from(makesSet);

    // Build datasets for Cup Causewise (Stacked Bar Chart)
    const cupDatasets = uniqueMakes.map(make => {
      const datasetData = cupCauses.map(cause => {
        return (causeData[make]['Cup'] && causeData[make]['Cup'][cause]) || 0;
      });
      return {
        label: make,
        data: datasetData,
        backgroundColor: getBrandColor(make),
        stack: 'Stack 0'
      };
    });

    // Build datasets for Cone Causewise
    const coneDatasets = uniqueMakes.map(make => {
      const datasetData = coneCauses.map(cause => {
        return (causeData[make]['Cone'] && causeData[make]['Cone'][cause]) || 0;
      });
      return {
        label: make,
        data: datasetData,
        backgroundColor: getBrandColor(make),
        stack: 'Stack 0'
      };
    });

    // Render Cup Causewise Chart
    if (charts['causewise-cup']) charts['causewise-cup'].destroy();
    const ctxCup = document.getElementById('canvas-causewise-cup').getContext('2d');
    charts['causewise-cup'] = new Chart(ctxCup, {
      type: 'bar',
      data: {
        labels: cupCauses,
        datasets: cupDatasets
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: 'y', // Horizontal bars are perfect for long labels
        scales: {
          x: { stacked: true },
          y: { stacked: true }
        },
        plugins: {
          legend: { position: 'bottom' }
        }
      }
    });

    // Render Cone Causewise Chart
    if (charts['causewise-cone']) charts['causewise-cone'].destroy();
    const ctxCone = document.getElementById('canvas-causewise-cone').getContext('2d');
    charts['causewise-cone'] = new Chart(ctxCone, {
      type: 'bar',
      data: {
        labels: coneCauses,
        datasets: coneDatasets
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: 'y',
        scales: {
          x: { stacked: true },
          y: { stacked: true }
        },
        plugins: {
          legend: { position: 'bottom' }
        }
      }
    });
  }

  function renderHotAxleTable(data) {
    const tbody = document.getElementById('table-hot-axle-outturn');
    if (!tbody) return;

    if (data.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">No hot axle incidences found for selected dates.</td></tr>`;
      return;
    }

    let html = '';
    data.forEach(row => {
      html += `
        <tr style="border-bottom: 1px solid rgba(255,255,255,0.04);">
          <td><strong>${row.depot}</strong></td>
          <td>${row.time_since_poh}</td>
          <td><span class="badge badge-warning">${row.failure_cause}</span></td>
          <td style="text-align: center; font-weight: 700; color: var(--accent-color);">${row.count}</td>
        </tr>
      `;
    });
    tbody.innerHTML = html;
    
    // Trigger Lucide icons refresh inside the table if any are added
    if (typeof safeCreateIcons === 'function') safeCreateIcons();
  }

  // Hook into document lifecycle safely
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => window.initAnalyticsDashboard());
  } else {
    // Run immediately if DOM is already loaded
    setTimeout(() => window.initAnalyticsDashboard(), 100);
  }

})();
