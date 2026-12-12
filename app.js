/**
 * Strava Club Challenge Tracker
 * UNBROKEN STRIDERS — Club #2213779
 *
 * Core application logic for importing leaderboard data,
 * defining challenges, finding completers, saving challenge history,
 * and picking winners with celebration animations.
 */

// ============================================================
// DATA MANAGER — Stores and merges weekly leaderboard data
// ============================================================
class DataManager {
  constructor() {
    this.weeks = [];
    this.athleteNames = {};
    this.loadFromStorage();
  }

  parseJSON(jsonStr) {
    try {
      let parsed = JSON.parse(jsonStr);
      if (parsed.data && Array.isArray(parsed.data)) {
        if (parsed.data.length > 0 && parsed.data[0].data && Array.isArray(parsed.data[0].data)) {
          parsed = parsed.data[0].data;
        } else {
          parsed = parsed.data;
        }
      }
      if (!Array.isArray(parsed)) throw new Error('Expected an array of athlete data');
      if (parsed.length > 0) {
        const first = parsed[0];
        if (!('athlete_id' in first || 'athlete_id_str' in first)) {
          throw new Error('Data does not appear to contain athlete records');
        }
      }
      return parsed;
    } catch (e) {
      throw new Error(`JSON parse error: ${e.message}`);
    }
  }

  addWeek(label, startDate, endDate, rawData) {
    const data = rawData.map(entry => ({
      athleteId: String(entry.athlete_id_str || entry.athlete_id),
      athleteName: entry.athlete_firstname
        ? `${entry.athlete_firstname} ${entry.athlete_lastname || ''}`.trim()
        : null,
      rank: entry.rank,
      distance: entry.distance || 0,
      movingTime: entry.moving_time || 0,
      numActivities: entry.num_activities || 0,
      elevGain: entry.elev_gain || 0,
    }));

    data.forEach(d => {
      if (d.athleteName) this.athleteNames[d.athleteId] = d.athleteName;
    });

    const week = {
      id: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString() + Math.random().toString(36).slice(2),
      label, startDate, endDate,
      athleteCount: data.length,
      data,
      addedAt: new Date().toISOString(),
    };

    this.weeks.push(week);
    this.saveToStorage();
    return week;
  }

  removeWeek(weekId) {
    this.weeks = this.weeks.filter(w => w.id !== weekId);
    this.saveToStorage();
  }

  getAllAthleteIds() {
    const ids = new Set();
    this.weeks.forEach(w => w.data.forEach(d => ids.add(d.athleteId)));
    return Array.from(ids);
  }

  getAthleteName(athleteId) {
    return this.athleteNames[athleteId] || `Athlete ${athleteId}`;
  }

  setAthleteName(athleteId, name) {
    this.athleteNames[athleteId] = name;
    this.saveToStorage();
  }

  aggregate(weekIds) {
    const selectedWeeks = weekIds
      ? this.weeks.filter(w => weekIds.includes(w.id))
      : this.weeks;

    const athleteMap = {};
    selectedWeeks.forEach(week => {
      week.data.forEach(entry => {
        if (!athleteMap[entry.athleteId]) {
          athleteMap[entry.athleteId] = {
            athleteId: entry.athleteId,
            totalDistance: 0,
            totalMovingTime: 0,
            totalActivities: 0,
            totalElevGain: 0,
            weeksActive: 0,
            weeklyData: [],
          };
        }
        const a = athleteMap[entry.athleteId];
        a.totalDistance += entry.distance;
        a.totalMovingTime += entry.movingTime;
        a.totalActivities += entry.numActivities;
        a.totalElevGain += entry.elevGain;
        a.weeksActive++;
        a.weeklyData.push({ weekId: week.id, weekLabel: week.label, ...entry });
      });
    });

    return Object.values(athleteMap).map(a => ({
      ...a,
      name: this.getAthleteName(a.athleteId),
      distanceKm: a.totalDistance / 1000,
      avgDistancePerActivityKm: a.totalActivities > 0 ? (a.totalDistance / 1000) / a.totalActivities : 0,
      avgPaceMinPerKm: a.totalDistance > 0 ? (a.totalMovingTime / 60) / (a.totalDistance / 1000) : Infinity,
      totalTimeFormatted: formatTime(a.totalMovingTime),
      avgPaceFormatted: a.totalDistance > 0 ? formatPace((a.totalMovingTime / 60) / (a.totalDistance / 1000)) : '—',
    }));
  }

  exportData() {
    return JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      weeks: this.weeks,
      athleteNames: this.athleteNames,
    }, null, 2);
  }

  importData(jsonStr) {
    const data = JSON.parse(jsonStr);
    if (data.version !== 1) throw new Error('Unsupported data format version');
    this.weeks = data.weeks || [];
    this.athleteNames = { ...this.athleteNames, ...data.athleteNames };
    this.saveToStorage();
  }

  saveToStorage() {
    try {
      localStorage.setItem('strava_tracker_weeks', JSON.stringify(this.weeks));
      localStorage.setItem('strava_tracker_names', JSON.stringify(this.athleteNames));
    } catch (e) { console.warn('Failed to save to localStorage', e); }
  }

  loadFromStorage() {
    try {
      const weeks = localStorage.getItem('strava_tracker_weeks');
      const names = localStorage.getItem('strava_tracker_names');
      if (weeks) this.weeks = JSON.parse(weeks);
      if (names) this.athleteNames = JSON.parse(names);
    } catch (e) { console.warn('Failed to load from localStorage', e); }
  }

  clearAll() {
    this.weeks = [];
    this.athleteNames = {};
    this.saveToStorage();
  }
}

// ============================================================
// CHALLENGE HISTORY — Stores finalized challenges and winners
// ============================================================
class ChallengeHistory {
  constructor() {
    this.challenges = [];
    this.loadFromStorage();
  }

  addChallenge(name, criteria, weekLabels, results) {
    const passedAthletes = results.filter(r => r.passed).map(r => ({
      athleteId: r.athleteId,
      name: r.name,
      distanceKm: r.distanceKm,
      totalActivities: r.totalActivities,
      totalTimeFormatted: r.totalTimeFormatted,
      avgPaceFormatted: r.avgPaceFormatted,
      totalElevGain: r.totalElevGain,
    }));

    const challenge = {
      id: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString() + Math.random().toString(36).slice(2),
      name,
      criteria,
      weekLabels,
      createdAt: new Date().toISOString(),
      totalAthletes: results.length,
      passedCount: passedAthletes.length,
      failedCount: results.length - passedAthletes.length,
      passedAthletes,
      allResults: results.map(r => ({
        athleteId: r.athleteId,
        name: r.name,
        passed: r.passed,
        distanceKm: r.distanceKm,
        totalActivities: r.totalActivities,
        totalMovingTime: r.totalMovingTime,
        totalTimeFormatted: r.totalTimeFormatted,
        avgPaceFormatted: r.avgPaceFormatted,
        avgDistancePerActivityKm: r.avgDistancePerActivityKm,
        totalElevGain: r.totalElevGain,
        overallProgress: r.overallProgress,
      })),
      winners: [],
    };

    this.challenges.unshift(challenge);
    this.saveToStorage();
    return challenge;
  }

