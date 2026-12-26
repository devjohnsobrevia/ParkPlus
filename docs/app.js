/**
 * ParkPlus PWA — Frontend standalone (GitHub Pages -> Apps Script JSON API).
 */
(function () {
  'use strict';

  var STORAGE_API_KEY = 'parkplus_api_url';
  var STORAGE_INSTALL_DISMISSED = 'parkplus_install_dismissed';
  var STORAGE_AUTH_TOKEN = 'parkplus_auth_token';
  var STORAGE_AUTH_USER = 'parkplus_auth_user';

  var LOCAL_LOGOS = {
    color: './assets/LOGO_PARK_PLUS.jpeg',
    bw: './assets/LOGO_BW.png'
  };

  var STATE = {
    view: 'entry',
    currentUser: null,
    users: [],
    pinBuffer: '',
    logos: { color: LOCAL_LOGOS.color, bw: LOCAL_LOGOS.bw },
    settings: { ticketWidthMm: '58', reportEmail: '', businessName: 'PARK PLUS', ticketFooter: 'Conserve este ticket para su salida.' },
    activeVehicles: [],
    recentFinished: [],
    products: [],
    tarifas: [],
    cobroMinimo: { estado: 'DESACTIVADO', valor: 300 },
    cobroHorario: { estado: 'DESACTIVADO' },
    todayDateKey: '',
    entryTipo: 'AUTO',
    entryCupon: 'NINGUNO',
    entryPhotoBase64: '',
    entryPhotoMime: 'image/jpeg',
    selectedPosId: '',
    currentTicketVehicle: null,
    currentTicketMode: 'entry',
    clockOffsetMs: 0,
    busy: false
  };

  var TZ = 'America/Santiago';
  var COUPON_RATES = { PP20: 20, PP22: 22, PP24: 24 };
  var deferredInstallPrompt = null;

  // ---------- Helpers ----------
  function $(id) { return document.getElementById(id); }

  function esc(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clp(val) {
    var n = Math.round(Number(val) || 0);
    return '$' + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function cleanPlate(raw) {
    return String(raw || '').toUpperCase().replace(/[-.\s·•_:,;/\\|]+/g, '').replace(/[^A-Z0-9]/g, '');
  }

  function getDefaultApiUrl() {
    return (window.PARKPLUS_CONFIG && window.PARKPLUS_CONFIG.DEFAULT_API_URL) || '';
  }

  function getApiUrl() {
    try {
      var saved = localStorage.getItem(STORAGE_API_KEY);
      if (saved && saved.trim()) return saved.trim();
    } catch (e) {}
    return getDefaultApiUrl();
  }

  function setApiUrl(url) {
    try {
      if (url && url.trim()) localStorage.setItem(STORAGE_API_KEY, url.trim());
      else localStorage.removeItem(STORAGE_API_KEY);
    } catch (e) {}
  }

  function getAuthToken() {
    try { return localStorage.getItem(STORAGE_AUTH_TOKEN) || ''; } catch (e) { return ''; }
  }

  function saveAuthSession(token, user) {
    STATE.currentUser = user || null;
    try {
      if (token) localStorage.setItem(STORAGE_AUTH_TOKEN, token);
      else localStorage.removeItem(STORAGE_AUTH_TOKEN);
      if (user) localStorage.setItem(STORAGE_AUTH_USER, JSON.stringify(user));
      else localStorage.removeItem(STORAGE_AUTH_USER);
    } catch (e) {}
  }

  function clearAuthSession() {
    STATE.currentUser = null;
    STATE.users = [];
    try {
      localStorage.removeItem(STORAGE_AUTH_TOKEN);
      localStorage.removeItem(STORAGE_AUTH_USER);
    } catch (e) {}
  }

  function renderPinDots() {
    var box = $('pinDots');
    if (!box) return;
    var len = STATE.pinBuffer.length;
    var total = Math.max(4, Math.min(6, len > 4 ? len : 4));
    var html = '';
    for (var i = 0; i < total; i++) {
      html += '<span class="pin-dot' + (i < len ? ' filled' : '') + '"></span>';
    }
    box.innerHTML = html;
    var btn = $('btnPinSubmit');
    if (btn) btn.disabled = len < 4;
  }

  function showLoginOverlay(msg) {
    STATE.pinBuffer = '';
    renderPinDots();
    $('pinError').textContent = msg || '';
    $('loginOverlay').classList.remove('hidden');
  }

  function hideLoginOverlay() {
    $('loginOverlay').classList.add('hidden');
    $('pinError').textContent = '';
    STATE.pinBuffer = '';
  }

  function applyRoleUi(user) {
    var isAdmin = user && user.rol === 'ADMIN';
    document.querySelectorAll('[data-admin-only="true"]').forEach(function (el) {
      el.classList.toggle('hidden', !isAdmin);
    });
    var nav = document.querySelector('.bottom-nav');
    if (nav) nav.classList.toggle('cols-3', !isAdmin);

    var delVehBtn = $('btnDeleteVehicle');
    if (delVehBtn) delVehBtn.classList.toggle('hidden', !isAdmin);

    var badge = $('btnUserSession');
    if (badge) {
      if (user) {
        var first = String(user.nombre || '').split(' ')[0] || user.rol;
        badge.textContent = (isAdmin ? '👑 ' : '👤 ') + first;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }

    if (!isAdmin && (STATE.view === 'reports' || STATE.view === 'config')) {
      switchView('entry');
    }
  }

  function submitPinLogin() {
    if (STATE.pinBuffer.length < 4 || STATE.busy) return;
    STATE.busy = true;
    var okBtn = $('btnPinSubmit');
    okBtn.disabled = true;
    okBtn.textContent = '...';
    $('pinError').textContent = '';

    apiCall('apiLoginWithPin', STATE.pinBuffer)
      .then(function (res) {
        if (!res || !res.ok || !res.token) {
          $('pinError').textContent = (res && res.error) ? res.error : 'PIN incorrecto.';
          STATE.pinBuffer = '';
          renderPinDots();
          var card = $('loginCard');
          card.classList.remove('shake');
          void card.offsetWidth;
          card.classList.add('shake');
          return;
        }
        saveAuthSession(res.token, res.user);
        hideLoginOverlay();
        applyRoleUi(res.user);
        showToast('✓ Bienvenido, ' + res.user.nombre, 'ok');
        return refreshData(true);
      })
      .catch(function (err) {
        $('pinError').textContent = err.message || 'Error verificando PIN.';
      })
      .finally(function () {
        STATE.busy = false;
        okBtn.textContent = '✓ Entrar';
        renderPinDots();
      });
  }

  function validatePlateClient(raw, tipo) {
    var c = cleanPlate(raw);
    if (!c) return { valid: false, cleaned: '', msg: tipo === 'MOTO' ? 'Moto: 3 letras + 2 números (Ej: ABC12)' : 'Auto/Camioneta: ABCD12 o AB1234 · Sin guiones' };
    if (tipo === 'MOTO') {
      var mOk = /^[A-Z]{3}\d{2}$/.test(c);
      return { valid: mOk, cleaned: c, msg: mOk ? '✓ Patente válida de moto' : 'Formato incorrecto: 3 letras + 2 números (Ej: ABC12)' };
    }
    var aOk = /^[A-Z]{4}\d{2}$/.test(c) || /^[A-Z]{2}\d{4}$/.test(c);
    return { valid: aOk, cleaned: c, msg: aOk ? '✓ Patente válida' : 'Formato incorrecto: ABCD12 o AB1234 sin guiones' };
  }

  function serverNow() {
    return new Date(Date.now() + STATE.clockOffsetMs);
  }

  function getZonedParts(d) {
    var fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: TZ,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });
    var parts = fmt.formatToParts(d);
    var map = {};
    parts.forEach(function (p) { map[p.type] = p.value; });
    var dayMap = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
    var hh = map.hour === '24' ? '00' : map.hour;
    return { day: dayMap[map.weekday] || 0, timeStr: hh + ':' + map.minute + ':' + map.second };
  }

  function isCouponWindowOk(entryDate) {
    if (!entryDate || isNaN(entryDate.getTime())) return false;
    var p = getZonedParts(entryDate);
    return p.day >= 1 && p.day <= 5 && p.timeStr >= '15:00:00' && p.timeStr <= '19:00:00';
  }

  function computeLiveFee(vehicle) {
    if (!vehicle || !vehicle.fechaIngresoIso) {
      return { minutos: 0, totalParking: 0, valorMinuto: 0, reglaAplicada: '', cuponAplicado: false, cuponInvalidoHorario: false };
    }
    var entry = new Date(vehicle.fechaIngresoIso);
    var exit = vehicle.estado === 'FINALIZADO' && vehicle.fechaSalidaIso ? new Date(vehicle.fechaSalidaIso) : serverNow();
    var diffMs = exit.getTime() - entry.getTime();
    var rawMin = diffMs > 0 ? Math.ceil(diffMs / 60000) : 0;
    var minCobro = rawMin < 1 ? 1 : rawMin;
    var cupon = String(vehicle.cupon || 'NINGUNO').toUpperCase();
    var windowOk = isCouponWindowOk(entry);
    var cuponSel = cupon !== 'NINGUNO' && COUPON_RATES[cupon] !== undefined;

    if (rawMin < 10) {
      return {
        minutos: minCobro,
        valorMinuto: 0,
        totalParking: 300,
        reglaAplicada: 'Tarifa < 10 min ($300)',
        cuponAplicado: false,
        cuponInvalidoHorario: cuponSel && !windowOk
      };
    }

    var flatRow = STATE.tarifas.find(function (t) { return String(t.idTarifas) === '1'; });
    var flatRate = flatRow && Number(flatRow.valor) > 0 ? Number(flatRow.valor) : 30;
    var rate = flatRate;
    var regla = 'Plana ($' + flatRate + '/min)';
    var cuponAplicado = false;

    if (cuponSel && windowOk && rawMin >= 60) {
      rate = COUPON_RATES[cupon];
      regla = 'Cupón ' + cupon + ' ($' + rate + '/min)';
      cuponAplicado = true;
    } else if (STATE.cobroHorario && STATE.cobroHorario.estado === 'ACTIVADO') {
      var ep = getZonedParts(entry);
      for (var i = 0; i < STATE.tarifas.length; i++) {
        var t = STATE.tarifas[i];
        if (String(t.idTarifas) === '1') continue;
        if (t.horaInicio === t.horaFin) continue;
        var ok = t.horaInicio <= t.horaFin
          ? (ep.timeStr >= t.horaInicio && ep.timeStr <= t.horaFin)
          : (ep.timeStr >= t.horaInicio || ep.timeStr <= t.horaFin);
        if (ok) {
          rate = Number(t.valor) > 0 ? Number(t.valor) : flatRate;
          regla = t.concepto + ' ($' + rate + '/min)';
          break;
        }
      }
    }

    var total = Math.round(minCobro * rate);
    if (STATE.cobroMinimo && STATE.cobroMinimo.estado === 'ACTIVADO') {
      var minVal = Number(STATE.cobroMinimo.valor) || 0;
      if (minVal > total) {
        total = Math.round(minVal);
        regla = 'Cobro Mínimo (' + clp(total) + ')';
      }
    }

    return {
      minutos: minCobro,
      valorMinuto: rate,
      totalParking: total,
      reglaAplicada: regla,
      cuponAplicado: cuponAplicado,
      cuponInvalidoHorario: cuponSel && !windowOk
    };
  }

  function formatDuration(mins) {
    var m = Math.max(0, Math.round(Number(mins) || 0));
    var h = Math.floor(m / 60);
    var r = m % 60;
    if (h === 0) return r + ' min';
    return h + 'h ' + ('0' + r).slice(-2) + 'm';
  }

  var toastTimer = null;
  function showToast(msg, type) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'toast' + (type ? ' ' + type : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.add('hidden');
    }, 3400);
  }

  function openModal(id) { $(id).classList.remove('hidden'); }
  function closeModal(id) { $(id).classList.add('hidden'); }

  function showConfirm(title, message, okLabel, isDanger) {
    return new Promise(function (resolve) {
      $('confirmTitle').textContent = title;
      $('confirmMessage').textContent = message;
      var okBtn = $('confirmOk');
      okBtn.textContent = okLabel || 'Confirmar';
      okBtn.className = 'btn ' + (isDanger === false ? 'btn-success' : 'btn-danger');
      openModal('confirmModal');

      function cleanup(val) {
        closeModal('confirmModal');
        okBtn.onclick = null;
        $('confirmCancel').onclick = null;
        resolve(val);
      }
      okBtn.onclick = function () { cleanup(true); };
      $('confirmCancel').onclick = function () { cleanup(false); };
    });
  }

  // ---------- Cliente REST JSON (CORS-free: text/plain evita OPTIONS preflight) ----------
  function apiCall(fnName) {
    var args = Array.prototype.slice.call(arguments, 1);
    var apiUrl = getApiUrl();
    if (!apiUrl) {
      return Promise.reject(new Error('No se ha configurado la URL del backend Apps Script.'));
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return Promise.reject(new Error('Sin conexión a internet. Revisa tus datos móviles o Wi-Fi.'));
    }

    return fetch(apiUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({
        action: fnName,
        args: args,
        token: getAuthToken()
      })
    })
      .then(function (resp) {
        if (!resp.ok) {
          throw new Error('Error HTTP ' + resp.status + ' del servidor Apps Script.');
        }
        return resp.text();
      })
      .then(function (text) {
        var json;
        try {
          json = JSON.parse(text);
        } catch (e) {
          throw new Error('Respuesta inesperada del servidor. Verifica que la Web App esté publicada con acceso "Cualquier usuario".');
        }
        if (json && json.authRequired) {
          clearAuthSession();
          applyRoleUi(null);
          showLoginOverlay(json.error || 'Ingresa tu PIN para continuar.');
          var authErr = new Error(json.error || 'Sesión requerida.');
          authErr.authRequired = true;
          throw authErr;
        }
        if (!json || json.ok === false) {
          throw new Error((json && json.error) ? json.error : 'Error en servidor.');
        }
        return json.data !== undefined ? json.data : json;
      })
      .catch(function (err) {
        if (err && err.name === 'TypeError') {
          throw new Error('Error de red o conexión. Revisa internet e intenta de nuevo.');
        }
        throw err;
      });
  }

  function compressImageFile(file, maxDim, quality) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('No se pudo leer la imagen.')); };
      reader.onload = function (ev) {
        var img = new Image();
        img.onerror = function () { reject(new Error('Formato de imagen no soportado.')); };
        img.onload = function () {
          var w = img.width;
          var h = img.height;
          var scale = Math.min(1, (maxDim || 1280) / Math.max(w, h));
          var cw = Math.round(w * scale);
          var ch = Math.round(h * scale);
          var canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          var ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, cw, ch);
          resolve(canvas.toDataURL('image/jpeg', quality || 0.78));
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // ---------- PWA Install Prompt & Service Worker ----------
  function isRunningStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }

  function isIosSafari() {
    var ua = navigator.userAgent || '';
    var isIos = /iphone|ipad|ipod/i.test(ua);
    var isSafari = /safari/i.test(ua) && !/crios|fxios|edgios|chrome/i.test(ua);
    return isIos && isSafari;
  }

  function isInstallDismissed() {
    try { return localStorage.getItem(STORAGE_INSTALL_DISMISSED) === '1'; } catch (e) { return false; }
  }

  function setupPwa() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function (err) {
          console.warn('No se pudo registrar Service Worker:', err);
        });
      });
    }

    var banner = $('installBanner');
    var msg = $('installBannerMsg');
    var installBtn = $('btnInstallApp');
    var dismissBtn = $('btnDismissInstall');

    if (dismissBtn) {
      dismissBtn.addEventListener('click', function () {
        banner.classList.add('hidden');
        try { localStorage.setItem(STORAGE_INSTALL_DISMISSED, '1'); } catch (e) {}
      });
    }

    if (installBtn) {
      installBtn.addEventListener('click', function () {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        deferredInstallPrompt.userChoice.then(function (choice) {
          if (choice && choice.outcome === 'accepted') {
            banner.classList.add('hidden');
            showToast('✓ Instalando ParkPlus...', 'ok');
          }
          deferredInstallPrompt = null;
        });
      });
    }

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (!isRunningStandalone() && !isInstallDismissed()) {
        msg.textContent = 'Úsala como app nativa con acceso directo desde tu pantalla de inicio.';
        installBtn.classList.remove('hidden');
        banner.classList.remove('hidden');
      }
    });

    window.addEventListener('appinstalled', function () {
      deferredInstallPrompt = null;
      banner.classList.add('hidden');
      showToast('✓ ParkPlus instalada correctamente', 'ok');
    });

    // Consejo para iPhone / iPad Safari
    if (!isRunningStandalone() && !isInstallDismissed() && isIosSafari()) {
      msg.textContent = 'En Safari toca Compartir (□↑) y luego "Agregar a inicio".';
      installBtn.classList.add('hidden');
      banner.classList.remove('hidden');
    }
  }

  // ---------- Navegación ----------
  function switchView(viewName) {
    STATE.view = viewName;
    ['entry', 'active', 'pos', 'reports', 'config'].forEach(function (v) {
      $('view-' + v).classList.toggle('hidden', v !== viewName);
    });
    document.querySelectorAll('.nav-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-view') === viewName);
    });

    if (viewName === 'active') renderActiveList();
    if (viewName === 'pos') renderPos();
    if (viewName === 'config') renderConfig();
    if (viewName === 'reports' && $('reportContent').classList.contains('hidden')) {
      loadDailyReport();
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // ---------- Bootstrap / Sync ----------
  function applyBootstrap(data) {
    if (!data) return;
    if (data.currentUser) {
      STATE.currentUser = data.currentUser;
      try { localStorage.setItem(STORAGE_AUTH_USER, JSON.stringify(data.currentUser)); } catch (e) {}
      applyRoleUi(data.currentUser);
    }
    if (Array.isArray(data.users)) {
      STATE.users = data.users;
    }
    // Priorizar logos locales cacheados por Service Worker para arranque instantáneo
    STATE.logos = {
      color: (data.logos && data.logos.color) ? data.logos.color : LOCAL_LOGOS.color,
      bw: (data.logos && data.logos.bw) ? data.logos.bw : LOCAL_LOGOS.bw
    };
    STATE.settings = data.settings || STATE.settings;
    STATE.activeVehicles = data.activeVehicles || [];
    STATE.recentFinished = data.recentFinished || [];
    STATE.products = data.products || [];
    STATE.tarifas = data.tarifas || [];
    STATE.cobroMinimo = data.cobroMinimo || STATE.cobroMinimo;
    STATE.cobroHorario = data.cobroHorario || STATE.cobroHorario;
    STATE.todayDateKey = data.todayDateKey || STATE.todayDateKey;

    if (data.serverNowIso) {
      STATE.clockOffsetMs = new Date(data.serverNowIso).getTime() - Date.now();
    }
    if (STATE.todayDateKey && !$('reportDateInput').value) {
      $('reportDateInput').value = STATE.todayDateKey;
    }

    if (STATE.selectedPosId) {
      var exists = STATE.activeVehicles.some(function (v) { return v.idRegistro === STATE.selectedPosId; });
      if (!exists) STATE.selectedPosId = '';
    }
    if (!STATE.selectedPosId && STATE.activeVehicles.length > 0) {
      STATE.selectedPosId = STATE.activeVehicles[0].idRegistro;
    }

    updateHeaderCounts();
    updateEntryCouponNote();
    if (STATE.view === 'active') renderActiveList();
    if (STATE.view === 'pos') renderPos();
    if (STATE.view === 'config') renderConfig();
  }

  function refreshData(silent) {
    if (!silent) showToast('Actualizando datos...');
    return apiCall('apiGetBootstrap', { skipLogos: true })
      .then(function (data) {
        applyBootstrap(data);
        if (!silent) showToast('Datos actualizados', 'ok');
      })
      .catch(function (err) {
        showToast('Error al actualizar: ' + err.message, 'err');
      });
  }

  function updateHeaderCounts() {
    var count = STATE.activeVehicles.length;
    $('headerActiveBadge').textContent = count + (count === 1 ? ' activo' : ' activos');
    $('kpiActiveCount').textContent = String(count);
    var est = STATE.activeVehicles.reduce(function (sum, v) {
      var f = computeLiveFee(v);
      return sum + f.totalParking + (Number(v.totalProductos) || 0);
    }, 0);
    $('kpiActiveAmount').textContent = clp(est);
  }

  function replaceOrInsertActive(vehicle) {
    if (!vehicle) return;
    var idx = STATE.activeVehicles.findIndex(function (v) { return v.idRegistro === vehicle.idRegistro; });
    if (vehicle.estado === 'ACTIVO') {
      if (idx >= 0) STATE.activeVehicles[idx] = vehicle;
      else STATE.activeVehicles.unshift(vehicle);
    } else {
      if (idx >= 0) STATE.activeVehicles.splice(idx, 1);
      STATE.recentFinished.unshift(vehicle);
      if (STATE.recentFinished.length > 25) STATE.recentFinished.pop();
    }
    updateHeaderCounts();
  }

  // ---------- Vista 1: Ingreso Rápido + Cámara + OCR ----------
  function updatePlateHint() {
    var res = validatePlateClient($('entryPlate').value, STATE.entryTipo);
    var hint = $('plateHint');
    hint.textContent = res.msg;
    hint.className = 'plate-hint' + ($('entryPlate').value.trim() ? (res.valid ? ' valid' : ' invalid') : '');
  }

  function updateEntryCouponNote() {
    var note = $('entryCouponNote');
    var windowOk = isCouponWindowOk(serverNow());
    if (STATE.entryCupon === 'NINGUNO') {
      note.textContent = windowOk
        ? 'Ventana de cupones ACTIVA ahora (Lun–Vie 15:00–19:00, ≥ 60 min)'
        : 'Cupones disponibles solo Lun–Vie de 15:00 a 19:00 hrs.';
      note.className = 'coupon-note' + (windowOk ? ' valid' : '');
    } else if (windowOk) {
      note.textContent = '✓ Cupón ' + STATE.entryCupon + ' ($' + COUPON_RATES[STATE.entryCupon] + '/min desde 60 min).';
      note.className = 'coupon-note valid';
    } else {
      note.textContent = '⚠️ Cupón no disponible ahora: válido Lun–Vie 15:00–19:00 hrs.';
      note.className = 'coupon-note invalid';
    }
  }

  function handlePhotoSelected(file) {
    if (!file) return;
    $('ocrStatus').classList.add('hidden');
    $('photoPreviewWrap').classList.remove('hidden');
    $('ocrOverlay').classList.remove('hidden');

    compressImageFile(file, 1280, 0.78)
      .then(function (dataUrl) {
        STATE.entryPhotoBase64 = dataUrl;
        STATE.entryPhotoMime = 'image/jpeg';
        $('photoPreviewImg').src = dataUrl;
        return apiCall('apiRecognizePlate', dataUrl, 'image/jpeg', STATE.entryTipo);
      })
      .then(function (res) {
        $('ocrOverlay').classList.add('hidden');
        var st = $('ocrStatus');
        st.classList.remove('hidden');
        if (res && res.ok) {
          if (res.patente) {
            $('entryPlate').value = res.patente;
            updatePlateHint();
          }
          if (res.phone && !$('entryPhone').value.trim()) {
            $('entryPhone').value = res.phone.replace(/^\+56\s*9\s*/, '');
            $('phoneLookupNote').textContent = '✓ Cliente frecuente detectado: ' + res.phone;
            $('phoneLookupNote').classList.remove('hidden');
          }
          if (res.matched && res.confidence === 'alta') {
            st.className = 'ocr-status ok';
            st.textContent = '✓ Patente leída: ' + res.patente + ' (revisa antes de registrar)';
          } else if (res.matched) {
            st.className = 'ocr-status warn';
            st.textContent = '⚠️ Lectura aproximada (' + res.patente + ' desde "' + res.patenteRaw + '"). Verifica los caracteres.';
          } else {
            st.className = 'ocr-status warn';
            st.textContent = '⚠️ No se reconoció un formato chileno exacto. Ingresa o corrige la patente manualmente.';
          }
        } else {
          st.className = 'ocr-status err';
          st.textContent = (res && res.error) ? res.error : 'No se pudo leer la imagen. Ingresa la patente manualmente.';
        }
      })
      .catch(function (err) {
        $('ocrOverlay').classList.add('hidden');
        var st = $('ocrStatus');
        st.className = 'ocr-status err';
        st.classList.remove('hidden');
        st.textContent = 'Error procesando foto: ' + err.message;
      });
  }

  function clearEntryForm() {
    $('entryPlate').value = '';
    $('entryPhone').value = '';
    $('phoneLookupNote').classList.add('hidden');
    STATE.entryPhotoBase64 = '';
    STATE.entryCupon = 'NINGUNO';
    $('photoPreviewWrap').classList.add('hidden');
    $('photoPreviewImg').src = '';
    $('ocrStatus').classList.add('hidden');
    document.querySelectorAll('#entryCoupons .coupon-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-cupon') === 'NINGUNO');
    });
    updatePlateHint();
    updateEntryCouponNote();
  }

  var lookupTimer = null;
  function schedulePhoneLookup(raw) {
    if (lookupTimer) clearTimeout(lookupTimer);
    $('phoneLookupNote').classList.add('hidden');
    var v = validatePlateClient(raw, STATE.entryTipo);
    if (!v.valid) return;
    lookupTimer = setTimeout(function () {
      apiCall('apiLookupPlatePhone', v.cleaned).then(function (res) {
        if (res && res.phone && !$('entryPhone').value.trim()) {
          $('entryPhone').value = res.phone.replace(/^\+56\s*9\s*/, '');
          $('phoneLookupNote').textContent = '✓ Teléfono autocompletado: ' + res.phone;
          $('phoneLookupNote').classList.remove('hidden');
        }
      }).catch(function () {});
    }, 350);
  }

  function submitEntry() {
    if (STATE.busy) return;
    var val = validatePlateClient($('entryPlate').value, STATE.entryTipo);
    if (!val.valid) {
      showToast(val.msg, 'err');
      $('entryPlate').focus();
      return;
    }
    var btn = $('btnRegisterEntry');
    STATE.busy = true;
    btn.disabled = true;
    btn.textContent = 'Guardando ingreso...';

    apiCall('apiRegisterEntry', {
      tipoVehiculo: STATE.entryTipo,
      patente: val.cleaned,
      patenteRaw: $('entryPlate').value.trim(),
      phone: $('entryPhone').value.trim(),
      cupon: STATE.entryCupon,
      fotoBase64: STATE.entryPhotoBase64,
      fotoMimeType: STATE.entryPhotoMime
    })
      .then(function (res) {
        if (!res || !res.ok) {
          showToast((res && res.error) ? res.error : 'No se pudo registrar el ingreso.', 'err');
          return;
        }
        replaceOrInsertActive(res.vehicle);
        STATE.selectedPosId = res.vehicle.idRegistro;
        clearEntryForm();
        showToast('✓ Ingreso registrado: ' + res.vehicle.patente, 'ok');
        openTicketModal(res.vehicle, 'entry');
      })
      .catch(function (err) {
        showToast('Error: ' + err.message, 'err');
      })
      .finally(function () {
        STATE.busy = false;
        btn.disabled = false;
        btn.textContent = '✓ Registrar Ingreso y Ticket';
      });
  }

  // ---------- Vista 2: Activos ----------
  function buildWaLink(vehicle, mode) {
    if (!vehicle || !vehicle.phoneDigits) return '';
    var text;
    if (mode === 'receipt' || vehicle.estado === 'FINALIZADO') {
      text = 'Hola, comprobante ParkPlus vehículo patente ' + vehicle.patente +
        '. Ingreso: ' + vehicle.fechaIngresoDisplay +
        '. Salida: ' + (vehicle.fechaSalidaDisplay || '-') +
        '. Total pagado: ' + clp(vehicle.totalPagar) + '. Gracias por preferirnos!';
    } else {
      text = 'Hola, le contactamos de ParkPlus por su vehículo patente ' + vehicle.patente + '.';
    }
    return 'https://wa.me/' + vehicle.phoneDigits + '?text=' + encodeURIComponent(text);
  }

  function renderActiveList() {
    updateHeaderCounts();
    var q = cleanPlate($('activeSearch').value || '');
    var rawQ = String($('activeSearch').value || '').toLowerCase().trim();

    var filtered = STATE.activeVehicles.filter(function (v) {
      if (!rawQ) return true;
      return v.patente.indexOf(q) !== -1 ||
        v.idRegistro.toLowerCase().indexOf(rawQ) !== -1 ||
        (v.phone || '').toLowerCase().indexOf(rawQ) !== -1;
    });

    var container = $('activeList');
    if (filtered.length === 0) {
      container.innerHTML = '<div class="empty-state card"><div class="big-emoji">🅿️</div>' +
        (rawQ ? 'Sin coincidencias para tu búsqueda.' : 'No hay vehículos activos en este momento.') + '</div>';
    } else {
      container.innerHTML = filtered.map(function (v) {
        var fee = computeLiveFee(v);
        var prodTotal = Number(v.totalProductos) || 0;
        var grand = fee.totalParking + prodTotal;
        var waUrl = buildWaLink(v, 'contact');
        var prodCount = (v.cart || []).reduce(function (s, i) { return s + (Number(i.cantidad) || 0); }, 0);
        return '<div class="vehicle-card">' +
          '<div class="vc-top">' +
            '<div class="vc-left">' +
              '<div class="plate-badge"><div class="plate-badge-bar">CHILE</div><div class="plate-badge-num">' + esc(v.patente) + '</div></div>' +
              '<div class="vc-meta">' +
                '<div class="vc-elapsed">⏱ ' + formatDuration(fee.minutos) + '</div>' +
                '<div class="vc-time">Ing: ' + esc(v.fechaIngresoDisplay.split(' ')[1] || v.fechaIngresoDisplay) + ' · #' + esc(v.idRegistro) + '</div>' +
                (v.phone ? '<div class="vc-time">📱 ' + esc(v.phone) + '</div>' : '') +
              '</div>' +
            '</div>' +
            '<div class="vc-total-box">' +
              '<div class="vc-total">' + clp(grand) + '</div>' +
              '<div class="vc-total-sub">' + esc(fee.reglaAplicada) + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="chip-row">' +
            '<span class="chip">' + esc(v.tipoVehiculo) + '</span>' +
            (prodCount > 0 ? '<span class="chip orange">🛒 ' + prodCount + ' prod. (' + clp(prodTotal) + ')</span>' : '') +
            (v.cupon && v.cupon !== 'NINGUNO' ? '<span class="chip ' + (fee.cuponInvalidoHorario ? 'red' : 'green') + '">Cupón ' + esc(v.cupon) + '</span>' : '') +
          '</div>' +
          '<div class="vc-actions">' +
            '<button type="button" class="btn btn-success btn-sm" data-act="pos" data-id="' + esc(v.idRegistro) + '">🛒 Cobrar</button>' +
            '<button type="button" class="btn btn-primary btn-sm" data-act="ticket" data-id="' + esc(v.idRegistro) + '">🧾 Ticket</button>' +
            (waUrl
              ? '<a class="btn btn-wa btn-sm" href="' + esc(waUrl) + '" target="_blank" rel="noopener">WA</a>'
              : '<button type="button" class="btn btn-outline btn-sm" disabled>WA</button>') +
            '<button type="button" class="btn btn-outline btn-sm" data-act="edit" data-id="' + esc(v.idRegistro) + '" aria-label="Editar">✎</button>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    $('finishedCount').textContent = String(STATE.recentFinished.length);
    var finHtml = STATE.recentFinished.slice(0, 12).map(function (v) {
      return '<div class="list-row">' +
        '<div><strong>' + esc(v.patente) + '</strong> <span style="font-size:11px;color:var(--muted);">#' + esc(v.idRegistro) + '</span><br>' +
        '<span style="font-size:11.5px;color:var(--muted);">' + esc(v.fechaSalidaDisplay || v.fechaIngresoDisplay) + '</span></div>' +
        '<div style="display:flex;align-items:center;gap:8px;">' +
          '<strong style="color:var(--emerald-dark);">' + clp(v.totalPagar) + '</strong>' +
          '<button type="button" class="btn btn-outline btn-sm" data-act="receipt" data-id="' + esc(v.idRegistro) + '">🧾</button>' +
        '</div></div>';
    }).join('');
    $('finishedList').innerHTML = finHtml || '<div style="font-size:13px;color:var(--muted);padding:8px 0;">Sin registros finalizados recientes.</div>';
  }

  // ---------- Vista 3: POS / Carrito / Cobro ----------
  function renderPos() {
    var sel = $('posVehicleSelector');
    var sum = $('posSelectedSummary');
    var cartCard = $('posCartCard');
    var bar = $('posCheckoutBar');

    if (STATE.activeVehicles.length === 0) {
      sel.innerHTML = '';
      sum.innerHTML = '<div class="empty-state"><div class="big-emoji">🚗</div>No hay vehículos activos para cobrar o agregar productos.</div>';
      $('posRuleBadge').textContent = '';
      cartCard.classList.add('hidden');
      bar.classList.add('hidden');
      renderProductGrid(null);
      return;
    }

    if (!STATE.selectedPosId || !STATE.activeVehicles.some(function (v) { return v.idRegistro === STATE.selectedPosId; })) {
      STATE.selectedPosId = STATE.activeVehicles[0].idRegistro;
    }

    sel.innerHTML = STATE.activeVehicles.map(function (v) {
      var f = computeLiveFee(v);
      var act = v.idRegistro === STATE.selectedPosId ? ' active' : '';
      return '<button type="button" class="sel-pill' + act + '" data-pos-id="' + esc(v.idRegistro) + '">' +
        '<span>' + esc(v.patente) + '</span>' +
        '<small>' + clp(f.totalParking + (v.totalProductos || 0)) + '</small>' +
      '</button>';
    }).join('');

    var v = STATE.activeVehicles.find(function (x) { return x.idRegistro === STATE.selectedPosId; });
    var fee = computeLiveFee(v);
    var prodTotal = Number(v.totalProductos) || 0;
    var grand = fee.totalParking + prodTotal;

    $('posRuleBadge').textContent = fee.reglaAplicada;
    $('posRuleBadge').className = 'chip ' + (fee.cuponAplicado ? 'green' : (fee.cuponInvalidoHorario ? 'red' : ''));

    var cBtns = ['NINGUNO', 'PP20', 'PP22', 'PP24'].map(function (c) {
      var cls = 'coupon-btn' + (v.cupon === c ? ' active' : '');
      if (v.cupon === c && c !== 'NINGUNO' && fee.cuponInvalidoHorario) cls += ' warn-invalid';
      return '<button type="button" class="' + cls + '" data-pos-cupon="' + c + '">' + (c === 'NINGUNO' ? 'Ning.' : c) + '</button>';
    }).join('');

    sum.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">' +
        '<div style="display:flex;align-items:center;gap:10px;">' +
          '<div class="plate-badge"><div class="plate-badge-bar">CHILE</div><div class="plate-badge-num">' + esc(v.patente) + '</div></div>' +
          '<div>' +
            '<div style="font-weight:800;font-size:13.5px;color:var(--navy);">⏱ ' + formatDuration(fee.minutos) + ' (' + fee.minutos + ' min)</div>' +
            '<div style="font-size:12px;color:var(--muted);">Ingreso: ' + esc(v.fechaIngresoDisplay) + '</div>' +
          '</div>' +
        '</div>' +
        '<button type="button" class="btn btn-outline btn-sm" id="btnPosEntryTicket">🧾 Ticket</button>' +
      '</div>' +
      '<div style="margin-top:10px;">' +
        '<div style="font-size:11.5px;font-weight:700;color:var(--navy);margin-bottom:5px;">Cupón aplicado:</div>' +
        '<div class="coupon-row">' + cBtns + '</div>' +
        (fee.cuponInvalidoHorario ? '<div class="coupon-note invalid">⚠️ Cupón fuera de horario (Lun–Vie 15:00–19:00). No aplicará descuento.</div>' : '') +
      '</div>';

    var tBtn = $('btnPosEntryTicket');
    if (tBtn) tBtn.onclick = function () { openTicketModal(v, 'entry'); };

    var cart = v.cart || [];
    if (cart.length > 0) {
      cartCard.classList.remove('hidden');
      $('posCartTotalChip').textContent = clp(prodTotal);
      $('posCartItems').innerHTML = cart.map(function (it) {
        return '<div class="cart-item">' +
          '<div class="cart-item-info">' +
            '<div class="cart-item-name">' + esc(it.nombreProducto) + '</div>' +
            '<div class="cart-item-sub">' + clp(it.precioUnitario) + ' c/u · Subtotal: <strong>' + clp(it.subtotal) + '</strong></div>' +
          '</div>' +
          '<div class="qty-controls">' +
            '<button type="button" class="qty-btn" data-cart-op="dec" data-prod="' + esc(it.idProducto) + '">−</button>' +
            '<span class="qty-val">' + it.cantidad + '</span>' +
            '<button type="button" class="qty-btn plus" data-cart-op="inc" data-prod="' + esc(it.idProducto) + '">+</button>' +
          '</div>' +
        '</div>';
      }).join('');
    } else {
      cartCard.classList.add('hidden');
    }

    renderProductGrid(v);

    bar.classList.remove('hidden');
    $('cbMinutes').textContent = String(fee.minutos);
    $('cbParking').textContent = clp(fee.totalParking);
    $('cbProducts').textContent = clp(prodTotal);
    $('cbGrandTotal').textContent = clp(grand);
  }

  function renderProductGrid(activeVehicle) {
    var grid = $('posProductGrid');
    if (STATE.products.length === 0) {
      grid.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:13px;">No hay productos configurados. Agrégalos en Config.</div>';
      return;
    }
    var qtyMap = {};
    if (activeVehicle && activeVehicle.cart) {
      activeVehicle.cart.forEach(function (it) { qtyMap[it.idProducto] = it.cantidad; });
    }
    grid.innerHTML = STATE.products.map(function (p) {
      var q = qtyMap[p.idProducto] || 0;
      return '<button type="button" class="prod-card' + (q > 0 ? ' in-cart' : '') + '" data-add-prod="' + esc(p.idProducto) + '">' +
        (q > 0 ? '<span class="prod-qty-badge">' + q + '</span>' : '') +
        '<div class="prod-name">' + esc(p.nombre) + '</div>' +
        '<div class="prod-price">' + clp(p.precio) + '</div>' +
      '</button>';
    }).join('');
  }

  function updateCartQty(idProducto, delta) {
    if (!STATE.selectedPosId) {
      showToast('Selecciona primero un vehículo activo.', 'err');
      return;
    }
    if (STATE.busy) return;
    STATE.busy = true;
    apiCall('apiAddOrUpdateCartItem', STATE.selectedPosId, idProducto, delta)
      .then(function (res) {
        if (!res || !res.ok) {
          showToast((res && res.error) ? res.error : 'Error actualizando carrito.', 'err');
          return;
        }
        replaceOrInsertActive(res.vehicle);
        renderPos();
      })
      .catch(function (err) {
        showToast('Error: ' + err.message, 'err');
      })
      .finally(function () { STATE.busy = false; });
  }

  function updatePosCoupon(cupon) {
    if (!STATE.selectedPosId || STATE.busy) return;
    STATE.busy = true;
    apiCall('apiUpdateVehicleCoupon', STATE.selectedPosId, cupon)
      .then(function (res) {
        if (!res || !res.ok) {
          showToast((res && res.error) ? res.error : 'Cupón no válido.', 'err');
          return;
        }
        replaceOrInsertActive(res.vehicle);
        renderPos();
        showToast('Cupón actualizado: ' + cupon, 'ok');
      })
      .catch(function (err) { showToast('Error: ' + err.message, 'err'); })
      .finally(function () { STATE.busy = false; });
  }

  function confirmCheckout() {
    var v = STATE.activeVehicles.find(function (x) { return x.idRegistro === STATE.selectedPosId; });
    if (!v) return;
    var fee = computeLiveFee(v);
    var grand = fee.totalParking + (v.totalProductos || 0);

    showConfirm(
      'Confirmar Cobro',
      '¿Finalizar y cobrar ' + v.patente + ' por ' + clp(grand) + '? (Parking ' + clp(fee.totalParking) + ' + Productos ' + clp(v.totalProductos || 0) + ')',
      'Cobrar ' + clp(grand),
      false
    ).then(function (ok) {
      if (!ok) return;
      STATE.busy = true;
      $('btnCheckout').disabled = true;
      $('btnCheckout').textContent = 'Cobrando...';

      apiCall('apiCheckoutVehicle', v.idRegistro, { cupon: v.cupon })
        .then(function (res) {
          if (!res || !res.ok) {
            showToast((res && res.error) ? res.error : 'Error al cobrar.', 'err');
            return;
          }
          replaceOrInsertActive(res.receipt);
          STATE.selectedPosId = STATE.activeVehicles.length > 0 ? STATE.activeVehicles[0].idRegistro : '';
          renderPos();
          showToast('✓ Cobro finalizado: ' + clp(res.receipt.totalPagar), 'ok');
          openTicketModal(res.receipt, 'receipt');
        })
        .catch(function (err) { showToast('Error: ' + err.message, 'err'); })
        .finally(function () {
          STATE.busy = false;
          $('btnCheckout').disabled = false;
          $('btnCheckout').textContent = '💵 Confirmar Cobro';
        });
    });
  }

  // ---------- Ticket Térmico (58mm / 80mm) + QR SVG Inline ----------
  function buildThermalTicketHtml(vehicle, mode) {
    var is80 = STATE.settings.ticketWidthMm === '80';
    var logo = STATE.logos.bw || LOCAL_LOGOS.bw;
    var qrSize = is80 ? 185 : 155;
    var qrSvg = (window.ParkPlusQR && window.ParkPlusQR.createQrSvg)
      ? window.ParkPlusQR.createQrSvg(vehicle.idRegistro, qrSize)
      : '<img src="' + esc(vehicle.urlQr) + '" width="' + qrSize + '" height="' + qrSize + '" alt="QR" />';

    var bName = esc(STATE.settings.businessName || 'PARK PLUS');
    var footer = esc(STATE.settings.ticketFooter || 'Conserve este ticket para su salida.');

    if (mode === 'receipt') {
      var cartLines = (vehicle.cart || []).map(function (it) {
        return '<div class="t-row"><span>' + it.cantidad + 'x ' + esc(it.nombreProducto) + '</span><span>' + clp(it.subtotal) + '</span></div>';
      }).join('');
      var parkAmt = vehicle.totalParkingCobrado !== undefined
        ? vehicle.totalParkingCobrado
        : Math.max(0, (vehicle.totalPagar || 0) - (vehicle.totalProductos || 0));

      return '<div class="thermal-paper' + (is80 ? ' w80' : '') + '">' +
        '<div class="t-sep-double"></div>' +
        '<img class="t-logo" src="' + logo + '" alt="ParkPlus" />' +
        '<div class="t-title">' + bName + ' - COMPROBANTE</div>' +
        '<div class="t-sep-double"></div>' +
        '<div class="t-plate">PATENTE: ' + esc(vehicle.patente) + '</div>' +
        '<div>N° Ticket: ' + esc(vehicle.idRegistro) + '</div>' +
        '<div>Tipo: ' + esc(vehicle.tipoVehiculo) + '</div>' +
        '<div class="t-sep"></div>' +
        '<div class="t-row"><span>Ingreso:</span><span>' + esc(vehicle.fechaIngresoDisplay) + '</span></div>' +
        '<div class="t-row"><span>Salida:</span><span>' + esc(vehicle.fechaSalidaDisplay || '-') + '</span></div>' +
        (vehicle.cupon && vehicle.cupon !== 'NINGUNO' ? '<div class="t-row"><span>Cupón:</span><span>' + esc(vehicle.cupon) + '</span></div>' : '') +
        '<div class="t-sep"></div>' +
        '<div class="t-row"><span>Estacionamiento</span><span>' + clp(parkAmt) + '</span></div>' +
        cartLines +
        '<div class="t-sep"></div>' +
        '<div class="t-grand"><span>TOTAL</span><span>' + clp(vehicle.totalPagar) + '</span></div>' +
        '<div class="t-sep-double"></div>' +
        '<div class="t-footer">¡Gracias por preferir ' + bName + '!</div>' +
        (STATE.settings.businessAddress ? '<div class="t-footer">' + esc(STATE.settings.businessAddress) + '</div>' : '') +
        (STATE.settings.businessPhone ? '<div class="t-footer">' + esc(STATE.settings.businessPhone) + '</div>' : '') +
      '</div>';
    }

    return '<div class="thermal-paper' + (is80 ? ' w80' : '') + '">' +
      '<div class="t-sep-double"></div>' +
      '<img class="t-logo" src="' + logo + '" alt="ParkPlus" />' +
      '<div class="t-title">' + bName + ' - TICKET INGRESO</div>' +
      '<div class="t-sep-double"></div>' +
      '<div>Ingreso: ' + esc(vehicle.fechaIngresoDisplay) + '</div>' +
      '<div>N° Ticket: ' + esc(vehicle.idRegistro) + '</div>' +
      '<div class="t-plate">PATENTE: ' + esc(vehicle.patente) + '</div>' +
      '<div class="t-sep"></div>' +
      '<div class="t-qr">' + qrSvg + '</div>' +
      '<div class="t-sep"></div>' +
      '<div class="t-footer">' + footer + '</div>' +
      (STATE.settings.businessPhone ? '<div class="t-footer">' + esc(STATE.settings.businessPhone) + '</div>' : '') +
      '<div class="t-sep-double"></div>' +
    '</div>';
  }

  function openTicketModal(vehicle, mode) {
    STATE.currentTicketVehicle = vehicle;
    STATE.currentTicketMode = mode || 'entry';
    var html = buildThermalTicketHtml(vehicle, STATE.currentTicketMode);
    $('ticketModalTitle').textContent = mode === 'receipt' ? 'Comprobante de Cobro' : 'Ticket de Ingreso';
    $('ticketPreviewContainer').innerHTML = html;
    $('printArea').innerHTML = html;

    var waBtn = $('btnTicketWa');
    var waUrl = buildWaLink(vehicle, mode);
    if (waUrl) {
      waBtn.href = waUrl;
      waBtn.classList.remove('hidden');
    } else {
      waBtn.classList.add('hidden');
    }

    $('btnSaveTicketPdf').classList.toggle('hidden', mode === 'receipt');
    openModal('ticketModal');
  }

  // ---------- Editar / Eliminar Vehículo ----------
  function openEditVehicleModal(idRegistro) {
    var v = STATE.activeVehicles.find(function (x) { return x.idRegistro === idRegistro; });
    if (!v) return;
    $('editVehicleId').value = v.idRegistro;
    $('editVehicleTipo').value = v.tipoVehiculo || 'AUTO';
    $('editVehiclePlate').value = v.patente;
    $('editVehiclePhone').value = v.phone ? v.phone.replace(/^\+56\s*9\s*/, '') : '';
    openModal('editVehicleModal');
  }

  // ---------- Vista 4: Informes ----------
  function loadDailyReport() {
    var d = $('reportDateInput').value || STATE.todayDateKey;
    $('reportActionNote').classList.add('hidden');
    apiCall('apiGetDailyReport', d)
      .then(function (res) {
        if (!res || !res.ok) {
          showToast((res && res.error) ? res.error : 'Error cargando informe.', 'err');
          return;
        }
        renderReport(res.reportData);
      })
      .catch(function (err) { showToast('Error: ' + err.message, 'err'); });
  }

  function renderReport(r) {
    $('reportContent').classList.remove('hidden');
    $('repTotal').textContent = clp(r.totalCobrado);
    $('repFinalizados').textContent = r.totalFinalizados + ' pagados / ' + r.totalActivos + ' activos';
    $('repVehiculos').textContent = String(r.totalVehiculos);
    $('repDesgloseTipo').textContent = r.countAutos + ' autos / ' + r.countMotos + ' motos';
    $('repParking').textContent = clp(r.totalParking);
    $('repProductos').textContent = clp(r.totalProductos);

    $('repProductsList').innerHTML = r.productBreakdown.length > 0
      ? r.productBreakdown.map(function (p) {
          return '<div class="list-row"><span><strong>' + esc(p.nombre) + '</strong> × ' + p.cantidad + '</span><strong>' + clp(p.total) + '</strong></div>';
        }).join('')
      : '<div style="font-size:13px;color:var(--muted);">Sin ventas de productos finalizadas en esta fecha.</div>';

    $('repMovementsBody').innerHTML = r.items.length > 0
      ? r.items.map(function (it) {
          var ing = (it.fechaIngresoDisplay.split(' ')[1] || '').substring(0, 5);
          var sal = it.estado === 'FINALIZADO' ? (it.fechaSalidaDisplay.split(' ')[1] || '').substring(0, 5) : '—';
          var tot = it.estado === 'FINALIZADO' ? clp(it.totalPagar) : clp(it.totalEnVivo + it.totalProductos) + '*';
          var stCls = it.estado === 'FINALIZADO' ? 'green' : 'orange';
          return '<tr>' +
            '<td><strong>' + esc(it.patente) + '</strong></td>' +
            '<td>' + esc(ing) + '</td>' +
            '<td>' + esc(sal) + '</td>' +
            '<td style="text-align:right;font-weight:700;">' + tot + '</td>' +
            '<td><span class="chip ' + stCls + '">' + (it.estado === 'FINALIZADO' ? 'PAG' : 'ACT') + '</span></td>' +
          '</tr>';
        }).join('')
      : '<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:14px;">Sin movimientos registrados en esta fecha.</td></tr>';
  }

  // ---------- Vista 5: Configuración ----------
  function renderConfig() {
    $('cfgMinToggle').checked = STATE.cobroMinimo.estado === 'ACTIVADO';
    $('cfgMinValor').value = STATE.cobroMinimo.valor;
    $('cfgHorarioToggle').checked = STATE.cobroHorario.estado === 'ACTIVADO';

    $('cfgTarifasList').innerHTML = STATE.tarifas.map(function (t) {
      return '<div class="list-row">' +
        '<div><strong>' + esc(t.concepto) + '</strong> · <span style="color:var(--orange-dark);font-weight:800;">' + clp(t.valor) + '/min</span><br>' +
        '<span style="font-size:11.5px;color:var(--muted);">' + esc(t.horaInicio) + ' – ' + esc(t.horaFin) + '</span></div>' +
        '<div style="display:flex;gap:6px;">' +
          '<button type="button" class="btn btn-outline btn-sm" data-edit-tarifa="' + esc(t.idTarifas) + '">✎</button>' +
          (t.idTarifas !== '1' ? '<button type="button" class="btn btn-danger btn-sm" data-del-tarifa="' + esc(t.idTarifas) + '">🗑</button>' : '') +
        '</div></div>';
    }).join('');

    $('cfgProductsList').innerHTML = STATE.products.map(function (p) {
      return '<div class="list-row">' +
        '<div><strong>' + esc(p.nombre) + '</strong><br><span style="color:var(--orange-dark);font-weight:800;">' + clp(p.precio) + '</span></div>' +
        '<div style="display:flex;gap:6px;">' +
          '<button type="button" class="btn btn-outline btn-sm" data-edit-prod="' + esc(p.idProducto) + '">✎</button>' +
          '<button type="button" class="btn btn-danger btn-sm" data-del-prod="' + esc(p.idProducto) + '">🗑</button>' +
        '</div></div>';
    }).join('');

    $('cfgTicketWidth').value = STATE.settings.ticketWidthMm || '58';
    $('cfgReportEmail').value = STATE.settings.reportEmail || '';
    $('cfgBusinessAddress').value = STATE.settings.businessAddress || '';
    $('cfgBusinessPhone').value = STATE.settings.businessPhone || '';
    $('cfgTicketFooter').value = STATE.settings.ticketFooter || 'Conserve este ticket para su salida.';
    $('cfgApiUrl').value = getApiUrl();

    var usersBox = $('cfgUsersList');
    if (usersBox) {
      usersBox.innerHTML = STATE.users.length > 0
        ? STATE.users.map(function (u) {
            var isAdm = u.rol === 'ADMIN';
            var actChip = u.activo === 'SI'
              ? '<span class="chip green">ACTIVO</span>'
              : '<span class="chip red">INACTIVO</span>';
            var isSelf = STATE.currentUser && STATE.currentUser.idUsuario === u.idUsuario;
            return '<div class="list-row">' +
              '<div><strong>' + esc(u.nombre) + '</strong> ' + actChip + '<br>' +
              '<span style="font-size:11.5px;color:var(--muted);">' + esc(u.rol) + (u.email ? ' · ' + esc(u.email) : '') + '</span></div>' +
              '<div style="display:flex;gap:6px;">' +
                '<button type="button" class="btn btn-outline btn-sm" data-edit-user="' + esc(u.idUsuario) + '">✎</button>' +
                (!isSelf ? '<button type="button" class="btn btn-danger btn-sm" data-del-user="' + esc(u.idUsuario) + '">🗑</button>' : '') +
              '</div></div>';
          }).join('')
        : '<div style="font-size:13px;color:var(--muted);">Sin usuarios cargados.</div>';
    }
  }

  // ---------- Event Binding ----------
  function bindEvents() {
    document.querySelectorAll('.nav-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchView(btn.getAttribute('data-view'));
      });
    });

    $('btnRefresh').addEventListener('click', function () { refreshData(false); });

    document.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () { closeModal(btn.getAttribute('data-close')); });
    });

    document.querySelectorAll('.seg-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        STATE.entryTipo = btn.getAttribute('data-tipo');
        document.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        $('entryPlate').placeholder = STATE.entryTipo === 'MOTO' ? 'ABC12' : 'ABCD12';
        updatePlateHint();
      });
    });

    $('plateCameraInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      handlePhotoSelected(f);
      e.target.value = '';
    });
    $('plateGalleryInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      handlePhotoSelected(f);
      e.target.value = '';
    });
    $('btnClearPhoto').addEventListener('click', function () {
      STATE.entryPhotoBase64 = '';
      $('photoPreviewWrap').classList.add('hidden');
      $('ocrStatus').classList.add('hidden');
    });

    $('entryPlate').addEventListener('input', function () {
      updatePlateHint();
      schedulePhoneLookup(this.value);
    });

    document.querySelectorAll('#entryCoupons .coupon-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        STATE.entryCupon = btn.getAttribute('data-cupon');
        document.querySelectorAll('#entryCoupons .coupon-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        updateEntryCouponNote();
      });
    });

    $('btnRegisterEntry').addEventListener('click', submitEntry);

    $('activeSearch').addEventListener('input', renderActiveList);
    $('activeList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var act = btn.getAttribute('data-act');
      var id = btn.getAttribute('data-id');
      var v = STATE.activeVehicles.find(function (x) { return x.idRegistro === id; });
      if (!v) return;
      if (act === 'pos') {
        STATE.selectedPosId = id;
        switchView('pos');
      } else if (act === 'ticket') {
        openTicketModal(v, 'entry');
      } else if (act === 'edit') {
        openEditVehicleModal(id);
      }
    });
    $('finishedList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act="receipt"]');
      if (!btn) return;
      var v = STATE.recentFinished.find(function (x) { return x.idRegistro === btn.getAttribute('data-id'); });
      if (v) openTicketModal(v, 'receipt');
    });

    $('posVehicleSelector').addEventListener('click', function (e) {
      var pill = e.target.closest('[data-pos-id]');
      if (!pill) return;
      STATE.selectedPosId = pill.getAttribute('data-pos-id');
      renderPos();
    });
    $('posSelectedSummary').addEventListener('click', function (e) {
      var cBtn = e.target.closest('[data-pos-cupon]');
      if (!cBtn) return;
      updatePosCoupon(cBtn.getAttribute('data-pos-cupon'));
    });
    $('posProductGrid').addEventListener('click', function (e) {
      var pCard = e.target.closest('[data-add-prod]');
      if (!pCard) return;
      updateCartQty(pCard.getAttribute('data-add-prod'), 1);
    });
    $('posCartItems').addEventListener('click', function (e) {
      var qBtn = e.target.closest('[data-cart-op]');
      if (!qBtn) return;
      var prodId = qBtn.getAttribute('data-prod');
      var delta = qBtn.getAttribute('data-cart-op') === 'inc' ? 1 : -1;
      updateCartQty(prodId, delta);
    });
    $('btnCheckout').addEventListener('click', confirmCheckout);

    $('btnPrintTicket').addEventListener('click', function () {
      window.print();
    });
    $('btnSaveTicketPdf').addEventListener('click', function () {
      if (!STATE.currentTicketVehicle) return;
      var btn = $('btnSaveTicketPdf');
      btn.disabled = true;
      btn.textContent = 'Guardando...';
      apiCall('apiSaveEntryTicketPdf', STATE.currentTicketVehicle.idRegistro)
        .then(function (res) {
          if (res && res.ok) {
            showToast('✓ PDF guardado en TICKETS/' + res.fileName, 'ok');
            if (res.pdfUrl) window.open(res.pdfUrl, '_blank');
          } else {
            showToast((res && res.error) ? res.error : 'Error generando PDF.', 'err');
          }
        })
        .catch(function (err) { showToast('Error: ' + err.message, 'err'); })
        .finally(function () {
          btn.disabled = false;
          btn.textContent = '📄 PDF en Drive';
        });
    });

    $('btnSaveEditVehicle').addEventListener('click', function () {
      var id = $('editVehicleId').value;
      apiCall('apiUpdateVehicleInfo', id, {
        tipoVehiculo: $('editVehicleTipo').value,
        patente: $('editVehiclePlate').value,
        phone: $('editVehiclePhone').value
      }).then(function (res) {
        if (!res || !res.ok) {
          showToast((res && res.error) ? res.error : 'No se pudo actualizar.', 'err');
          return;
        }
        replaceOrInsertActive(res.vehicle);
        closeModal('editVehicleModal');
        renderActiveList();
        showToast('✓ Registro actualizado', 'ok');
      }).catch(function (err) { showToast('Error: ' + err.message, 'err'); });
    });

    $('btnDeleteVehicle').addEventListener('click', function () {
      var id = $('editVehicleId').value;
      showConfirm('Eliminar registro', '¿Eliminar definitivamente este ingreso y sus productos asociados?', 'Eliminar', true)
        .then(function (ok) {
          if (!ok) return;
          apiCall('apiDeleteVehicle', id).then(function (res) {
            if (!res || !res.ok) {
              showToast((res && res.error) ? res.error : 'No se pudo eliminar.', 'err');
              return;
            }
            STATE.activeVehicles = STATE.activeVehicles.filter(function (v) { return v.idRegistro !== id; });
            if (STATE.selectedPosId === id) STATE.selectedPosId = '';
            closeModal('editVehicleModal');
            updateHeaderCounts();
            renderActiveList();
            showToast('Registro eliminado', 'ok');
          }).catch(function (err) { showToast('Error: ' + err.message, 'err'); });
        });
    });

    $('btnLoadReport').addEventListener('click', loadDailyReport);
    $('reportDateInput').addEventListener('change', loadDailyReport);
    $('btnGenReportPdf').addEventListener('click', function () {
      var d = $('reportDateInput').value || STATE.todayDateKey;
      var note = $('reportActionNote');
      note.className = 'ocr-status warn';
      note.textContent = 'Generando PDF del informe en Drive...';
      note.classList.remove('hidden');
      apiCall('apiCreateDailyReportPdf', d).then(function (res) {
        if (res && res.ok) {
          note.className = 'ocr-status ok';
          note.innerHTML = '✓ PDF guardado: <a href="' + esc(res.pdfUrl) + '" target="_blank" rel="noopener" style="color:#065F46;font-weight:800;">' + esc(res.fileName) + '</a>';
          if (res.reportData) renderReport(res.reportData);
        } else {
          note.className = 'ocr-status err';
          note.textContent = (res && res.error) ? res.error : 'Error generando PDF.';
        }
      }).catch(function (err) {
        note.className = 'ocr-status err';
        note.textContent = 'Error: ' + err.message;
      });
    });
    $('btnSendReportMail').addEventListener('click', function () {
      var d = $('reportDateInput').value || STATE.todayDateKey;
      var dest = STATE.settings.reportEmail || 'estacionamientoparkplus@gmail.com';
      showConfirm('Enviar Informe por Correo', '¿Enviar el PDF del informe (' + d + ') a ' + dest + '?', 'Enviar', false)
        .then(function (ok) {
          if (!ok) return;
          var note = $('reportActionNote');
          note.className = 'ocr-status warn';
          note.textContent = 'Enviando correo...';
          note.classList.remove('hidden');
          apiCall('apiSendDailyReportEmail', d, dest).then(function (res) {
            if (res && res.ok) {
              note.className = 'ocr-status ok';
              note.textContent = '✓ Informe enviado correctamente a ' + res.sentTo;
            } else {
              note.className = 'ocr-status err';
              note.textContent = (res && res.error) ? res.error : 'Error enviando correo.';
            }
          }).catch(function (err) {
            note.className = 'ocr-status err';
            note.textContent = 'Error: ' + err.message;
          });
        });
    });

    $('btnSaveCobroMin').addEventListener('click', function () {
      var estado = $('cfgMinToggle').checked ? 'ACTIVADO' : 'DESACTIVADO';
      var valor = Number($('cfgMinValor').value) || 0;
      apiCall('apiSaveCobroMinimo', estado, valor).then(function (res) {
        if (res && res.ok) {
          STATE.cobroMinimo = res.cobroMinimo;
          showToast('✓ Cobro mínimo: ' + res.cobroMinimo.estado, 'ok');
          renderActiveList();
        }
      }).catch(function (err) { showToast('Error: ' + err.message, 'err'); });
    });
    $('cfgMinToggle').addEventListener('change', function () {
      $('btnSaveCobroMin').click();
    });
    $('cfgHorarioToggle').addEventListener('change', function () {
      var estado = this.checked ? 'ACTIVADO' : 'DESACTIVADO';
      apiCall('apiSaveCobroHorario', estado).then(function (res) {
        if (res && res.ok) {
          STATE.cobroHorario = res.cobroHorario;
          showToast('✓ Cobro por horario: ' + res.cobroHorario.estado, 'ok');
          renderActiveList();
        }
      }).catch(function (err) { showToast('Error: ' + err.message, 'err'); });
    });

    $('btnNewTarifa').addEventListener('click', function () {
      $('tarifaModalTitle').textContent = 'Nueva Tarifa';
      $('tarifaId').value = '';
      $('tarifaConcepto').value = '';
      $('tarifaValor').value = '';
      $('tarifaInicio').value = '08:00:00';
      $('tarifaFin').value = '19:59:59';
      openModal('tarifaModal');
    });
    $('cfgTarifasList').addEventListener('click', function (e) {
      var ed = e.target.closest('[data-edit-tarifa]');
      if (ed) {
        var t = STATE.tarifas.find(function (x) { return x.idTarifas === ed.getAttribute('data-edit-tarifa'); });
        if (!t) return;
        $('tarifaModalTitle').textContent = 'Editar Tarifa';
        $('tarifaId').value = t.idTarifas;
        $('tarifaConcepto').value = t.concepto;
        $('tarifaValor').value = t.valor;
        $('tarifaInicio').value = t.horaInicio;
        $('tarifaFin').value = t.horaFin;
        openModal('tarifaModal');
        return;
      }
      var del = e.target.closest('[data-del-tarifa]');
      if (del) {
        var tid = del.getAttribute('data-del-tarifa');
        showConfirm('Eliminar tarifa', '¿Seguro que deseas eliminar esta tarifa?', 'Eliminar', true).then(function (ok) {
          if (!ok) return;
          apiCall('apiDeleteTarifa', tid).then(function (res) {
            if (res && res.ok) { STATE.tarifas = res.tarifas; renderConfig(); showToast('Tarifa eliminada', 'ok'); }
          });
        });
      }
    });
    $('btnSaveTarifa').addEventListener('click', function () {
      apiCall('apiSaveTarifa', {
        idTarifas: $('tarifaId').value,
        concepto: $('tarifaConcepto').value,
        valor: $('tarifaValor').value,
        horaInicio: $('tarifaInicio').value,
        horaFin: $('tarifaFin').value
      }).then(function (res) {
        if (!res || !res.ok) { showToast((res && res.error) ? res.error : 'Error.', 'err'); return; }
        STATE.tarifas = res.tarifas;
        closeModal('tarifaModal');
        renderConfig();
        showToast('✓ Tarifa guardada', 'ok');
      }).catch(function (err) { showToast('Error: ' + err.message, 'err'); });
    });

    $('btnNewProducto').addEventListener('click', function () {
      $('productoModalTitle').textContent = 'Nuevo Producto';
      $('productoId').value = '';
      $('productoNombre').value = '';
      $('productoPrecio').value = '';
      openModal('productoModal');
    });
    $('cfgProductsList').addEventListener('click', function (e) {
      var ed = e.target.closest('[data-edit-prod]');
      if (ed) {
        var p = STATE.products.find(function (x) { return x.idProducto === ed.getAttribute('data-edit-prod'); });
        if (!p) return;
        $('productoModalTitle').textContent = 'Editar Producto';
        $('productoId').value = p.idProducto;
        $('productoNombre').value = p.nombre;
        $('productoPrecio').value = p.precio;
        openModal('productoModal');
        return;
      }
      var del = e.target.closest('[data-del-prod]');
      if (del) {
        var pid = del.getAttribute('data-del-prod');
        showConfirm('Eliminar producto', '¿Seguro que deseas eliminar este producto del catálogo?', 'Eliminar', true).then(function (ok) {
          if (!ok) return;
          apiCall('apiDeleteProducto', pid).then(function (res) {
            if (res && res.ok) { STATE.products = res.products; renderConfig(); showToast('Producto eliminado', 'ok'); }
          });
        });
      }
    });
    $('btnSaveProducto').addEventListener('click', function () {
      apiCall('apiSaveProducto', {
        idProducto: $('productoId').value,
        nombre: $('productoNombre').value,
        precio: $('productoPrecio').value
      }).then(function (res) {
        if (!res || !res.ok) { showToast((res && res.error) ? res.error : 'Error.', 'err'); return; }
        STATE.products = res.products;
        closeModal('productoModal');
        renderConfig();
        showToast('✓ Producto guardado', 'ok');
      }).catch(function (err) { showToast('Error: ' + err.message, 'err'); });
    });

    $('btnSaveSettings').addEventListener('click', function () {
      apiCall('apiSaveSettings', {
        ticketWidthMm: $('cfgTicketWidth').value,
        reportEmail: $('cfgReportEmail').value,
        businessAddress: $('cfgBusinessAddress').value,
        businessPhone: $('cfgBusinessPhone').value,
        ticketFooter: $('cfgTicketFooter').value
      }).then(function (res) {
        if (res && res.ok) {
          STATE.settings = res.settings;
          showToast('✓ Ajustes guardados', 'ok');
        }
      }).catch(function (err) { showToast('Error: ' + err.message, 'err'); });
    });

    // Teclado numérico PIN
    document.querySelectorAll('[data-pin-key]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-pin-key');
        if (key === 'del') {
          STATE.pinBuffer = STATE.pinBuffer.slice(0, -1);
          renderPinDots();
          $('pinError').textContent = '';
        } else if (key === 'ok') {
          submitPinLogin();
        } else if (/^\d$/.test(key) && STATE.pinBuffer.length < 6) {
          STATE.pinBuffer += key;
          renderPinDots();
          $('pinError').textContent = '';
        }
      });
    });

    document.addEventListener('keydown', function (e) {
      if ($('loginOverlay').classList.contains('hidden')) return;
      if (/^\d$/.test(e.key) && STATE.pinBuffer.length < 6) {
        STATE.pinBuffer += e.key;
        renderPinDots();
        $('pinError').textContent = '';
      } else if (e.key === 'Backspace') {
        STATE.pinBuffer = STATE.pinBuffer.slice(0, -1);
        renderPinDots();
      } else if (e.key === 'Enter' && STATE.pinBuffer.length >= 4) {
        submitPinLogin();
      }
    });

    // Cerrar sesión / cambiar usuario
    $('btnUserSession').addEventListener('click', function () {
      var nm = STATE.currentUser ? STATE.currentUser.nombre : 'usuario';
      showConfirm('Cambiar usuario', '¿Cerrar la sesión de ' + nm + ' y volver al teclado PIN?', 'Salir', true)
        .then(function (ok) {
          if (!ok) return;
          clearAuthSession();
          applyRoleUi(null);
          showLoginOverlay('');
        });
    });

    // CRUD Usuarios y PINs (Solo Admin)
    $('btnNewUser').addEventListener('click', function () {
      $('userModalTitle').textContent = 'Nuevo Usuario';
      $('userId').value = '';
      $('userNombre').value = '';
      $('userEmail').value = '';
      $('userRol').value = 'OPERADOR';
      $('userActivo').value = 'SI';
      $('userPin').value = '';
      $('userPinHint').textContent = 'Obligatorio: 4 a 6 dígitos numéricos.';
      openModal('userModal');
    });
    $('cfgUsersList').addEventListener('click', function (e) {
      var ed = e.target.closest('[data-edit-user]');
      if (ed) {
        var u = STATE.users.find(function (x) { return x.idUsuario === ed.getAttribute('data-edit-user'); });
        if (!u) return;
        $('userModalTitle').textContent = 'Editar Usuario';
        $('userId').value = u.idUsuario;
        $('userNombre').value = u.nombre;
        $('userEmail').value = u.email || '';
        $('userRol').value = u.rol;
        $('userActivo').value = u.activo;
        $('userPin').value = '';
        $('userPinHint').textContent = 'Deja vacío para mantener el PIN actual.';
        openModal('userModal');
        return;
      }
      var del = e.target.closest('[data-del-user]');
      if (del) {
        var uid = del.getAttribute('data-del-user');
        showConfirm('Eliminar usuario', '¿Eliminar este usuario y revocar su acceso PIN?', 'Eliminar', true).then(function (ok) {
          if (!ok) return;
          apiCall('apiDeleteUser', uid).then(function (res) {
            if (!res || !res.ok) { showToast((res && res.error) ? res.error : 'Error.', 'err'); return; }
            STATE.users = res.users;
            renderConfig();
            showToast('Usuario eliminado', 'ok');
          }).catch(function (err) { showToast('Error: ' + err.message, 'err'); });
        });
      }
    });
    $('btnSaveUser').addEventListener('click', function () {
      apiCall('apiSaveUser', {
        idUsuario: $('userId').value,
        nombre: $('userNombre').value,
        email: $('userEmail').value,
        rol: $('userRol').value,
        activo: $('userActivo').value,
        pin: $('userPin').value
      }).then(function (res) {
        if (!res || !res.ok) { showToast((res && res.error) ? res.error : 'Error.', 'err'); return; }
        STATE.users = res.users;
        closeModal('userModal');
        renderConfig();
        showToast('✓ Usuario guardado', 'ok');
      }).catch(function (err) { showToast('Error: ' + err.message, 'err'); });
    });

    // Conexión API URL
    $('btnSaveApiUrl').addEventListener('click', function () {
      var val = $('cfgApiUrl').value.trim();
      if (!val || val.indexOf('https://script.google.com/') !== 0) {
        showToast('Ingresa una URL válida de Apps Script (/exec).', 'err');
        return;
      }
      setApiUrl(val);
      $('apiConnStatus').textContent = 'Probando conexión...';
      apiCall('ping').then(function () {
        $('apiConnStatus').textContent = '✓ Conexión verificada correctamente.';
        refreshData(true);
        showToast('✓ URL API guardada', 'ok');
      }).catch(function (err) {
        $('apiConnStatus').textContent = '⚠️ ' + err.message;
        showToast('Error probando URL: ' + err.message, 'err');
      });
    });
    $('btnResetApiUrl').addEventListener('click', function () {
      setApiUrl('');
      $('cfgApiUrl').value = getApiUrl();
      $('apiConnStatus').textContent = 'URL restaurada a la predeterminada.';
      refreshData(true);
    });
  }

  function updateClocks() {
    var d = serverNow();
    var txt = new Intl.DateTimeFormat('es-CL', {
      timeZone: TZ,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).format(d);
    if ($('entryClock')) $('entryClock').textContent = txt;
  }

  function init() {
    setupPwa();
    bindEvents();
    renderPinDots();
    updateClocks();
    setInterval(updateClocks, 1000);
    setInterval(function () {
      if (!STATE.currentUser) return;
      updateHeaderCounts();
      if (STATE.view === 'active') renderActiveList();
      if (STATE.view === 'pos') renderPos();
    }, 15000);

    var token = getAuthToken();
    if (!token) {
      $('splashOverlay').classList.add('hidden');
      showLoginOverlay('');
      return;
    }

    apiCall('apiGetBootstrap', { skipLogos: true })
      .then(function (data) {
        applyBootstrap(data);
        $('splashOverlay').classList.add('hidden');
      })
      .catch(function (err) {
        $('splashOverlay').classList.add('hidden');
        if (!err.authRequired) {
          showToast('Error inicializando: ' + err.message, 'err');
        }
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
