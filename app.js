/* ═══════════════════════════════════════════════════════════════
   РК Калькулятор экспозиции — app.js
   Физико-математическая логика:
     • импульсные аппараты (pulse)
     • постоянный потенциал (dc)
     • полупериодные (ac_halfwave)
   ГОСТ 7512-82 / 31385-2023 / 32569-2013 / 23055-78
   Калибровка по факту, поправки на температуру/износ/экраны,
   добавление своих аппаратов + экспорт в JSON.
   ═══════════════════════════════════════════════════════════════ */

'use strict';

/* ──────────────────────────────────────────────────────────────
   КОНСТАНТЫ
   ────────────────────────────────────────────────────────────── */
const APP_VERSION   = '1.0.0';
const LS_APPARATS   = 'rk-apparats-custom-v1';
const LS_GOSTS      = 'rk-gosts-cache-v1';
const LS_APPARATS_C = 'rk-apparats-cache-v1';
const LS_CALIB      = 'rk-calibration-v1';
const LS_SETTINGS   = 'rk-settings-v1';

const REF_DOSE_DIST   = 500;   // мм — опорное расстояние для импульсных
const REF_DOSE_TIME   = 90;    // с  — опорное время для импульсных
const REF_DENSITY     = 2.0;   // опорная плотность (базовая для расчётов)
const REF_FILM_GRAD   = 3.5;   // опорный градиент плёнки (C5, для импульсных)

/* ──────────────────────────────────────────────────────────────
   ГЛОБАЛЬНОЕ СОСТОЯНИЕ
   ────────────────────────────────────────────────────────────── */
const State = {
  apparats:    [],        // все аппараты (база + пользовательские)
  films:       [],        // плёнки
  filmFormats: [],        // форматы
  screens:     [],        // экраны
  gosts:       [],        // ГОСТы
  weldBonus:   {},        // значения по умолчанию для усиления шва
  calibration: {},        // { apparatusId: coefficient }
  lastResult:  null,      // последний расчёт (для копирования)
  installPrompt: null
};

/* ──────────────────────────────────────────────────────────────
   УТИЛИТЫ
   ────────────────────────────────────────────────────────────── */
const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function fmt(n, digits = 2) {
  if (n === null || n === undefined || !isFinite(n)) return '—';
  return Number(n).toFixed(digits);
}

function fmtTime(sec) {
  if (!isFinite(sec) || sec <= 0) return '—';
  if (sec < 60)   return `${sec.toFixed(1)} с`;
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  if (m < 60) return `${m} мин ${s.toFixed(0)} с`;
  const h = Math.floor(m / 60);
  return `${h} ч ${m - h * 60} мин`;
}

function toast(msg, type = '') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast ' + type;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 2600);
  el.classList.remove('hidden');
}

/* Безопасный парсинг localStorage */
function lsGet(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}
function lsSet(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; }
  catch { return false; }
}

/* ──────────────────────────────────────────────────────────────
   ЗАГРУЗКА ДАННЫХ (fetch + кэш localStorage)
   ────────────────────────────────────────────────────────────── */