  getChallenge(id) {
    return this.challenges.find(c => c.id === id);
  }

  addAthleteResult(challengeId, athlete) {
    const challenge = this.getChallenge(challengeId);
    if (!challenge) return;

    const athleteId = String(athlete.athleteId || athlete.id || athlete.name || Date.now());
    const normalized = {
      athleteId,
      name: athlete.name || 'Manual Athlete',
      passed: athlete.passed !== false,
      distanceKm: Number(athlete.distanceKm || 0),
      totalActivities: Number(athlete.totalActivities || 0),
      totalMovingTime: Number(athlete.totalMovingTime || 0),
      totalTimeFormatted: athlete.totalTimeFormatted || formatTime(Number(athlete.totalMovingTime || 0)),
      avgPaceFormatted: athlete.avgPaceFormatted || formatPace((Number(athlete.totalMovingTime || 0) / 60) / (Number(athlete.distanceKm || 0) || 1)),
      avgDistancePerActivityKm: Number(athlete.distanceKm || 0) > 0 && Number(athlete.totalActivities || 0) > 0 ? Number(athlete.distanceKm || 0) / Number(athlete.totalActivities) : 0,
      totalElevGain: Number(athlete.totalElevGain || 0),
      overallProgress: athlete.overallProgress ?? 1,
    };

    const existingIndex = challenge.allResults.findIndex(r => String(r.athleteId) === String(athleteId));
    if (existingIndex >= 0) {
      challenge.allResults[existingIndex] = { ...challenge.allResults[existingIndex], ...normalized };
    } else {
      challenge.allResults.push(normalized);
    }

    challenge.passedAthletes = challenge.allResults
      .filter(r => r.passed)
      .map(r => ({
        athleteId: r.athleteId,
        name: r.name,
        distanceKm: r.distanceKm,
        totalActivities: r.totalActivities,
        totalTimeFormatted: r.totalTimeFormatted,
        avgPaceFormatted: r.avgPaceFormatted,
        totalElevGain: r.totalElevGain,
      }));

    challenge.totalAthletes = challenge.allResults.length;
    challenge.passedCount = challenge.passedAthletes.length;
    challenge.failedCount = challenge.totalAthletes - challenge.passedCount;
    this.saveToStorage();
  }

  addWinner(challengeId, athlete) {
    const challenge = this.getChallenge(challengeId);
    if (!challenge) return;
    challenge.winners.push({
      athleteId: athlete.athleteId,
      name: athlete.name,
      pickedAt: new Date().toISOString(),
      order: challenge.winners.length + 1,
    });
    this.saveToStorage();
  }

  removeWinner(challengeId, athleteId) {
    const challenge = this.getChallenge(challengeId);
    if (!challenge) return;
    challenge.winners = challenge.winners.filter(w => w.athleteId !== athleteId);
    challenge.winners.forEach((w, i) => w.order = i + 1);
    this.saveToStorage();
  }

  resetWinners(challengeId) {
    const challenge = this.getChallenge(challengeId);
    if (!challenge) return;
    challenge.winners = [];
    this.saveToStorage();
  }

  deleteChallenge(id) {
    this.challenges = this.challenges.filter(c => c.id !== id);
    this.saveToStorage();
  }

  saveToStorage() {
    try {
      localStorage.setItem('strava_tracker_history', JSON.stringify(this.challenges));
    } catch (e) { console.warn('Failed to save history', e); }
  }

  loadFromStorage() {
    try {
      const data = localStorage.getItem('strava_tracker_history');
      if (data) this.challenges = JSON.parse(data);
    } catch (e) { console.warn('Failed to load history', e); }
  }
}

// ============================================================
// CHALLENGE ENGINE — Apply filters and find completers
// ============================================================
class ChallengeEngine {
  static evaluate(aggregatedData, criteria, options = {}) {
    const selectedDays = Math.max(1, options.selectedDateDays || 1);

    return aggregatedData.map(athlete => {
      const checks = [];
      let passed = true;

      if (criteria.minDistanceKm != null && criteria.minDistanceKm > 0) {
        const ok = athlete.distanceKm >= criteria.minDistanceKm;
        checks.push({ label: `Distance ≥ ${criteria.minDistanceKm} km`, passed: ok, progress: Math.min(athlete.distanceKm / criteria.minDistanceKm, 1) });
        if (!ok) passed = false;
      }
      if (criteria.minActivities != null && criteria.minActivities > 0) {
        const ok = athlete.totalActivities >= criteria.minActivities;
        checks.push({ label: `Activities ≥ ${criteria.minActivities}`, passed: ok, progress: Math.min(athlete.totalActivities / criteria.minActivities, 1) });
        if (!ok) passed = false;
      }
      if (criteria.minTimeMinutes != null && criteria.minTimeMinutes > 0) {
        const totalMin = athlete.totalMovingTime / 60;
        const ok = totalMin >= criteria.minTimeMinutes;
        checks.push({ label: `Time ≥ ${formatTime(criteria.minTimeMinutes * 60)}`, passed: ok, progress: Math.min(totalMin / criteria.minTimeMinutes, 1) });
        if (!ok) passed = false;
      }
      if (criteria.minTimePerDayMinutes != null && criteria.minTimePerDayMinutes > 0) {
        const avgMinutesPerDay = athlete.totalMovingTime / 60 / selectedDays;
        const ok = avgMinutesPerDay >= criteria.minTimePerDayMinutes;
        checks.push({ label: `Avg/day ≥ ${criteria.minTimePerDayMinutes} min`, passed: ok, progress: Math.min(avgMinutesPerDay / criteria.minTimePerDayMinutes, 1) });
        if (!ok) passed = false;
      }
      if (criteria.minDistancePerDayKm != null && criteria.minDistancePerDayKm > 0) {
        const avgDistancePerDay = athlete.distanceKm / selectedDays;
        const ok = avgDistancePerDay >= criteria.minDistancePerDayKm;
        checks.push({ label: `Avg/day ≥ ${criteria.minDistancePerDayKm} km`, passed: ok, progress: Math.min(avgDistancePerDay / criteria.minDistancePerDayKm, 1) });
        if (!ok) passed = false;
      }
      if (criteria.maxPaceMinPerKm != null && criteria.maxPaceMinPerKm > 0) {
        const ok = athlete.avgPaceMinPerKm <= criteria.maxPaceMinPerKm;
        checks.push({ label: `Pace ≤ ${formatPace(criteria.maxPaceMinPerKm)}/km`, passed: ok, progress: ok ? 1 : Math.min(criteria.maxPaceMinPerKm / athlete.avgPaceMinPerKm, 1) });
        if (!ok) passed = false;
      }
      if (criteria.minAvgDistancePerActivityKm != null && criteria.minAvgDistancePerActivityKm > 0) {
        const ok = athlete.avgDistancePerActivityKm >= criteria.minAvgDistancePerActivityKm;
        checks.push({ label: `Avg/activity ≥ ${criteria.minAvgDistancePerActivityKm} km`, passed: ok, progress: Math.min(athlete.avgDistancePerActivityKm / criteria.minAvgDistancePerActivityKm, 1) });
        if (!ok) passed = false;
      }
      if (criteria.minElevGain != null && criteria.minElevGain > 0) {
        const ok = athlete.totalElevGain >= criteria.minElevGain;
        checks.push({ label: `Elevation ≥ ${criteria.minElevGain} m`, passed: ok, progress: Math.min(athlete.totalElevGain / criteria.minElevGain, 1) });
        if (!ok) passed = false;
      }
      if (criteria.minWeeksActive != null && criteria.minWeeksActive > 0) {
        const ok = athlete.weeksActive >= criteria.minWeeksActive;
        checks.push({ label: `Weeks active ≥ ${criteria.minWeeksActive}`, passed: ok, progress: Math.min(athlete.weeksActive / criteria.minWeeksActive, 1) });
        if (!ok) passed = false;
      }

      return {
        ...athlete,
        passed,
        checks,
        overallProgress: checks.length > 0 ? checks.reduce((s, c) => s + c.progress, 0) / checks.length : 1,
      };
    });
  }
}

// ============================================================
// CONFETTI ENGINE
// ============================================================
class ConfettiEngine {
  static launch(duration = 3000) {
    const container = document.createElement('div');
    container.className = 'confetti-container';
    document.body.appendChild(container);

    const colors = ['#FC5200', '#FF6B2B', '#FFD700', '#22C55E', '#3B82F6', '#A855F7', '#EF4444', '#F59E0B', '#EC4899'];
    const shapes = ['square', 'circle'];
    const count = 120;

    for (let i = 0; i < count; i++) {
      const confetti = document.createElement('div');
      confetti.className = 'confetti';
      const color = colors[Math.floor(Math.random() * colors.length)];
      const shape = shapes[Math.floor(Math.random() * shapes.length)];
      const size = Math.random() * 8 + 6;
      const left = Math.random() * 100;
      const animDuration = Math.random() * 2 + 2;
      const delay = Math.random() * 1.5;

      confetti.style.cssText = `
        left: ${left}%;
        width: ${size}px;
        height: ${size}px;
        background: ${color};
        border-radius: ${shape === 'circle' ? '50%' : '2px'};
        animation-duration: ${animDuration}s;
        animation-delay: ${delay}s;
        top: -${size}px;
      `;
      container.appendChild(confetti);
    }

    setTimeout(() => container.remove(), duration + 2000);
  }
}