async function loadJSON(url, cacheKey) {
  try {
    const resp = await fetch(url, { cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    if (cacheKey) lsSet(cacheKey, data);
    return data;
  } catch (err) {
    const cached = cacheKey ? lsGet(cacheKey) : null;
    if (cached) return cached;
    console.warn(`[loadJSON] ${url}:`, err);
    return null;
  }
}

async function loadAllData() {
  const [apparatsData, gostsData] = await Promise.all([
    loadJSON('./apparats.json', LS_APPARATS_C),
    loadJSON('./gosts.json',    LS_GOSTS)
  ]);

  if (apparatsData) {
    State.apparats    = apparatsData.apparatus || [];
    State.films       = apparatsData.films || [];
    State.filmFormats = apparatsData.film_formats || [];
    State.screens     = apparatsData.screens || [];
    // Объединяем с пользовательскими
    const custom = lsGet(LS_APPARATS, []);
    custom.forEach(a => {
      const idx = State.apparats.findIndex(x => x.id === a.id);
      if (idx >= 0) State.apparats[idx] = a;
      else State.apparats.push(a);
    });
  }

  if (gostsData) {
    State.gosts     = gostsData.standards || [];
    State.weldBonus = gostsData.weld_reinforcement_defaults || {};
  }

  State.calibration = lsGet(LS_CALIB, {});
}

/* ──────────────────────────────────────────────────────────────
   ЗАПОЛНЕНИЕ <select>-полей
   ────────────────────────────────────────────────────────────── */
function populateGosts() {
  const sel = $('#gost-select');
  sel.innerHTML = '';
  State.gosts.forEach(g => {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.name;
    sel.appendChild(opt);
  });
}

function populateApparatus() {
  const sel = $('#apparatus-select');
  const prev = sel.value;
  sel.innerHTML = '';
  State.apparats.forEach(a => {
    const opt = document.createElement('option');
    opt.value = a.id;
    const custom = lsGet(LS_APPARATS, []).some(c => c.id === a.id);
    opt.textContent = `${a.name}${custom ? ' ★' : ''}`;
    sel.appendChild(opt);
  });
  if (prev && State.apparats.some(a => a.id === prev)) sel.value = prev;
}

function populateFilms() {
  const sel = $('#film-type');
  sel.innerHTML = '';
  State.films.forEach(f => {
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.textContent = `${f.name} (G=${f.gradient})`;
    sel.appendChild(opt);
  });
}

function populateFilmFormats() {
  const sel = $('#film-format');
  sel.innerHTML = '';
  State.filmFormats.forEach(f => {
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.textContent = f.name;
    sel.appendChild(opt);
  });
}

function populateScreens() {
  const sel = $('#screen-type');
  sel.innerHTML = '';
  State.screens.forEach(s => {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.name;
    sel.appendChild(opt);
  });
}

/* ──────────────────────────────────────────────────────────────
   ПОЛУЧЕНИЕ ВХОДНЫХ ДАННЫХ
   ────────────────────────────────────────────────────────────── */
function getInputs() {
  const gostId       = $('#gost-select').value;
  const gost         = State.gosts.find(g => g.id === gostId) || State.gosts[0];
  const objectType   = $('#object-type').value;
  const S            = parseFloat($('#thickness-s').value) || 0;
  const reinforcement = parseFloat($('#weld-reinforcement').value) || 0;
  const root         = parseFloat($('#root-penetration').value) || 0;
  const pipeD        = parseFloat($('#pipe-diameter').value) || 0;
  const apparatusId  = $('#apparatus-select').value;
  const apparatus    = State.apparats.find(a => a.id === apparatusId);
  const kv           = parseFloat($('#kv-range').value);
  const ma           = parseFloat($('#ma-range').value);
  const scheme       = $('#scheme-select').value;
  const focusDist    = parseFloat($('#focus-distance').value) || 0;
  const filmId       = $('#film-type').value;
  const film         = State.films.find(f => f.id === filmId);
  const screenId     = $('#screen-type').value;
  const screen       = State.screens.find(s => s.id === screenId);
  const filmFormatId = $('#film-format').value;
  const filmFormat   = State.filmFormats.find(f => f.id === filmFormatId);
  const targetD      = parseFloat($('#target-density').value);
  const tempDev      = parseFloat($('#temp-developer').value) || 20;
  const tubeWear     = parseFloat($('#tube-wear').value) || 0;
  const count        = parseInt($('#exposure-count').value) || 1;
  const pipeCat      = $('#pipe-category').value;
  const defectClass  = $('#defect-class').value;

  return {
    gost, gostId, objectType, S, reinforcement, root, pipeD,
    apparatus, kv, ma, scheme, focusDist,
    film, screen, filmFormat, targetD,
    tempDev, tubeWear, count, pipeCat, defectClass
  };
}

/* ──────────────────────────────────────────────────────────────
   РАДИАЦИОННАЯ ТОЛЩИНА H
   ────────────────────────────────────────────────────────────── */
function computeH(inp) {
  const { objectType, S, reinforcement, root } = inp;
  switch (objectType) {
    case 'weld':
      // Через 1 стенку: S + усиление + проплав (справочно, они «утолщают» шов)
      return S + reinforcement + root;
    case 'tank':
      // РВС: 1 стенка (схема через 1 стенку)
      return S;
    case 'pipe':
      // Зависит от схемы:
      // через 2 стенки на эллипс / на одну → 2S
      // через 1 стенку / панорамно → S
      // но в общем виде для расчёта используем 2S (наиболее консервативно)
      // однако схема передаётся отдельно — используем getSchemeH
      return S;
    case 'plate':
      return S;
    case 'casting':
      return S;
    default:
      return S;
  }
}

function getSchemeH(inp, scheme) {
  // Радиационная толщина с учётом схемы
  const { S, reinforcement, root } = inp;
  const weldExtra = reinforcement + root;
  switch (scheme) {
    case 'through_one_wall':
      return S + weldExtra;
    case 'through_two_walls_ellipse':
    case 'through_two_walls_one':
      return 2 * S + weldExtra;
    case 'panoramic':
      return S + weldExtra;
    default:
      return S + weldExtra;
  }
}

/* ──────────────────────────────────────────────────────────────
   ИНТЕРПОЛЯЦИЯ HVL ПО ТАБЛИЦЕ
   ────────────────────────────────────────────────────────────── */
function interpolateHVL(kv, table) {
  if (!table || !table.length) return 2.5;
  if (kv <= table[0].kv) return table[0].hvl;
  if (kv >= table[table.length - 1].kv) return table[table.length - 1].hvl;
  for (let i = 0; i < table.length - 1; i++) {
    const a = table[i], b = table[i + 1];
    if (kv >= a.kv && kv <= b.kv) {
      const t = (kv - a.kv) / (b.kv - a.kv);
      return a.hvl + t * (b.hvl - a.hvl);
    }
  }
  return 2.5;
}

/* ──────────────────────────────────────────────────────────────
   ОПРЕДЕЛЕНИЕ КЛАССА ЧУВСТВИТЕЛЬНОСТИ И ТРЕБУЕМОЙ ЧУВСТВИТЕЛЬНОСТИ
   ────────────────────────────────────────────────────────────── */
function getRequiredSensitivity(gost, H, sensitivityClass) {
  if (!gost || !gost.sensitivity_table) return { required: 0.4, wire: 0.4, wireNum: 6 };
  const row = gost.sensitivity_table.find(r =>
    H >= r.h_min && H < r.h_max
  ) || gost.sensitivity_table[gost.sensitivity_table.length - 1];
  const key = `class${sensitivityClass}`;
  let required = row[key] ?? row['class2'] ?? 0.4;

  // Подбор проволочного эталона: ищем ближайший провод ≥ required
  const wires = gost.wire_set_mm || [0.10,0.16,0.20,0.25,0.32,0.40,0.50,0.63,0.80,1.00,1.25,1.60,2.00,2.50,3.20,4.00];
  let idx = wires.findIndex(w => w >= required - 1e-6);
  if (idx < 0) idx = wires.length - 1;
  const wire = wires[idx];
  // Номер провода (1-индексный, 0.10 = 1)
  const wireNum = idx + 1;
  return { required, wire, wireNum, wires };
}

/* ──────────────────────────────────────────────────────────────
   ВЫБОР КЛАССА ЧУВСТВИТЕЛЬНОСТИ ПО ПРОЕКТУ
   ────────────────────────────────────────────────────────────── */
function resolveSensitivityClass(inp) {
  const { gost, gostId, pipeCat, objectType } = inp;

  // ГОСТ 31385-2023: только 2 класс
  if (gostId === 'gost-31385-2023') return 2;
  // ГОСТ 32569-2013: зависит от категории
  if (gostId === 'gost-32569-2013') {
    const cat = (gost.categories || []).find(c => c.id === pipeCat);
    return cat ? cat.sensitivity_class : 2;
  }
  // ГОСТ 7512-82: пользователь может выбрать класс (по умолчанию 2)
  // Берём из объекта или по умолчанию 2
  return 2;
}

/* ──────────────────────────────────────────────────────────────
   F_min (минимальное фокусное расстояние) и U_g
   ────────────────────────────────────────────────────────────── */
function computeGeometry(inp, H, scheme, ugMax) {
  const { apparatus, focusDist } = inp;
  const d = apparatus.focus_mm || 2;
  const offset = apparatus.focus_offset_mm || 0;
  const F_total = focusDist + offset;   // реальное фокус-плёнка (от фокуса)

  // Объект-плёнка (b): для through_one_wall ≈ H (толщина просвечиваемого слоя)
  // для through_two_walls — приблизительно 2S + зазор
  let b;
  switch (scheme) {
    case 'through_one_wall':        b = H; break;
    case 'through_two_walls_ellipse': b = 2 * H; break;   // консервативно
    case 'through_two_walls_one':     b = 2 * H; break;
    case 'panoramic':                 b = H; break;
    default:                          b = H;
  }

  // a = F_total - b  (источник → входная поверхность объекта)
  let a = F_total - b;
  if (a < 1) a = 1;

  // Ug = d * b / a
  const Ug = d * b / a;

  // F_min из условия Ug ≤ Ug_max: F_total ≥ b + d*b/Ug_max
  const Fmin_total = b + (d * b) / ugMax;

  return { F_total, a, b, Ug, Fmin_total, d, offset };
}

/* ──────────────────────────────────────────────────────────────
   РАСЧЁТ ДЛЯ ИМПУЛЬСНЫХ АППАРАТОВ (pulse)
   ────────────────────────────────────────────────────────────── */
function calcPulse(inp, H, geometry) {
  const { apparatus, film, screen, targetD, tempDev, tubeWear, count } = inp;
  const F_total   = geometry.F_total;
  const refDose   = apparatus.ref_dose_mr_90s_500mm || 200;  // мР за 90с на 500мм
  const hvl       = apparatus.hvl_steel_mm || 2.5;
  const duty      = apparatus.duty_cycle_min_per_hour || 30;
  const pps       = apparatus.pulses_per_second || 3;

  // 1) Базовая доза в воздухе на расстоянии 500 мм за 90 с:
  const doseRateRef = refDose / REF_DOSE_TIME;   // мР/с на 500 мм

  // 2) Доза на реальном расстоянии (обратные квадраты)
  const distFactor = Math.pow(REF_DOSE_DIST / F_total, 2);
  const doseRate   = doseRateRef * distFactor;   // мР/с на F_total

  // 3) Ослабление в стали: 2^(H / HVL)
  const steelFactor = Math.pow(2, H / hvl);

  // 4) Время, необходимое для «стандартной» плотности D=2.0 (без учёта плёнки/экранов)
  //    Импульсный аппарат: опорная доза = та, что даёт D=2.0 на «эталонной» плёнке C5 без экранов.
  //    Время = 90с * (F/500)^2 * 2^(H/HVL) * (поправки)
  let t_sec = REF_DOSE_TIME * Math.pow(F_total / REF_DOSE_DIST, 2) * steelFactor;

  // 5) Поправка на плёнку (градиент) и целевую плотность
  //    D = G*log(E) → ΔE/E = 10^(ΔD/G)
  const filmGrad = (film && film.gradient) ? film.gradient : REF_FILM_GRAD;
  const densityFactor = Math.pow(10, (targetD - REF_DENSITY) / filmGrad);

  // 6) Поправка на экраны
  const screenFactor = (screen && screen.factor) ? screen.factor : 1.0;

  // 7) Температура проявителя (база 20°C). Ниже — медленнее проявление → нужно больше экспозиции
  let tempFactor = 1.0;
  if (tempDev < 20) tempFactor = 1 + (20 - tempDev) * 0.03;
  // Выше 20°C — не уменьшаем (можно переэкспонировать), но и не увеличиваем сильно
  if (tempDev > 22) tempFactor = Math.max(0.92, 1 - (tempDev - 20) * 0.02);

  // 8) Износ трубки / просадка АКБ
  const wearFactor = 1 + tubeWear / 100;

  // 9) Калибровка
  const calibKey = apparatus.id;
  const calibFactor = State.calibration[calibKey] || 1.0;

  // 10) Итоговое время (на один снимок)
  let t_final = t_sec * densityFactor * screenFactor * tempFactor * wearFactor * calibFactor;

  // 11) Нелинейность импульсных: при экспозиции > 3 мин (180 с) — падение энергии
  //     Добавляем 5% за каждую минуту сверх 3, максимум +40%
  let nonlinearFactor = 1.0;
  if (t_final > 180) {
    const extraMin = (t_final - 180) / 60;
    nonlinearFactor = 1 + Math.min(0.40, extraMin * 0.05);
    t_final *= nonlinearFactor;
  }

  // 12) Количество импульсов
  const pulses = Math.ceil(t_final * pps);

  // 13) Duty cycle: общее время серии
  const totalSec = t_final * count;
  const totalMin = totalSec / 60;
  let pauseMin = 0;
  if (totalMin > duty) {
    // В час можно работать не более duty минут → нужно ждать
    pauseMin = totalMin * (60 / duty - 1);
  }

  return {
    t_final, t_sec, densityFactor, screenFactor, tempFactor, wearFactor,
    calibFactor, nonlinearFactor, pulses, totalMin, pauseMin, duty,
    distFactor, steelFactor, filmGrad
  };
}

/* ──────────────────────────────────────────────────────────────
   РАСЧЁТ ДЛЯ АППАРАТОВ ПОСТОЯННОГО ПОТЕНЦИАЛА (dc)
   и полупериодных (ac_halfwave)
   ────────────────────────────────────────────────────────────── */
function calcDC(inp, H, geometry) {
  const { apparatus, film, screen, targetD, tempDev, tubeWear, count, kv, ma } = inp;
  const F_total = geometry.F_total;

  const ref_kv      = apparatus.ref_kv || 150;
  const ref_ma      = apparatus.ref_ma || 5.0;
  const ref_T       = apparatus.ref_thickness_mm || 10;
  const ref_F       = apparatus.ref_focus_distance_mm || 600;
  const ref_time    = apparatus.ref_time_sec || 60;
  const ref_density = apparatus.ref_density || 2.0;
  const hvlTable    = apparatus.hvl_table || [];
  const duty        = apparatus.duty_cycle_min_per_hour || 60;
  const effFactor   = apparatus.efficiency_factor || 1.0;  // 0.6 для AC

  // ── Ограничение тока по мощности ──
  let ma_actual = ma;
  let ma_limited = false;
  if (apparatus.max_power_w) {
    const maMaxPower = apparatus.max_power_w / kv;
    if (ma_actual > maMaxPower) {
      ma_actual = maMaxPower;
      ma_limited = true;
    }
  }
  if (apparatus.ma_max && ma_actual > apparatus.ma_max) {
    ma_actual = apparatus.ma_max;
    ma_limited = true;
  }

  // ── Фактор напряжения: I_экс ~ U^2 ──
  //     (при повышении кВ — интенсивность растёт квадратично)
  const kvFactor = Math.pow(kv / ref_kv, 2);

  // ── Фактор тока ──
  const maFactor = ma_actual / ref_ma;

  // ── Фактор расстояния (обратные квадраты) ──
  const distFactor = Math.pow(F_total / ref_F, 2);

  // ── Ослабление: HVL(U) для реального и опорного напряжений ──
  const hvlActual = interpolateHVL(kv, hvlTable);
  const hvlRef    = interpolateHVL(ref_kv, hvlTable);
  const attenActual = Math.pow(2, H / hvlActual);
  const attenRef    = Math.pow(2, ref_T / hvlRef);
  const attenRatio  = attenActual / attenRef;

  // ── Базовое время при целевой H ──
  let t_base = ref_time / (kvFactor * maFactor) * distFactor * attenRatio;

  // ── Для полупериодных: делим на эффективность (0.6) → время × 1/0.6 ──
  if (apparatus.type === 'ac_halfwave' && effFactor > 0) {
    t_base = t_base / effFactor;
  }

  // ── Поправка на плёнку и целевую плотность ──
  const filmGrad = (film && film.gradient) ? film.gradient : REF_FILM_GRAD;
  const densityFactor = Math.pow(10, (targetD - ref_density) / filmGrad);

  // ── Поправка на экраны ──
  const screenFactor = (screen && screen.factor) ? screen.factor : 1.0;

  // ── Температура ──
  let tempFactor = 1.0;
  if (tempDev < 20) tempFactor = 1 + (20 - tempDev) * 0.03;
  if (tempDev > 22) tempFactor = Math.max(0.92, 1 - (tempDev - 20) * 0.02);

  // ── Износ ──
  const wearFactor = 1 + tubeWear / 100;

  // ── Калибровка ──
  const calibFactor = State.calibration[apparatus.id] || 1.0;

  // ── Итог ──
  const t_final = t_base * densityFactor * screenFactor * tempFactor * wearFactor * calibFactor;

  // ── Duty cycle ──
  const totalSec = t_final * count;
  const totalMin = totalSec / 60;
  let pauseMin = 0;
  if (duty < 60 && totalMin > duty) {
    pauseMin = totalMin * (60 / duty - 1);
  }

  return {
    t_final, t_base,
    densityFactor, screenFactor, tempFactor, wearFactor, calibFactor,
    totalMin, pauseMin, duty,
    distFactor, kvFactor, maFactor, attenRatio,
    ma_actual, ma_limited,
    hvlActual, hvlRef, filmGrad,
    effFactor: apparatus.type === 'ac_halfwave' ? effFactor : 1
  };
}

/* ──────────────────────────────────────────────────────────────
   ГЛАВНЫЙ РАСЧЁТ
   ────────────────────────────────────────────────────────────── */
function calculate() {
  const inp = getInputs();

  // Валидация
  if (!inp.apparatus) { toast('Выберите аппарат', 'error'); return; }
  if (!inp.film)      { toast('Выберите плёнку', 'error'); return; }
  if (inp.S <= 0)     { toast('Толщина стенки должна быть > 0', 'error'); return; }
  if (inp.focusDist <= 0) { toast('Введите фокусное расстояние', 'error'); return; }

  // Класс чувствительности
  const sensClass = resolveSensitivityClass(inp);

  // H по схеме
  const scheme = inp.scheme;
  const H = getSchemeH(inp, scheme);

  // U_g_max по классу
  const ugMaxMap = { 1: 0.20, 2: 0.40, 3: 0.80 };
  const ugMax = ugMaxMap[sensClass] || 0.40;

  // Геометрия
  const geometry = computeGeometry(inp, H, scheme, ugMax);

  // Требуемая чувствительность + эталон
  const iqi = getRequiredSensitivity(inp.gost, H, sensClass);

  // Расчёт времени
  let result;
  if (inp.apparatus.type === 'pulse') {
    result = calcPulse(inp, H, geometry);
  } else {
    result = calcDC(inp, H, geometry);
  }

  // ── Проверка геометрии ──
  const geoWarning = geometry.Ug > ugMax
    ? `Геометрическая нерезкость U_g = ${fmt(geometry.Ug, 3)} мм превышает норму ${ugMax} мм для класса ${sensClass}. ` +
      `Требуется F ≥ ${fmt(geometry.Fmin_total, 0)} мм (сейчас F_total = ${fmt(geometry.F_total, 0)} мм). ` +
      `Увеличьте фокусное расстояние на ${fmt(Math.max(0, geometry.Fmin_total - geometry.F_total), 0)} мм.`
    : '';

  // ── Проверка минимального F из ГОСТ ──
  const fMinFromGost = geometry.Fmin_total;

  // ── Дополнительные предупреждения ──
  const warnings = [];
  if (geoWarning) warnings.push({ type: 'danger', text: geoWarning });
  if (result.ma_limited) {
    warnings.push({
      type: 'warn',
      text: `Ток ограничен по мощности: I = ${fmt(result.ma_actual, 2)} мА ` +
            `(паспортный предел ${inp.apparatus.max_power_w} Вт ÷ ${fmt(inp.kv, 0)} кВ). ` +
            `Время экспозиции увеличено.`
    });
  }
  if (inp.apparatus.type === 'pulse' && result.nonlinearFactor > 1.001) {
    warnings.push({
      type: 'warn',
      text: `Экспозиция превышает 3 мин — учтено падение энергии импульсов ` +
            `(коэффициент ${fmt(result.nonlinearFactor, 3)}).`
    });
  }
  if (result.pauseMin > 0.5) {
    warnings.push({
      type: 'warn',
      text: `Duty cycle ${inp.apparatus.duty_cycle_min_per_hour || 60} мин/час: ` +
            `серия из ${inp.count} сн. займёт ~${fmt(result.totalMin, 1)} мин работы. ` +
            `Требуется пауза на охлаждение не менее ${fmt(result.pauseMin, 1)} мин.`
    });
  }
  if (inp.gostId === 'gost-31385-2023') {
    warnings.push({
      type: 'info',
      text: `ГОСТ 31385-2023: D ≥ 1.8, 2-й класс чувствительности, ` +
            `перекрытие снимков по периметру ≥ 30 мм.`
    });
  }
  if (inp.gostId === 'gost-32569-2013' && inp.pipeD > 0) {
    if (inp.pipeD <= 114 && scheme !== 'through_two_walls_ellipse') {
      warnings.push({
        type: 'info',
        text: `ГОСТ 32569-2013: для Dн = ${inp.pipeD} мм ≤ 114 мм рекомендуется ` +
              `схема «через 2 стенки на эллипс» (2 снимка под 90°).`
      });
    }
    if (inp.pipeD > 114 && scheme === 'through_two_walls_ellipse') {
      warnings.push({
        type: 'info',
        text: `Для Dн > 114 мм схема «на эллипс» не применяется — ` +
              `используйте «через 2 стенки на одну» или панорамно.`
      });
    }
  }
  if (inp.screen && inp.screen.min_class && sensClass < inp.screen.min_class) {
    warnings.push({
      type: 'warn',
      text: `Экран «${inp.screen.name}» применим для класса ${inp.screen.min_class} и ниже. ` +
            `Для класса ${sensClass} выберите соответствующий экран.`
    });
  }
  // ГОСТ 7512: предупреждение о минимальной плотности
  if (inp.gostId === 'gost-7512-82' && inp.targetD < 1.5) {
    warnings.push({ type: 'warn', text: 'ГОСТ 7512-82: плотность D должна быть ≥ 1.5.' });
  }

  // ── Формируем объект результата ──
  const res = {
    ...result,
    H, scheme, sensClass, iqi, geometry, ugMax, fMinFromGost,
    warnings, inp,
    apparatus: inp.apparatus,
    film: inp.film,
    screen: inp.screen
  };

  State.lastResult = res;
  renderResult(res);
  renderGost23055(inp.gost, H, inp.defectClass);
}

/* ──────────────────────────────────────────────────────────────
   РЕНДЕР РЕЗУЛЬТАТА
   ────────────────────────────────────────────────────────────── */
function renderResult(res) {
  const section = $('#result-section');
  section.classList.remove('hidden');

  // Главное время
  const t = res.t_final;
  $('#result-time').textContent = t >= 60
    ? (t / 60).toFixed(1)
    : t.toFixed(1);
  $('#result-time-unit').textContent = t >= 60 ? 'минут' : 'секунд';

  $('#result-time-human').textContent = fmtTime(t);
  $('#result-pulses').textContent = res.pulses !== undefined
    ? `${res.pulses} имп. (${res.apparatus.pulses_per_second || 3} имп/с)`
    : '— (не импульсный)';

  $('#result-iqi').textContent = res.iqi.wire
    ? `${fmt(res.iqi.wire, 2)} мм (№${res.iqi.wireNum})`
    : '—';
  $('#result-class').textContent = `${res.sensClass}`;
  $('#result-H').textContent = `${fmt(res.H, 1)} мм`;
  $('#result-fmin').textContent = `${fmt(res.fMinFromGost, 0)} мм`;
  $('#result-ug').textContent = `${fmt(res.geometry.Ug, 3)} мм (норма ≤ ${res.ugMax})`;
  $('#result-density').textContent = `D = ${fmt(res.inp.targetD, 2)}`;
  $('#result-pause').textContent = res.pauseMin > 0.5
    ? `≥ ${fmt(res.pauseMin, 1)} мин`
    : 'не требуется';
  $('#result-calib').textContent = res.calibFactor !== 1
    ? `× ${fmt(res.calibFactor, 3)}`
    : 'нет';

  // Предупреждения
  const warnEl = $('#result-warnings');
  warnEl.innerHTML = '';
  res.warnings.forEach(w => {
    const div = document.createElement('div');
    div.className = 'warning ' + (w.type === 'info' ? 'info' : w.type === 'warn' ? 'warn' : '');
    div.textContent = w.text;
    warnEl.appendChild(div);
  });

  // Расход плёнки
  renderConsumption(res);

  // Прокрутка к результату
  setTimeout(() => {
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 60);
}

/* ──────────────────────────────────────────────────────────────
   РАСХОД ПЛЁНКИ
   ────────────────────────────────────────────────────────────── */
function renderConsumption(res) {
  const el = $('#consumption-info');
  if (!el) return;
  const fmt0 = res.inp.filmFormat;
  const count = res.inp.count;
  if (!fmt0) { el.textContent = '—'; return; }

  if (fmt0.height_mm > 0) {
    const area = (fmt0.width_mm / 1000) * (fmt0.height_mm / 1000);
    const total = area * count;
    el.innerHTML =
      `Формат: <b>${fmt0.name}</b> · на 1 снимок: <b>${fmt(area, 3)} м²</b> · ` +
      `на ${count} сн.: <b>${fmt(total, 2)} м²</b>. ` +
      `Для РВС/труб добавьте перекрытие ≥ ${res.inp.gostId === 'gost-31385-2023' ? 30 : 20} мм.`;
  } else {
    // Рулон
    const perShot = fmt0.width_mm; // мм ширины, длина подбирается по схеме
    el.innerHTML =
      `Рулон <b>${fmt0.name}</b>: ширина ${perShot} мм. ` +
      `Длина на 1 снимок зависит от схемы (обычно 200–400 мм). ` +
      `На ${count} сн. ориентировочно: <b>${fmt(perShot * 0.3 * count / 1000, 2)} м²</b>.`;
  }
}

/* ──────────────────────────────────────────────────────────────
   ГОСТ 23055-78 — таблица допустимых дефектов
   ────────────────────────────────────────────────────────────── */
function renderGost23055(gost, H, defectClass) {
  const wrap = $('#gost23055-table');
  const block = $('#result-gost23055');
  if (!wrap || !block) return;

  const g23055 = State.gosts.find(g => g.id === 'gost-23055-78');
  if (!g23055 || !g23055.defect_table) {
    block.classList.add('hidden');
    return;
  }
  block.classList.remove('hidden');

  const row = g23055.defect_table.find(r =>
    H >= r.h_min && H < r.h_max
  ) || g23055.defect_table[g23055.defect_table.length - 1];

  const cls = row.classes[String(defectClass)] || row.classes['2'];
  if (!cls) {
    wrap.innerHTML = '<p class="muted">Нет данных</p>';
    return;
  }

  wrap.innerHTML = `
    <table class="mini-table">
      <thead>
        <tr>
          <th>Показатель</th>
          <th style="text-align:right">Класс ${defectClass}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Макс. размер поры</td>
          <td class="val">${fmt(cls.pore, 1)} мм</td>
        </tr>
        <tr>
          <td>Макс. размер шлакового включения</td>
          <td class="val">${fmt(cls.slag, 1)} мм</td>
        </tr>
        <tr>
          <td>Суммарная длина дефектов на 100 мм шва</td>
          <td class="val">${fmt(cls.total_100, 0)} мм</td>
        </tr>
      </tbody>
    </table>
    <p class="hint" style="margin-top:8px">
      Толщина H = ${fmt(H, 1)} мм. Оценка проводится по наихудшему показателю.
    </p>
  `;
}

/* ──────────────────────────────────────────────────────────────
   ОБНОВЛЕНИЕ UI ПРИ СМЕНЕ АППАРАТА
   ────────────────────────────────────────────────────────────── */
function updateApparatusInfo() {
  const id = $('#apparatus-select').value;
  const ap = State.apparats.find(a => a.id === id);
  const info = $('#apparatus-info');

  if (!ap) {
    info.innerHTML = '';
    return;
  }

  const typeTag = {
    pulse: '<span class="tag tag-pulse">Импульсный</span>',
    dc: '<span class="tag tag-dc">Постоянный потенциал</span>',
    ac_halfwave: '<span class="tag tag-ac">Полупериодный</span>'
  }[ap.type] || '';

  info.innerHTML = `
    ${typeTag}
    <b>${ap.name}</b><br>
    U: ${ap.kv_min}–${ap.kv_max} кВ · фокус ${ap.focus_mm} мм · вылет ${ap.focus_offset_mm || 0} мм
    ${ap.ma_max ? ` · I<sub>max</sub> ${ap.ma_max} мА` : ''}
    ${ap.max_power_w ? ` · P<sub>max</sub> ${ap.max_power_w} Вт` : ''}
    ${ap.ref_dose_mr_90s_500mm ? ` · опорная доза ${ap.ref_dose_mr_90s_500mm} мР/90с/500мм` : ''}
    ${ap.duty_cycle_min_per_hour ? ` · режим ${ap.duty_cycle_min_per_hour} мин/ч` : ''}
    ${ap.notes ? `<br><span class="muted">${ap.notes}</span>` : ''}
  `;

  // Обновляем пределы слайдеров
  const kvSlider = $('#kv-range');
  kvSlider.min = ap.kv_min || 60;
  kvSlider.max = ap.kv_max || 300;
  let kvVal = parseFloat(kvSlider.value);
  if (kvVal < +kvSlider.min) kvVal = +kvSlider.min;
  if (kvVal > +kvSlider.max) kvVal = +kvSlider.max;
  kvSlider.value = kvVal;
  updateKvValue();

  const maSlider = $('#ma-range');
  const maField = $('#field-ma');

  if (ap.type === 'pulse') {
    maField.classList.add('hidden');
  } else {
    maField.classList.remove('hidden');
    maSlider.min = 0.1;
    maSlider.max = ap.ma_max || 5;
    let maVal = parseFloat(maSlider.value);
    if (maVal > +maSlider.max) maVal = +maSlider.max;
    if (maVal < +maSlider.min) maVal = +maSlider.min;
    maSlider.value = maVal;
    updateMaValue();
  }
}

function updateKvValue() {
  const kv = parseFloat($('#kv-range').value);
  $('#kv-value').textContent = `${kv.toFixed(0)} кВ`;

  const ap = State.apparats.find(a => a.id === $('#apparatus-select').value);
  const limits = $('#kv-limits');
  if (ap) limits.textContent = `(${ap.kv_min}–${ap.kv_max} кВ)`;

  // Обновляем ограничение по току (мощность)
  updateMaValue();
}

function updateMaValue() {
  const ma = parseFloat($('#ma-range').value);
  const kv = parseFloat($('#kv-range').value);
  const ap = State.apparats.find(a => a.id === $('#apparatus-select').value);

  let text = `${ma.toFixed(2)} мА`;
  let limitsText = '';

  if (ap && ap.max_power_w) {
    const maMaxPower = ap.max_power_w / kv;
    limitsText = `(≤ ${maMaxPower.toFixed(2)} мА по мощности)`;
    if (ma > maMaxPower) {
      // Автоматически ограничиваем
      $('#ma-range').value = maMaxPower.toFixed(2);
      text = `${maMaxPower.toFixed(2)} мА ⚠ ограничено`;
    }
  }
  if (ap && ap.ma_max) {
    limitsText += ` (≤ ${ap.ma_max} мА по паспорту)`;
  }

  $('#ma-value').textContent = text;
  $('#ma-limits').textContent = limitsText;
}

/* ──────────────────────────────────────────────────────────────
   ДИНАМИЧЕСКОЕ ОТОБРАЖЕНИЕ ПОЛЕЙ
   ────────────────────────────────────────────────────────────── */
function updateObjectFields() {
  const objectType = $('#object-type').value;
  const pipeCatField = $('#field-pipe-category');
  const pipeDiameterField = $('#pipe-diameter').closest('.field');

  pipeCatField.classList.toggle('hidden', $('#gost-select').value !== 'gost-32569-2013');
  pipeDiameterField.classList.toggle('hidden', objectType !== 'pipe' && objectType !== 'tank');

  // Для РВС и труб — автоподстановка схемы
  const gostId = $('#gost-select').value;
  if (gostId === 'gost-31385-2023') {
    $('#object-type').value = 'tank';
    $('#scheme-select').value = 'through_one_wall';
    pipeCatField.classList.add('hidden');
    pipeDiameterField.classList.toggle('hidden', true);
  }
  if (gostId === 'gost-32569-2013') {
    $('#object-type').value = 'pipe';
    pipeDiameterField.classList.remove('hidden');
    pipeCatField.classList.remove('hidden');
    // Автовыбор схемы по диаметру
    const D = parseFloat($('#pipe-diameter').value) || 0;
    if (D > 0) {
      const rules = State.gosts.find(g => g.id === 'gost-32569-2013')?.scheme_rules || {};
      if (D <= 114) $('#scheme-select').value = rules.le_threshold || 'through_two_walls_ellipse';
      else $('#scheme-select').value = rules.gt_threshold || 'through_two_walls_one';
    }
  }
  if (gostId === 'gost-7512-82') {
    // Пользователь сам выбирает схему
  }

  // Обновляем H
  updateH();
}

function updateH() {
  const inp = getInputs();
  const H = getSchemeH(inp, inp.scheme);
  $('#readout-H').textContent = isFinite(H) && H > 0 ? fmt(H, 1) : '—';
}

/* ──────────────────────────────────────────────────────────────
   ГЕОМЕТРИЯ (живой предпросмотр)
   ────────────────────────────────────────────────────────────── */
function updateGeometryPreview() {
  const inp = getInputs();
  if (!inp.apparatus) return;

  const H = getSchemeH(inp, inp.scheme);
  const sensClass = resolveSensitivityClass(inp);
  const ugMaxMap = { 1: 0.20, 2: 0.40, 3: 0.80 };
  const ugMax = ugMaxMap[sensClass] || 0.40;

  const geo = computeGeometry(inp, H, inp.scheme, ugMax);
  $('#readout-ug').textContent = fmt(geo.Ug, 3);

  const warnEl = $('#geometry-warning');
  if (geo.Ug > ugMax) {
    warnEl.classList.remove('hidden');
    warnEl.textContent =
      `⚠ U_g = ${fmt(geo.Ug, 3)} мм > ${ugMax} мм (класс ${sensClass}). ` +
      `F_min = ${fmt(geo.Fmin_total, 0)} мм, увеличьте F на ${fmt(Math.max(0, geo.Fmin_total - geo.F_total), 0)} мм.`;
  } else {
    warnEl.classList.add('hidden');
  }
}

/* ──────────────────────────────────────────────────────────────
   ГОСТ ПОДСКАЗКИ
   ────────────────────────────────────────────────────────────── */
function updateGostHint() {
  const id = $('#gost-select').value;
  const gost = State.gosts.find(g => g.id === id);
  const hint = $('#gost-hint');

  if (!gost) { hint.textContent = ''; return; }

  // Устанавливаем дефолты
  if (gost.defaults) {
    if (gost.defaults.object_type && $('#object-type').value !== gost.defaults.object_type) {
      // не принудительно, только если не задано пользователем
    }
    if (gost.defaults.target_density && !$('#target-density').dataset.userSet) {
      $('#target-density').value = gost.defaults.target_density;
      $('#density-value').textContent = `D = ${parseFloat(gost.defaults.target_density).toFixed(2)}`;
    }
    if (gost.defaults.scheme && $('#scheme-select').value !== gost.defaults.scheme) {
      // автоподстановка по ГОСТ
      $('#scheme-select').value = gost.defaults.scheme;
    }
  }

  // Показываем ключевые пункты
  let notes = [];
  if (gost.min_density) notes.push(`D ≥ ${gost.min_density}`);
  if (gost.required_class) notes.push(`класс ${gost.required_class}`);
  if (gost.overlap_mm) notes.push(`перекрытие ≥ ${gost.overlap_mm} мм`);

  hint.innerHTML = notes.length
    ? `Требования: ${notes.join(' · ')}`
    : '';
}

/* ──────────────────────────────────────────────────────────────
   МОДАЛЬНЫЕ ОКНА
   ────────────────────────────────────────────────────────────── */
function openModal(id) {
  $('#' + id).classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}
function closeModal(id) {
  $('#' + id).classList.add('hidden');
  document.body.style.overflow = '';
}
function closeAllModals() {
  $$('.modal').forEach(m => m.classList.add('hidden'));
  document.body.style.overflow = '';
}

/* ──────────────────────────────────────────────────────────────
   ДОБАВЛЕНИЕ СВОЕГО АППАРАТА
   ────────────────────────────────────────────────────────────── */
function openAddApparatusModal() {
  // Заполняем пустые значения
  $('#new-name').value = '';
  $('#new-type').value = 'pulse';
  $('#new-kv-max').value = 300;
  $('#new-focus').value = 2.0;
  $('#new-offset').value = 70;
  $('#new-hvl').value = 2.5;
  $('#new-ref-dose').value = 200;
  $('#new-duty').value = 30;
  $('#new-ma-max').value = 5;
  $('#new-power').value = 400;
  $('#new-notes').value = '';
  openModal('modal-add-apparatus');
}

function saveNewApparatus() {
  const name = $('#new-name').value.trim();
  if (!name) { toast('Введите название', 'error'); return; }

  const type = $('#new-type').value;
  const id = 'custom-' + Date.now().toString(36);
  const kvMax = parseFloat($('#new-kv-max').value) || 300;
  const focus = parseFloat($('#new-focus').value) || 2;
  const offset = parseFloat($('#new-offset').value) || 70;
  const hvl = parseFloat($('#new-hvl').value) || 2.5;
  const refDose = parseFloat($('#new-ref-dose').value) || 200;
  const duty = parseFloat($('#new-duty').value) || 30;
  const maMax = parseFloat($('#new-ma-max').value) || 5;
  const power = parseFloat($('#new-power').value) || 400;
  const notes = $('#new-notes').value.trim();

  const ap = {
    id,
    name,
    manufacturer: 'Пользовательский',
    type,
    kv_min: Math.max(40, Math.round(kvMax * 0.3 / 5) * 5),
    kv_max: kvMax,
    kv_nominal: kvMax,
    focus_mm: focus,
    focus_offset_mm: offset,
    hvl_steel_mm: hvl,
    duty_cycle_min_per_hour: duty,
    notes: notes || 'Добавлен пользователем'
  };

  if (type === 'pulse') {
    ap.ref_dose_mr_90s_500mm = refDose;
    ap.pulses_per_second = 3;
  } else {
    ap.ma_max = maMax;
    ap.max_power_w = power;
    ap.ref_kv = Math.round(kvMax * 0.7 / 5) * 5;
    ap.ref_ma = maMax;
    ap.ref_thickness_mm = 10;
    ap.ref_focus_distance_mm = 600;
    ap.ref_density = 2.0;
    ap.ref_time_sec = type === 'ac_halfwave' ? 100 : 60;
    ap.hvl_table = [
      { kv: ap.kv_min + 20, hvl: hvl * 0.7 },
      { kv: ap.ref_kv,      hvl: hvl },
      { kv: kvMax,          hvl: hvl * 1.3 }
    ];
    if (type === 'ac_halfwave') ap.efficiency_factor = 0.6;
    if (power <= 120) ap.power_limited = true;
  }

  // Сохраняем
  const custom = lsGet(LS_APPARATS, []);
  custom.push(ap);
  lsSet(LS_APPARATS, custom);

  // Добавляем в State
  State.apparats.push(ap);
  populateApparatus();
  $('#apparatus-select').value = id;
  updateApparatusInfo();

  closeModal('modal-add-apparatus');
  toast(`Аппарат «${name}» добавлен ★`, 'success');
}

function exportCustomApparatus() {
  const custom = lsGet(LS_APPARATS, []);
  if (!custom.length) {
    toast('Нет пользовательских аппаратов', 'error');
    return;
  }
  const json = JSON.stringify({
    version: '1.0.0',
    generated: new Date().toISOString(),
    apparatus: custom
  }, null, 2);

  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `custom-apparatus-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast('Экспорт готов — файл скачан', 'success');
}

/* ──────────────────────────────────────────────────────────────
   КАЛИБРОВКА ПО ФАКТУ
   ────────────────────────────────────────────────────────────── */
function openCalibrateModal() {
  // Заполняем список аппаратов
  const sel = $('#cal-apparatus');
  sel.innerHTML = '';
  State.apparats.forEach(a => {
    const opt = document.createElement('option');
    opt.value = a.id;
    opt.textContent = a.name;
    sel.appendChild(opt);
  });
  // По умолчанию — текущий аппарат
  sel.value = $('#apparatus-select').value;

  $('#cal-thickness').value   = $('#thickness-s').value;
  $('#cal-distance').value    = $('#focus-distance').value;
  $('#cal-kv').value          = $('#kv-range').value;
  $('#cal-ma').value          = $('#ma-range').value;
  $('#cal-time-fact').value   = 60;
  $('#cal-density-fact').value = 2.2;
  $('#cal-target-density').value = $('#target-density').value;
  $('#cal-result-coeff').textContent = '—';
  $('#cal-message').textContent = '';

  openModal('modal-calibrate');
}

function calculateCalibration() {
  const apId = $('#cal-apparatus').value;
  const ap = State.apparats.find(a => a.id === apId);
  if (!ap) { toast('Аппарат не найден', 'error'); return; }

  const H     = parseFloat($('#cal-thickness').value) || 0;
  const F     = parseFloat($('#cal-distance').value) || 0;
  const kv    = parseFloat($('#cal-kv').value) || 0;
  const ma    = parseFloat($('#cal-ma').value) || 0;
  const tFact = parseFloat($('#cal-time-fact').value) || 0;
  const dFact = parseFloat($('#cal-density-fact').value) || 0;
  const dTarg = parseFloat($('#cal-target-density').value) || 2.2;

  if (H <= 0 || F <= 0 || kv <= 0 || tFact <= 0 || dFact <= 0) {
    toast('Заполните все поля корректно', 'error');
    return;
  }

  // Рассчитываем «теоретическое» время при этих условиях с коэффициентом 1.0
  const savedCalib = State.calibration[apId];
  State.calibration[apId] = 1.0;  // временно обнуляем
  const film = State.films.find(f => f.id === $('#film-type').value);
  const screen = State.screens.find(s => s.id === $('#screen-type').value);

  const fakeInputs = {
    apparatus: ap, film, screen,
    kv, ma, targetD: dFact,
    tempDev: 20, tubeWear: 0, count: 1,
    gost: State.gosts[0], gostId: State.gosts[0]?.id,
    scheme: 'through_one_wall',
    focusDist: F - (ap.focus_offset_mm || 0)
  };
  const geo = computeGeometry(fakeInputs, H, 'through_one_wall', 0.4);
  let tTheor;
  if (ap.type === 'pulse') {
    tTheor = calcPulse(fakeInputs, H, geo).t_final;
  } else {
    tTheor = calcDC(fakeInputs, H, geo).t_final;
  }

  // Восстанавливаем
  if (savedCalib !== undefined) State.calibration[apId] = savedCalib;
  else delete State.calibration[apId];

  // Коэффициент = фактическое / теоретическое
  // (при какой-то «истинной» калибровке у нас было бы tFact = tTheor * calib)
  const coeff = tFact / tTheor;

  // Дополнительно учитываем разницу плотностей (D_факт → D_цель)
  // Если оператор хочет другую плотность — 
  // t_для_цели = tFact * 10^((dTarg - dFact) / G)
  const filmGrad = film?.gradient || 3.5;
  const densityAdj = Math.pow(10, (dTarg - dFact) / filmGrad);
  const finalCoeff = coeff / densityAdj;  // упрощённо (плотность уже «зашита» в tFact)

  $('#cal-result-coeff').textContent = `× ${fmt(coeff, 3)}`;
  $('#cal-message').innerHTML =
    `Теоретическое время при этих условиях: <b>${fmt(tTheor, 1)} с</b>.<br>` +
    `Фактическое: <b>${fmt(tFact, 1)} с</b>.<br>` +
    `Коэффициент (факт / теория): <b>× ${fmt(coeff, 3)}</b>.` +
    (dTarg !== dFact
      ? `<br>Плотность D<sub>факт</sub> = ${fmt(dFact, 2)} → D<sub>цель</sub> = ${fmt(dTarg, 2)} ` +
        `(учтено при применении через градиент G = ${filmGrad}).`
      : '');

  // Сохраняем промежуточное значение в dataset для последующего «Применить»
  $('#btn-save-calibration').dataset.coeff = finalCoeff.toFixed(4);
  $('#btn-save-calibration').dataset.apId = apId;
}

function applyCalibration() {
  const btn = $('#btn-save-calibration');
  const coeff = parseFloat(btn.dataset.coeff);
  const apId = btn.dataset.apId;
  if (!isFinite(coeff) || !apId) {
    toast('Сначала нажмите «Рассчитать»', 'error');
    return;
  }

  State.calibration[apId] = coeff;
  lsSet(LS_CALIB, State.calibration);

  closeModal('modal-calibrate');
  toast(`Калибровка применена (× ${fmt(coeff, 3)})`, 'success');
}

/* ──────────────────────────────────────────────────────────────
   КОПИРОВАНИЕ РЕЗУЛЬТАТА
   ────────────────────────────────────────────────────────────── */
function copyResult() {
  const r = State.lastResult;
  if (!r) { toast('Сначала выполните расчёт', 'error'); return; }

  const lines = [
    `════════ РК КАЛЬКУЛЯТОР ════════`,
    `Стандарт: ${r.inp.gost.name}`,
    `Объект: ${r.inp.objectType}, S = ${fmt(r.inp.S, 1)} мм`,
    `Радиационная толщина H = ${fmt(r.H, 1)} мм`,
    `Схема: ${r.scheme}`,
    `Аппарат: ${r.apparatus.name}`,
    `Режим: U = ${fmt(r.inp.kv, 0)} кВ, I = ${fmt(r.inp.ma, 2)} мА`,
    `Фокусное расстояние F = ${fmt(r.inp.focusDist, 0)} мм (F_total = ${fmt(r.geometry.F_total, 0)} мм)`,
    `Класс чувствительности: ${r.sensClass}`,
    `Эталон: ${fmt(r.iqi.wire, 2)} мм (№${r.iqi.wireNum})`,
    `U_g = ${fmt(r.geometry.Ug, 3)} мм (норма ≤ ${r.ugMax})`,
    `F_min = ${fmt(r.fMinFromGost, 0)} мм`,
    `Плёнка: ${r.film.name} (G = ${r.film.gradient})`,
    `Экраны: ${r.screen.name}`,
    `Целевая плотность D = ${fmt(r.inp.targetD, 2)}`,
    `─────────────────────────────────`,
    `ВРЕМЯ ЭКСПОЗИЦИИ: ${fmtTime(r.t_final)} (${fmt(r.t_final, 1)} с)`,
    r.pulses !== undefined ? `Импульсов: ${r.pulses}` : '',
    r.pauseMin > 0.5 ? `Пауза: ≥ ${fmt(r.pauseMin, 1)} мин` : '',
    `Калибровка: ${r.calibFactor !== 1 ? '× ' + fmt(r.calibFactor, 3) : 'нет'}`,
    `════════════════════════════════`
  ].filter(Boolean).join('\n');

  navigator.clipboard.writeText(lines)
    .then(() => toast('Результат скопирован', 'success'))
    .catch(() => {
      // Fallback
      const ta = document.createElement('textarea');
      ta.value = lines;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('Скопировано', 'success'); }
      catch { toast('Ошибка копирования', 'error'); }
      document.body.removeChild(ta);
    });
}

/* ──────────────────────────────────────────────────────────────
   ОНЛАЙН / ОФЛАЙН ИНДИКАТОР
   ────────────────────────────────────────────────────────────── */
function updateOnlineStatus() {
  const online = navigator.onLine;
  $('#conn-dot').className = 'dot ' + (online ? 'dot-online' : 'dot-offline');
  $('#conn-status').textContent = online ? 'Онлайн' : 'Офлайн';
}

/* ──────────────────────────────────────────────────────────────
   PWA INSTALL PROMPT
   ────────────────────────────────────────────────────────────── */
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  State.installPrompt = e;
  $('#btn-install').classList.remove('hidden');
});

$('#btn-install').addEventListener('click', async () => {
  if (!State.installPrompt) return;
  State.installPrompt.prompt();
  const choice = await State.installPrompt.userChoice;
  if (choice.outcome === 'accepted') {
    toast('Приложение установлено', 'success');
  }
  State.installPrompt = null;
  $('#btn-install').classList.add('hidden');
});

window.addEventListener('appinstalled', () => {
  $('#btn-install').classList.add('hidden');
  toast('Приложение установлено', 'success');
});

/* ──────────────────────────────────────────────────────────────
   РЕГИСТРАЦИЯ SERVICE WORKER
   ────────────────────────────────────────────────────────────── */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(reg => {
        console.log('[SW] registered:', reg.scope);
      })
      .catch(err => {
        console.warn('[SW] registration failed:', err);
      });
  });
}

/* ──────────────────────────────────────────────────────────────
   ИНИЦИАЛИЗАЦИЯ И ОБРАБОТЧИКИ
   ────────────────────────────────────────────────────────────── */
async function init() {
  // Загрузка данных
  await loadAllData();

  if (!State.apparats.length) {
    toast('Не удалось загрузить базу аппаратов', 'error');
  }

  // Заполняем селекты
  populateGosts();
  populateApparatus();
  populateFilms();
  populateFilmFormats();
  populateScreens();

  // Устанавливаем начальные значения
  updateApparatusInfo();
  updateKvValue();
  updateMaValue();
  updateGostHint();
  updateObjectFields();
  updateGeometryPreview();
  updateOnlineStatus();

  $('#version-info').textContent = `v${APP_VERSION}`;

  // ─── Обработчики ───

  // ГОСТ
  $('#gost-select').addEventListener('change', () => {
    updateGostHint();
    updateObjectFields();
    updateGeometryPreview();
  });

  // Тип объекта
  $('#object-type').addEventListener('change', () => {
    updateObjectFields();
    updateGeometryPreview();
  });

  // Толщина / усиление / проплав / диаметр
  ['thickness-s', 'weld-reinforcement', 'root-penetration', 'pipe-diameter']
    .forEach(id => {
      $('#' + id).addEventListener('input', () => {
        // Для труб: автовыбор схемы при смене диаметра
        if (id === 'pipe-diameter') {
          const D = parseFloat($('#pipe-diameter').value) || 0;
          if ($('#gost-select').value === 'gost-32569-2013' && D > 0) {
            $('#scheme-select').value = D <= 114
              ? 'through_two_walls_ellipse'
              : 'through_two_walls_one';
          }
        }
        updateH();
        updateGeometryPreview();
      });
    });

  // Аппарат
  $('#apparatus-select').addEventListener('change', () => {
    updateApparatusInfo();
    updateGeometryPreview();
  });

  // Кнопки модалки аппарата
  $('#btn-add-apparatus').addEventListener('click', openAddApparatusModal);
  $('#btn-export-apparatus').addEventListener('click', exportCustomApparatus);
  $('#btn-save-apparatus').addEventListener('click', saveNewApparatus);

  // Схема
  $('#scheme-select').addEventListener('change', () => {
    updateH();
    updateGeometryPreview();
  });

  // Фокусное расстояние
  $('#focus-distance').addEventListener('input', updateGeometryPreview);

  // Слайдеры кВ / мА
  $('#kv-range').addEventListener('input', () => {
    updateKvValue();
    updateGeometryPreview();
  });
  $('#ma-range').addEventListener('input', updateMaValue);

  // Плёнка / экран / плотность
  $('#film-type').addEventListener('change', () => {});
  $('#screen-type').addEventListener('change', () => {});
  $('#target-density').addEventListener('input', (e) => {
    e.target.dataset.userSet = '1';
    $('#density-value').textContent = `D = ${parseFloat(e.target.value).toFixed(2)}`;
  });

  // Температура / износ / количество
  $('#temp-developer').addEventListener('input', () => {});
  $('#tube-wear').addEventListener('input', (e) => {
    $('#wear-value').textContent = `${e.target.value}%`;
  });
  $('#exposure-count').addEventListener('input', () => {});

  // Расчёт
  $('#btn-calc').addEventListener('click', calculate);
  $('#btn-copy-result').addEventListener('click', copyResult);

  // Калибровка
  $('#btn-calibrate').addEventListener('click', openCalibrateModal);
  $('#btn-calc-calibration').addEventListener('click', calculateCalibration);
  $('#btn-save-calibration').addEventListener('click', applyCalibration);

  // Закрытие модалок
  document.addEventListener('click', (e) => {
    if (e.target.matches('[data-close]')) {
      closeModal(e.target.dataset.close);
    }
    // Клик по фону
    if (e.target.classList.contains('modal')) {
      closeAllModals();
    }
  });

  // Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllModals();
  });

  // Online / offline
  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);

  console.log(`[РК Калькулятор] v${APP_VERSION} готова. Аппаратов: ${State.apparats.length}, ГОСТов: ${State.gosts.length}`);
}

// Запуск
document.addEventListener('DOMContentLoaded', init);