// ============================================================
// UTILITY FUNCTIONS
// ============================================================
function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatPace(minPerKm) {
  if (!isFinite(minPerKm) || minPerKm <= 0) return '—';
  const mins = Math.floor(minPerKm);
  const secs = Math.round((minPerKm - mins) * 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatDate(isoStr) {
  if (!isoStr) return '';
  try {
    return new Date(isoStr).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch { return isoStr; }
}

function criteriaToChips(criteria) {
  const chips = [];
  if (criteria.minDistanceKm) chips.push(`≥ ${criteria.minDistanceKm} km`);
  if (criteria.minDistancePerDayKm) chips.push(`≥ ${criteria.minDistancePerDayKm} km/day`);
  if (criteria.minActivities) chips.push(`≥ ${criteria.minActivities} activities`);
  if (criteria.minTimeMinutes) chips.push(`≥ ${formatTime(criteria.minTimeMinutes * 60)}`);
  if (criteria.minTimePerDayMinutes) chips.push(`≥ ${criteria.minTimePerDayMinutes} min/day`);
  if (criteria.maxPaceMinPerKm) chips.push(`≤ ${formatPace(criteria.maxPaceMinPerKm)}/km`);
  if (criteria.minAvgDistancePerActivityKm) chips.push(`≥ ${criteria.minAvgDistancePerActivityKm} km/activity`);
  if (criteria.minElevGain) chips.push(`≥ ${criteria.minElevGain} m elevation`);
  if (criteria.minWeeksActive) chips.push(`≥ ${criteria.minWeeksActive} weeks active`);
  return chips;
}

// ============================================================
// UI CONTROLLER
// ============================================================
class AppUI {
  constructor() {
    this.dataManager = new DataManager();
    this.challengeHistory = new ChallengeHistory();
    this.currentTab = 'import';
    this.sortColumn = 'distanceKm';
    this.sortDirection = 'desc';
    this.lastResults = [];
    this.lastCriteria = {};
    this.pickerInterval = null;
    this.activeWeekSelection = new Set();

    this.init();
  }

  init() {
    this.bindNavigation();
    this.bindImportForm();
    this.bindChallengeForm();
    this.bindExportActions();
    this.refreshWeeksList();
    this.refreshStats();
    this.switchTab('import');
  }

  // --- Navigation ---
  bindNavigation() {
    document.querySelectorAll('.nav-tab').forEach(tab => {
      tab.addEventListener('click', () => this.switchTab(tab.dataset.tab));
    });
  }

  switchTab(tabId) {
    this.currentTab = tabId;
    document.querySelectorAll('.nav-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tabId));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.toggle('active', c.id === `tab-${tabId}`));

    if (tabId === 'challenge') this.refreshWeekCheckboxes();
    if (tabId === 'names') this.refreshNameMapping();
    if (tabId === 'trophy') this.refreshTrophyRoom();
  }

  // --- Import ---
  bindImportForm() {
    document.getElementById('btn-add-week').addEventListener('click', () => {
      const json = document.getElementById('json-input').value.trim();
      if (!json) { this.showToast('Please paste JSON data first', 'error'); return; }

      try {
        const data = this.dataManager.parseJSON(json);
        const label = document.getElementById('week-label').value.trim() || `Week ${this.dataManager.weeks.length + 1}`;
        const start = document.getElementById('week-start').value || '';
        const end = document.getElementById('week-end').value || '';

        this.dataManager.addWeek(label, start, end, data);
        this.showToast(`Added "${label}" with ${data.length} athletes`, 'success');
        document.getElementById('json-input').value = '';
        document.getElementById('week-label').value = '';
        this.refreshWeeksList();
        this.refreshStats();
      } catch (e) {
        this.showToast(e.message, 'error');
      }
    });

    document.getElementById('btn-clear-all').addEventListener('click', () => {
      if (confirm('Clear all imported week data? (Challenge history will be kept)')) {
        this.dataManager.clearAll();
        this.refreshWeeksList();
        this.refreshStats();
        this.showToast('All week data cleared', 'success');
      }
    });

    const importFileInput = document.getElementById('import-file-input');
    document.getElementById('btn-import-file').addEventListener('click', () => importFileInput.click());
    importFileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (evt) => {
        try {
          this.dataManager.importData(evt.target.result);
          this.refreshWeeksList();
          this.refreshStats();
          this.showToast(`Imported data from ${file.name}`, 'success');
        } catch (err) {
          this.showToast(`Import failed: ${err.message}`, 'error');
        }
      };
      reader.readAsText(file);
      importFileInput.value = '';
    });
  }

  refreshWeeksList() {
    const container = document.getElementById('weeks-list');
    const emptyState = document.getElementById('weeks-empty');

    if (this.dataManager.weeks.length === 0) {
      container.innerHTML = '';
      emptyState.classList.remove('hidden');
      return;
    }

    emptyState.classList.add('hidden');
    container.innerHTML = this.dataManager.weeks.map(w => `
      <div class="week-chip" data-week-id="${w.id}">
        <span>📅</span>
        <span>${escapeHtml(w.label)}</span>
        ${w.startDate ? `<span style="color:var(--text-muted);font-size:11px">${w.startDate}${w.endDate ? ' → ' + w.endDate : ''}</span>` : ''}
        <span class="chip-count">${w.athleteCount} athletes</span>
        <button class="chip-remove" data-remove-week="${w.id}" title="Remove">×</button>
      </div>
    `).join('');

    container.querySelectorAll('[data-remove-week]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.dataManager.removeWeek(btn.dataset.removeWeek);
        this.refreshWeeksList();
        this.refreshStats();
        this.showToast('Week removed', 'success');
      });
    });
  }

  refreshStats() {
    const totalWeeks = this.dataManager.weeks.length;
    const allAthletes = this.dataManager.getAllAthleteIds().length;
    const aggregated = this.dataManager.aggregate();
    const totalDistance = aggregated.reduce((s, a) => s + a.distanceKm, 0);
    const totalActivities = aggregated.reduce((s, a) => s + a.totalActivities, 0);

    document.getElementById('stat-weeks').textContent = totalWeeks;
    document.getElementById('stat-athletes').textContent = allAthletes;
    document.getElementById('stat-distance').textContent = totalDistance.toFixed(1);
    document.getElementById('stat-activities').textContent = totalActivities;
  }

  // --- Challenge ---
  bindChallengeForm() {
    document.getElementById('btn-run-challenge').addEventListener('click', () => this.runChallenge());
    document.getElementById('btn-apply-date-range').addEventListener('click', () => this.applyDateRangeSelection());
    document.getElementById('btn-clear-date-range').addEventListener('click', () => this.clearDateRangeSelection());
    document.querySelectorAll('[data-preset]').forEach(btn => {
      btn.addEventListener('click', () => this.applyPreset(btn.dataset.preset));
    });
  }

  getWeekSelectionSet() {
    if (this.activeWeekSelection.size > 0) return this.activeWeekSelection;
    return new Set(this.dataManager.weeks.map(w => w.id));
  }

  applyDateRangeSelection() {
    const startInput = document.getElementById('date-range-start');
    const endInput = document.getElementById('date-range-end');
    const startValue = startInput.value;
    const endValue = endInput.value;

    if (!startValue && !endValue) {
      this.activeWeekSelection = new Set();
      this.refreshWeekCheckboxes();
      this.updateDateRangeSummary('No date range selected. All imported weeks are included.');
      return;
    }

    const startDate = startValue ? new Date(`${startValue}T00:00:00`) : null;
    const endDate = endValue ? new Date(`${endValue}T23:59:59`) : null;

    const filteredIds = new Set(
      this.dataManager.weeks
        .filter(w => {
          const weekStart = w.startDate ? new Date(`${w.startDate}T00:00:00`) : null;
          const weekEnd = w.endDate ? new Date(`${w.endDate}T23:59:59`) : null;

          if (!weekStart && !weekEnd) return false;
          const effectiveWeekStart = weekStart || weekEnd;
          const effectiveWeekEnd = weekEnd || weekStart;

          const effectiveRangeStart = startDate || effectiveWeekStart;
          const effectiveRangeEnd = endDate || effectiveWeekEnd;

          return !(effectiveWeekEnd < effectiveRangeStart || effectiveWeekStart > effectiveRangeEnd);
        })
        .map(w => w.id)
    );

    this.activeWeekSelection = filteredIds;
    this.refreshWeekCheckboxes();

    const selectedCount = filteredIds.size;
    if (selectedCount === 0) {
      this.updateDateRangeSummary('No imported weeks overlap that date range.');
      this.showToast('No weeks match that date range.', 'error');
      return;
    }

    const summary = selectedCount === 1
      ? '1 imported week matches the selected date range.'
      : `${selectedCount} imported weeks match the selected date range.`;
    this.updateDateRangeSummary(summary);
  }

  clearDateRangeSelection() {
    document.getElementById('date-range-start').value = '';
    document.getElementById('date-range-end').value = '';
    this.activeWeekSelection = new Set();
    this.refreshWeekCheckboxes();
    this.updateDateRangeSummary('No date range selected. All imported weeks are included.');
  }

  updateDateRangeSummary(message) {
    const summary = document.getElementById('date-range-summary');
    if (summary) summary.textContent = message;
  }

  refreshWeekCheckboxes() {
    const container = document.getElementById('week-checkboxes');
    if (this.dataManager.weeks.length === 0) {
      container.innerHTML = '<p style="color:var(--text-muted);font-size:13px">No weeks imported yet. Go to Import Data tab first.</p>';
      return;
    }

    const selectedIds = this.getWeekSelectionSet();
    container.innerHTML = this.dataManager.weeks.map(w => `
      <label style="display:flex;align-items:center;gap:8px;padding:8px 12px;background:var(--bg-secondary);border-radius:var(--radius-sm);border:1px solid var(--border-subtle);cursor:pointer">
        <input type="checkbox" class="week-checkbox" value="${w.id}" ${selectedIds.has(w.id) ? 'checked' : ''} style="accent-color:var(--strava-orange);width:16px;height:16px;">
        <span style="font-weight:600;font-size:13px">${escapeHtml(w.label)}</span>
        <span style="color:var(--text-muted);font-size:12px;margin-left:auto">${w.athleteCount} athletes</span>
      </label>
    `).join('');
  }

  getCriteria() {
    const val = (id) => { const v = parseFloat(document.getElementById(id)?.value); return isNaN(v) ? null : v; };
    return {
      minDistanceKm: val('criteria-distance'),
      minDistancePerDayKm: val('criteria-distance-per-day'),
      minActivities: val('criteria-activities'),
      minTimeMinutes: val('criteria-time'),
      minTimePerDayMinutes: val('criteria-time-per-day'),
      maxPaceMinPerKm: val('criteria-pace'),
      minAvgDistancePerActivityKm: val('criteria-avg-distance'),
      minElevGain: val('criteria-elevation'),
      minWeeksActive: val('criteria-weeks-active'),
    };
  }

  getSelectedDateRangeDays() {
    const startValue = document.getElementById('date-range-start')?.value;
    const endValue = document.getElementById('date-range-end')?.value;

    if (!startValue || !endValue) return 1;

    const start = new Date(`${startValue}T00:00:00`);
    const end = new Date(`${endValue}T00:00:00`);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 1;
    const diffMs = end.getTime() - start.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24)) + 1;
    return diffDays > 0 ? diffDays : 1;
  }

  applyPreset(name) {
    const presets = {
      consistency: { 'criteria-activities': '10', 'criteria-avg-distance': '3', 'criteria-time-per-day': '30' },
      distance: { 'criteria-distance': '50', 'criteria-distance-per-day': '5' },
      time: { 'criteria-time': '300', 'criteria-time-per-day': '30' },
      speed: { 'criteria-pace': '6', 'criteria-distance': '20', 'criteria-distance-per-day': '2' },
    };
    const p = presets[name];
    if (!p) return;
    ['criteria-distance', 'criteria-distance-per-day', 'criteria-activities', 'criteria-time', 'criteria-time-per-day', 'criteria-pace', 'criteria-avg-distance', 'criteria-elevation', 'criteria-weeks-active'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = p[id] || '';
    });
    this.showToast(`Applied "${name}" preset`, 'success');
  }

  runChallenge() {
    const weekIds = Array.from(document.querySelectorAll('.week-checkbox:checked')).map(cb => cb.value);
    if (weekIds.length === 0) { this.showToast('Please select at least one week', 'error'); return; }

    const criteria = this.getCriteria();
    if (!Object.values(criteria).some(v => v != null && v > 0)) {
      this.showToast('Please set at least one challenge criteria', 'error');
      return;
    }

    const aggregated = this.dataManager.aggregate(weekIds);
    const selectedDays = this.getSelectedDateRangeDays();
    const results = ChallengeEngine.evaluate(aggregated, criteria, { selectedDateDays: selectedDays });

    this.lastResults = results;
    this.lastCriteria = criteria;
    this.lastWeekIds = weekIds;
    this.renderResults(results, criteria);
  }

  renderResults(results, criteria) {
    const container = document.getElementById('results-section');
    const passedCount = results.filter(r => r.passed).length;
    const totalCount = results.length;

    results.sort((a, b) => {
      let aVal, bVal;
      switch (this.sortColumn) {
        case 'name': aVal = a.name; bVal = b.name; break;
        case 'distanceKm': aVal = a.distanceKm; bVal = b.distanceKm; break;
        case 'totalActivities': aVal = a.totalActivities; bVal = b.totalActivities; break;
        case 'totalMovingTime': aVal = a.totalMovingTime; bVal = b.totalMovingTime; break;
        case 'avgPaceMinPerKm': aVal = a.avgPaceMinPerKm; bVal = b.avgPaceMinPerKm; break;
        case 'totalElevGain': aVal = a.totalElevGain; bVal = b.totalElevGain; break;
        case 'avgDistancePerActivityKm': aVal = a.avgDistancePerActivityKm; bVal = b.avgDistancePerActivityKm; break;
        case 'overallProgress': aVal = a.overallProgress; bVal = b.overallProgress; break;
        default: aVal = a.distanceKm; bVal = b.distanceKm;
      }
      if (typeof aVal === 'string') return this.sortDirection === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
      return this.sortDirection === 'asc' ? aVal - bVal : bVal - aVal;
    });

    const criteriaChips = criteriaToChips(criteria).map(c => `<span class="criteria-tag">${c}</span>`).join('');
    const weekLabels = this.lastWeekIds
      ? this.dataManager.weeks.filter(w => this.lastWeekIds.includes(w.id)).map(w => w.label)
      : [];

    container.innerHTML = `
      <div class="challenge-summary">
        <div class="challenge-summary-title">🏆 Challenge Results</div>
        <div style="display:flex;gap:var(--space-xl);margin-bottom:var(--space-md);flex-wrap:wrap">
          <div><div class="stat-label">Passed</div><div style="font-size:24px;font-weight:800;color:var(--success)">${passedCount}</div></div>
          <div><div class="stat-label">Failed</div><div style="font-size:24px;font-weight:800;color:var(--danger)">${totalCount - passedCount}</div></div>
          <div><div class="stat-label">Total</div><div style="font-size:24px;font-weight:800;color:var(--text-primary)">${totalCount}</div></div>
          <div><div class="stat-label">Pass Rate</div><div style="font-size:24px;font-weight:800;color:var(--strava-orange)">${totalCount > 0 ? Math.round(passedCount / totalCount * 100) : 0}%</div></div>
        </div>
        <div class="challenge-criteria">${criteriaChips}</div>
      </div>

      <div class="results-header">
        <div class="results-count">Showing <strong>${totalCount}</strong> athletes · <strong style="color:var(--success)">${passedCount} passed</strong></div>
        <div class="btn-group">
          ${passedCount > 0 ? `<button class="btn btn-gold btn-sm" id="btn-finalize-challenge">🏆 Finalize Challenge</button>` : ''}
          <button class="btn btn-secondary btn-sm" id="btn-filter-passed">Show Passed Only</button>
          <button class="btn btn-secondary btn-sm" id="btn-filter-all">Show All</button>
          <button class="btn btn-secondary btn-sm" id="btn-export-csv">📥 Export CSV</button>
        </div>
      </div>

      <div class="table-wrapper">
        <table class="results-table" id="results-table">
          <thead>
            <tr>
              <th data-sort="rank" style="width:50px"># <span class="sort-icon">↕</span></th>
              <th data-sort="name">Athlete <span class="sort-icon">↕</span></th>
              <th data-sort="distanceKm">Distance <span class="sort-icon">↕</span></th>
              <th data-sort="totalActivities">Activities <span class="sort-icon">↕</span></th>
              <th data-sort="totalMovingTime">Time <span class="sort-icon">↕</span></th>
              <th data-sort="avgPaceMinPerKm">Pace <span class="sort-icon">↕</span></th>
              <th data-sort="avgDistancePerActivityKm">Avg/Act <span class="sort-icon">↕</span></th>
              <th data-sort="totalElevGain">Elev <span class="sort-icon">↕</span></th>
              <th data-sort="overallProgress">Progress <span class="sort-icon">↕</span></th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${results.map((r, i) => this.renderResultRow(r, i + 1)).join('')}
          </tbody>
        </table>
      </div>
    `;

    // Sort headers
    container.querySelectorAll('th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const col = th.dataset.sort;
        if (col === 'rank') { this.sortColumn = 'distanceKm'; this.sortDirection = 'desc'; }
        else if (this.sortColumn === col) { this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc'; }
        else { this.sortColumn = col; this.sortDirection = col === 'avgPaceMinPerKm' ? 'asc' : 'desc'; }
        this.renderResults(this.lastResults, criteria);
      });
    });
    const sortedTh = container.querySelector(`th[data-sort="${this.sortColumn}"]`);
    if (sortedTh) sortedTh.classList.add('sorted');

    // Filters
    document.getElementById('btn-filter-passed').addEventListener('click', () => {
      this.renderResults(this.lastResults.filter(r => r.passed), criteria);
    });
    document.getElementById('btn-filter-all').addEventListener('click', () => {
      this.renderResults(this.lastResults, criteria);
    });
    document.getElementById('btn-export-csv').addEventListener('click', () => this.exportCSV(results));

    // Finalize
    const finalizeBtn = document.getElementById('btn-finalize-challenge');
    if (finalizeBtn) {
      finalizeBtn.addEventListener('click', () => {
        this.showFinalizeModal(this.lastResults, criteria, weekLabels);
      });
    }

    container.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  renderResultRow(result, rank) {
    const initials = result.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
    const progressPercent = Math.round(result.overallProgress * 100);
    const progressClass = progressPercent >= 100 ? 'complete' : progressPercent < 50 ? 'low' : '';

    return `
      <tr class="${result.passed ? 'passed' : 'failed'}">
        <td><span class="rank-cell ${rank <= 3 ? 'top-3' : ''}">${rank}</span></td>
        <td><div class="athlete-cell"><div class="athlete-avatar">${escapeHtml(initials)}</div><div><div class="athlete-name">${escapeHtml(result.name)}</div><div class="athlete-id">#${result.athleteId}</div></div></div></td>
        <td><span class="metric-value">${result.distanceKm.toFixed(1)} km</span></td>
        <td><span class="metric-value">${result.totalActivities}</span></td>
        <td><span class="metric-value">${result.totalTimeFormatted}</span></td>
        <td><span class="metric-value">${result.avgPaceFormatted}/km</span></td>
        <td><span class="metric-value">${result.avgDistancePerActivityKm.toFixed(1)} km</span></td>
        <td><span class="metric-value">${result.totalElevGain.toFixed(0)} m</span></td>
        <td><div style="display:flex;align-items:center;gap:8px"><div class="progress-bar"><div class="progress-fill ${progressClass}" style="width:${progressPercent}%"></div></div><span style="font-size:12px;color:var(--text-muted);font-weight:600">${progressPercent}%</span></div></td>
        <td><span class="status-badge ${result.passed ? 'pass' : 'fail'}">${result.passed ? '✓ Pass' : '✗ Fail'}</span></td>
      </tr>
    `;
  }

  // --- Finalize Modal ---
  showFinalizeModal(results, criteria, weekLabels) {
    const modal = document.getElementById('modal-overlay');
    const content = document.getElementById('modal-content');
    const passedCount = results.filter(r => r.passed).length;

    content.innerHTML = `
      <div class="modal-header">
        <div class="modal-title">🏆 Finalize Challenge</div>
        <button class="modal-close" id="modal-close-btn">×</button>
      </div>
      <p style="color:var(--text-secondary);font-size:14px;margin-bottom:var(--space-lg)">
        Save this challenge with <strong style="color:var(--success)">${passedCount} passed</strong> athletes to the Trophy Room.
        You can then pick winners from there.
      </p>
      <div class="form-group">
        <label class="form-label" for="challenge-name">Challenge Name</label>
        <input type="text" id="challenge-name" class="form-input" placeholder="e.g. Consistency Challenge - Week 32" />
      </div>
      <div class="btn-group" style="justify-content:flex-end;margin-top:var(--space-lg)">
        <button class="btn btn-secondary" id="btn-cancel-finalize">Cancel</button>
        <button class="btn btn-gold" id="btn-confirm-finalize">🏆 Save to Trophy Room</button>
      </div>
    `;

    modal.classList.remove('hidden');

    document.getElementById('modal-close-btn').addEventListener('click', () => modal.classList.add('hidden'));
    document.getElementById('btn-cancel-finalize').addEventListener('click', () => modal.classList.add('hidden'));
    document.getElementById('btn-confirm-finalize').addEventListener('click', () => {
      const name = document.getElementById('challenge-name').value.trim();
      if (!name) { this.showToast('Please enter a challenge name', 'error'); return; }

      this.challengeHistory.addChallenge(name, criteria, weekLabels, results);
      modal.classList.add('hidden');
      this.showToast(`"${name}" saved to Trophy Room! 🏆`, 'success');
      this.switchTab('trophy');
    });
  }

  // --- Trophy Room ---
  refreshTrophyRoom() {
    const container = document.getElementById('trophy-room-content');
    const challenges = this.challengeHistory.challenges;

    if (challenges.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">🏆</div>
          <p class="empty-state-title">No Challenges Yet</p>
          <p class="empty-state-desc">Run a challenge from the Challenge tab and click "Finalize Challenge" to save results here.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = `<div class="trophy-grid">${challenges.map(c => this.renderTrophyCard(c)).join('')}</div>`;

    // Bind card action buttons
    container.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.challengeId;
        const action = btn.dataset.action;

        if (action === 'pick-winner') this.openPickerModal(id);
        else if (action === 'view-results') this.showChallengeResults(id);
        else if (action === 'add-athlete') this.openAddAthleteModal(id);
        else if (action === 'delete') {
          if (confirm('Delete this challenge permanently?')) {
            this.challengeHistory.deleteChallenge(id);
            this.refreshTrophyRoom();
            this.showToast('Challenge deleted', 'success');
          }
        }
        else if (action === 'reset-winners') {
          if (confirm('Reset all winners for this challenge?')) {
            this.challengeHistory.resetWinners(id);
            this.refreshTrophyRoom();
            this.showToast('Winners reset', 'success');
          }
        }
      });
    });
  }

  renderTrophyCard(challenge) {
    const chips = criteriaToChips(challenge.criteria).map(c => `<span class="trophy-criteria-chip">${c}</span>`).join('');
    const winnersHtml = challenge.winners.length > 0 ? `
      <div class="trophy-winners">
        <div class="trophy-winners-title">🥇 Winners</div>
        ${challenge.winners.map((w, i) => `
          <div class="trophy-winner-item">
            <div class="trophy-winner-medal">${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : '🏅'}</div>
            <span class="trophy-winner-name">${escapeHtml(w.name)}</span>
          </div>
        `).join('')}
      </div>
    ` : '';

    return `
      <div class="trophy-card">
        <div class="trophy-card-banner"></div>
        <div class="trophy-card-body">
          <div class="trophy-card-title">🏆 ${escapeHtml(challenge.name)}</div>
          <div class="trophy-card-date">${formatDate(challenge.createdAt)}${challenge.weekLabels?.length ? ' · ' + challenge.weekLabels.join(', ') : ''}</div>
          <div class="trophy-card-stats">
            <div class="trophy-stat-item"><div class="trophy-stat-value green">${challenge.passedCount}</div><div class="trophy-stat-label">Passed</div></div>
            <div class="trophy-stat-item"><div class="trophy-stat-value red">${challenge.failedCount}</div><div class="trophy-stat-label">Failed</div></div>
            <div class="trophy-stat-item"><div class="trophy-stat-value orange">${challenge.totalAthletes > 0 ? Math.round(challenge.passedCount / challenge.totalAthletes * 100) : 0}%</div><div class="trophy-stat-label">Rate</div></div>
          </div>
          <div class="trophy-card-criteria">${chips}</div>
          ${winnersHtml}
          <div class="trophy-card-actions">
            ${challenge.passedCount > 0 ? `<button class="btn btn-gold btn-sm" data-action="pick-winner" data-challenge-id="${challenge.id}">🎰 Pick Winner</button>` : ''}
            <button class="btn btn-secondary btn-sm" data-action="view-results" data-challenge-id="${challenge.id}">📊 View Results</button>
            <button class="btn btn-secondary btn-sm" data-action="add-athlete" data-challenge-id="${challenge.id}">＋ Add Athlete</button>
            ${challenge.winners.length > 0 ? `<button class="btn btn-secondary btn-sm" data-action="reset-winners" data-challenge-id="${challenge.id}">↺ Reset Winners</button>` : ''}
            <button class="btn btn-danger btn-sm" data-action="delete" data-challenge-id="${challenge.id}">🗑️</button>
          </div>
        </div>
      </div>
    `;
  }

  openAddAthleteModal(challengeId) {
    const modal = document.getElementById('modal-overlay');
    const content = document.getElementById('modal-content');

    content.innerHTML = `
      <div class="modal-header">
        <div class="modal-title">＋ Add Athlete Manually</div>
        <button class="modal-close" id="modal-close-btn">×</button>
      </div>

      <div class="form-group">
        <label class="form-label" for="manual-athlete-name">Athlete Name</label>
        <input type="text" id="manual-athlete-name" class="form-input" placeholder="e.g. Sam Green" />
      </div>

      <div class="form-group">
        <label class="form-label" for="manual-athlete-id">Athlete ID (optional)</label>
        <input type="text" id="manual-athlete-id" class="form-input" placeholder="Optional if you want to match an existing athlete" />
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="manual-athlete-distance">Distance (km)</label>
          <input type="number" id="manual-athlete-distance" class="form-input" min="0" step="0.1" value="0" />
        </div>
        <div class="form-group">
          <label class="form-label" for="manual-athlete-activities">Activities</label>
          <input type="number" id="manual-athlete-activities" class="form-input" min="0" step="1" value="1" />
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="manual-athlete-time">Total Time (minutes)</label>
          <input type="number" id="manual-athlete-time" class="form-input" min="0" step="1" value="0" />
        </div>
        <div class="form-group">
          <label class="form-label" for="manual-athlete-elevation">Elevation (m)</label>
          <input type="number" id="manual-athlete-elevation" class="form-input" min="0" step="1" value="0" />
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="manual-athlete-passed">Result Status</label>
        <select id="manual-athlete-passed" class="form-input">
          <option value="true">Passed</option>
          <option value="false">Failed</option>
        </select>
      </div>

      <div class="btn-group" style="justify-content:flex-end;margin-top:var(--space-lg)">
        <button class="btn btn-secondary" id="btn-cancel-manual-athlete">Cancel</button>
        <button class="btn btn-primary" id="btn-confirm-manual-athlete">Add Athlete</button>
      </div>
    `;

    modal.classList.remove('hidden');
    document.getElementById('modal-close-btn').addEventListener('click', () => modal.classList.add('hidden'));
    document.getElementById('btn-cancel-manual-athlete').addEventListener('click', () => modal.classList.add('hidden'));
    document.getElementById('btn-confirm-manual-athlete').addEventListener('click', () => {
      const name = document.getElementById('manual-athlete-name').value.trim();
      if (!name) {
        this.showToast('Please enter an athlete name', 'error');
        return;
      }

      const athlete = {
        name,
        athleteId: document.getElementById('manual-athlete-id').value.trim() || `manual-${Date.now()}`,
        distanceKm: Number(document.getElementById('manual-athlete-distance').value || 0),
        totalActivities: Number(document.getElementById('manual-athlete-activities').value || 0),
        totalMovingTime: Number(document.getElementById('manual-athlete-time').value || 0) * 60,
        totalElevGain: Number(document.getElementById('manual-athlete-elevation').value || 0),
        passed: document.getElementById('manual-athlete-passed').value === 'true',
      };

      this.challengeHistory.addAthleteResult(challengeId, athlete);
      modal.classList.add('hidden');
      this.refreshTrophyRoom();
      this.showToast(`${name} added to this challenge`, 'success');
    });
  }

  // --- View Challenge Results Modal ---
  showChallengeResults(challengeId) {
    const challenge = this.challengeHistory.getChallenge(challengeId);
    if (!challenge) return;

    const modal = document.getElementById('modal-overlay');
    const content = document.getElementById('modal-content');

    const rows = challenge.allResults
      .sort((a, b) => b.distanceKm - a.distanceKm)
      .map((r, i) => {
        const initials = r.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
        const isWinner = challenge.winners.some(w => w.athleteId === r.athleteId);
        return `
          <tr class="${r.passed ? 'passed' : 'failed'}">
            <td><span class="rank-cell ${i < 3 ? 'top-3' : ''}">${i + 1}</span></td>
            <td><div class="athlete-cell"><div class="athlete-avatar">${escapeHtml(initials)}</div><div class="athlete-name">${escapeHtml(r.name)}${isWinner ? ' 🥇' : ''}</div></div></td>
            <td>${r.distanceKm.toFixed(1)} km</td>
            <td>${r.totalActivities}</td>
            <td>${r.totalTimeFormatted}</td>
            <td>${r.avgPaceFormatted}/km</td>
            <td><span class="status-badge ${r.passed ? 'pass' : 'fail'}">${r.passed ? '✓' : '✗'}</span></td>
          </tr>
        `;
      }).join('');

    content.innerHTML = `
      <div class="modal-header">
        <div class="modal-title">📊 ${escapeHtml(challenge.name)}</div>
        <button class="modal-close" id="modal-close-btn">×</button>
      </div>
      <div class="table-wrapper" style="max-height:60vh;overflow-y:auto">
        <table class="results-table">
          <thead><tr><th>#</th><th>Athlete</th><th>Distance</th><th>Activities</th><th>Time</th><th>Pace</th><th>Status</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;

    modal.classList.remove('hidden');
    document.getElementById('modal-close-btn').addEventListener('click', () => modal.classList.add('hidden'));
  }

  // --- Winner Picker ---
  openPickerModal(challengeId) {
    const challenge = this.challengeHistory.getChallenge(challengeId);
    if (!challenge) return;

    const modal = document.getElementById('modal-overlay');
    const content = document.getElementById('modal-content');
    const winnerIds = new Set(challenge.winners.map(w => w.athleteId));
    const pool = challenge.passedAthletes.filter(a => !winnerIds.has(a.athleteId));

    if (pool.length === 0) {
      this.showToast('All passed athletes have already been picked as winners!', 'error');
      return;
    }

    content.innerHTML = `
      <div class="modal-header">
        <div class="modal-title">🎰 Pick a Winner — ${escapeHtml(challenge.name)}</div>
        <button class="modal-close" id="modal-close-btn">×</button>
      </div>

      <div class="picker-layout">
        <div class="picker-pool">
          <div class="picker-col-title">🏃 Eligible Athletes (${pool.length})</div>
          <div id="picker-pool-list">
            ${pool.map(a => {
              const initials = a.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
              return `<div class="picker-athlete-item in-pool" data-athlete-id="${a.athleteId}"><div class="picker-avatar-sm">${escapeHtml(initials)}</div><span>${escapeHtml(a.name)}</span></div>`;
            }).join('')}
          </div>
        </div>
        <div class="picker-winners-col">
          <div class="picker-col-title gold">🏆 Winners (${challenge.winners.length})</div>
          <div id="picker-winners-list">
            ${challenge.winners.map((w, i) => {
              const initials = w.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
              return `<div class="picker-athlete-item winner-item"><div class="picker-avatar-sm">${i === 0 ? '🥇' : i === 1 ? '🥈' : '🥉'}</div><span>${escapeHtml(w.name)}</span></div>`;
            }).join('')}
          </div>
        </div>
      </div>

      <div class="picker-btn-container">
        <button class="btn btn-gold btn-lg" id="btn-spin-picker">
          🎰 Spin & Pick Winner
        </button>
      </div>
    `;

    modal.classList.remove('hidden');
    document.getElementById('modal-close-btn').addEventListener('click', () => {
      if (this.pickerInterval) clearInterval(this.pickerInterval);
      modal.classList.add('hidden');
    });

    document.getElementById('btn-spin-picker').addEventListener('click', () => {
      this.spinPicker(challengeId, pool);
    });
  }

  spinPicker(challengeId, pool) {
    if (pool.length === 0) return;

    const btn = document.getElementById('btn-spin-picker');
    btn.disabled = true;
    btn.textContent = '🎰 Spinning...';

    const items = document.querySelectorAll('#picker-pool-list .picker-athlete-item');
    let currentIndex = 0;
    let speed = 50;
    let rounds = 0;
    const totalRounds = pool.length * 3 + Math.floor(Math.random() * pool.length);
    const winnerIndex = Math.floor(Math.random() * pool.length);
    const targetRound = pool.length * 2 + winnerIndex;

    const highlight = (index) => {
      items.forEach(item => item.classList.remove('highlighted'));
      if (items[index]) {
        items[index].classList.add('highlighted');
        items[index].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    };

    const step = () => {
      highlight(currentIndex);
      currentIndex = (currentIndex + 1) % pool.length;
      rounds++;

      // Slow down as we approach the target
      if (rounds > totalRounds * 0.6) speed = 100;
      if (rounds > totalRounds * 0.75) speed = 180;
      if (rounds > totalRounds * 0.85) speed = 300;
      if (rounds > totalRounds * 0.92) speed = 500;
      if (rounds > totalRounds * 0.97) speed = 700;

      if (rounds >= totalRounds) {
        // Land on winner
        const winner = pool[winnerIndex];
        highlight(winnerIndex);

        setTimeout(() => {
          // Save winner
          this.challengeHistory.addWinner(challengeId, winner);

          // Close modal
          document.getElementById('modal-overlay').classList.add('hidden');

          // Show celebration
          this.showCelebration(winner.name);

          // Refresh trophy room
          setTimeout(() => this.refreshTrophyRoom(), 500);
        }, 800);

        return;
      }

      this.pickerInterval = setTimeout(step, speed);
    };

    step();
  }

  // --- Celebration ---
  showCelebration(winnerName) {
    ConfettiEngine.launch(4000);

    const overlay = document.getElementById('celebration-overlay');
    document.getElementById('celebration-name').textContent = winnerName;
    overlay.classList.remove('hidden');

    document.getElementById('btn-celebration-dismiss').addEventListener('click', () => {
      overlay.classList.add('hidden');
    }, { once: true });

    // Auto-dismiss after 8 seconds
    setTimeout(() => {
      overlay.classList.add('hidden');
    }, 8000);
  }

  // --- Name Mapping ---
  refreshNameMapping() {
    const container = document.getElementById('name-mapping-container');
    const athleteIds = this.dataManager.getAllAthleteIds();

    if (athleteIds.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">👤</div><p class="empty-state-desc">No athletes found. Import data first.</p></div>';
      return;
    }

    container.innerHTML = `
      <p style="color:var(--text-secondary);font-size:13px;margin-bottom:var(--space-md)">Map athlete IDs to display names. Changes are saved automatically.</p>
      <table class="name-mapping-table">
        <thead><tr>
          <th style="padding:8px 12px;color:var(--text-secondary);font-size:12px;text-transform:uppercase;border-bottom:1px solid var(--border-medium)">Athlete ID</th>
          <th style="padding:8px 12px;color:var(--text-secondary);font-size:12px;text-transform:uppercase;border-bottom:1px solid var(--border-medium)">Display Name</th>
        </tr></thead>
        <tbody>
          ${athleteIds.map(id => `
            <tr>
              <td style="font-family:var(--font-mono);font-size:13px;color:var(--text-muted)">${id}</td>
              <td><input type="text" data-athlete-id="${id}" value="${escapeHtml(this.dataManager.getAthleteName(id))}" placeholder="Enter name..."></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    container.querySelectorAll('input[data-athlete-id]').forEach(input => {
      input.addEventListener('change', () => {
        this.dataManager.setAthleteName(input.dataset.athleteId, input.value.trim());
      });
    });
  }

  // --- Export ---
  bindExportActions() {
    document.getElementById('btn-export-data').addEventListener('click', () => {
      if (this.dataManager.weeks.length === 0 && this.challengeHistory.challenges.length === 0) {
        this.showToast('No data to export', 'error');
        return;
      }
      // Combine all data into one export
      const combined = {
        version: 1,
        exportedAt: new Date().toISOString(),
        weeks: this.dataManager.weeks,
        athleteNames: this.dataManager.athleteNames,
        challengeHistory: this.challengeHistory.challenges,
      };
      downloadFile(JSON.stringify(combined, null, 2), `strava-tracker-${new Date().toISOString().split('T')[0]}.json`, 'application/json');
      this.showToast('All data exported successfully', 'success');
    });
  }

  exportCSV(results) {
    const headers = ['Rank', 'Name', 'Athlete ID', 'Distance (km)', 'Activities', 'Moving Time', 'Avg Pace (/km)', 'Avg per Activity (km)', 'Elevation (m)', 'Status'];
    const rows = results.map((r, i) => [
      i + 1, r.name, r.athleteId, r.distanceKm.toFixed(1), r.totalActivities,
      r.totalTimeFormatted, r.avgPaceFormatted, r.avgDistancePerActivityKm.toFixed(1),
      r.totalElevGain.toFixed(0), r.passed ? 'PASS' : 'FAIL',
    ]);
    const csv = [headers, ...rows].map(row =>
      row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')
    ).join('\n');
    downloadFile(csv, `challenge-results-${new Date().toISOString().split('T')[0]}.csv`, 'text/csv');
    this.showToast('CSV exported', 'success');
  }

  // --- Toast ---
  showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<span>${type === 'success' ? '✓' : type === 'error' ? '✗' : 'ℹ'}</span><span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => { toast.classList.add('leaving'); setTimeout(() => toast.remove(), 300); }, 3000);
  }
}

// ============================================================
// INITIALIZE
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
  window.app = new AppUI();
});
