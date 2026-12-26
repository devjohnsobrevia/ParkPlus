/**
 * ParkPlus — Lógica pura de patentes chilenas, OCR, teléfonos y tarificación.
 * Compatible con Google Apps Script V8 y Node.js (para pruebas unitarias).
 */

var PRICING_DEFAULTS = {
  TIMEZONE: 'America/Santiago',
  SHORT_STAY_MAX_MINUTES: 10,
  SHORT_STAY_FLAT_FEE: 300,
  DEFAULT_FLAT_RATE: 30,
  COUPON_RATES: {
    PP20: 20,
    PP22: 22,
    PP24: 24
  },
  COUPON_MIN_MINUTES: 60
};

var OCR_TO_LETTER = {
  '0': 'O',
  '1': 'I',
  '2': 'Z',
  '4': 'A',
  '5': 'S',
  '6': 'G',
  '8': 'B'
};

var OCR_TO_DIGIT = {
  'O': '0',
  'D': '0',
  'Q': '0',
  'I': '1',
  'L': '1',
  'Z': '2',
  'S': '5',
  'G': '6',
  'B': '8'
};

/**
 * Normaliza una patente quitando guiones, puntos, espacios y caracteres especiales.
 */
function cleanPlate(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[-.\s·•_:,;/\\|]+/g, '')
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Valida formato de patente chilena según tipo de vehículo.
 * AUTO / CAMIONETA: ABCD12 (4 letras + 2 números) o AB1234 (2 letras + 4 números)
 * MOTO: ABC12 (3 letras + 2 números)
 */
function validateChileanPlate(plate, tipoVehiculo) {
  var cleaned = cleanPlate(plate);
  var tipo = String(tipoVehiculo || 'AUTO').toUpperCase();

  if (!cleaned) {
    return {
      valid: false,
      cleaned: '',
      error: 'Ingrese una patente válida.'
    };
  }

  if (tipo === 'MOTO') {
    var motoOk = /^[A-Z]{3}\d{2}$/.test(cleaned);
    return {
      valid: motoOk,
      cleaned: cleaned,
      error: motoOk
        ? ''
        : 'Formato incorrecto. Ingrese 3 letras y 2 números (Ej: ABC12). Sin guiones.'
    };
  }

  var autoOk = /^[A-Z]{4}\d{2}$/.test(cleaned) || /^[A-Z]{2}\d{4}$/.test(cleaned);
  return {
    valid: autoOk,
    cleaned: cleaned,
    error: autoOk
      ? ''
      : 'Formato incorrecto. Ingrese 4 letras y 2 números (Ej: ABCD12) o 2 letras y 4 números (Ej: AB1234). Sin guiones.'
  };
}

/**
 * Intenta mapear una cadena candidata a un patrón específico ('L' = letra, 'D' = dígito).
 * Retorna { value, corrections } o null si no es posible.
 */
function coerceToPattern_(str, pattern) {
  if (str.length !== pattern.length) return null;
  var out = '';
  var corrections = 0;

  for (var i = 0; i < pattern.length; i++) {
    var ch = str.charAt(i);
    var expected = pattern.charAt(i);
    if (expected === 'L') {
      if (/^[A-Z]$/.test(ch)) {
        out += ch;
      } else if (OCR_TO_LETTER[ch]) {
        out += OCR_TO_LETTER[ch];
        corrections++;
      } else {
        return null;
      }
    } else {
      if (/^\d$/.test(ch)) {
        out += ch;
      } else if (OCR_TO_DIGIT[ch]) {
        out += OCR_TO_DIGIT[ch];
        corrections++;
      } else {
        return null;
      }
    }
  }

  return { value: out, corrections: corrections };
}

/**
 * Extrae y corrige la mejor patente chilena candidata desde texto OCR crudo.
 */
function extractChileanPlateFromOcr(rawText, tipoVehiculo) {
  var tipo = String(tipoVehiculo || 'AUTO').toUpperCase();
  var text = String(rawText || '').toUpperCase();

  var noiseWords = [
    'REPUBLICA', 'CHILE', 'REGISTRO', 'CIVIL', 'IDENTIFICACION',
    'PATENTE', 'UNICA', 'AUTOMOVIL', 'MOTO', 'MINISTERIO', 'TRANSPORTES'
  ];

  var lines = text.split(/\r?\n/);
  var candidates = [];

  function pushCandidate(rawCandidate) {
    var c = cleanPlate(rawCandidate);
    if (!c) return;
    if (c.length < 5 || c.length > 8) return;
    if (noiseWords.indexOf(c) !== -1) return;
    if (candidates.indexOf(c) === -1) {
      candidates.push(c);
    }
  }

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;

    // Eliminar palabras ruidosas completas de la línea
    var stripped = line;
    for (var w = 0; w < noiseWords.length; w++) {
      stripped = stripped.replace(new RegExp('\\b' + noiseWords[w] + '\\b', 'g'), ' ');
    }
    stripped = stripped.replace(/[·•\-_.]+/g, ' ').trim();
    if (!stripped) continue;

    // Línea completa limpia (ej: "TH KG 50" -> "THKG50")
    var compactLine = cleanPlate(stripped);
    if (compactLine.length >= 5 && compactLine.length <= 7) {
      pushCandidate(compactLine);
    }

    // Tokens individuales y combinaciones de 2 o 3 tokens consecutivos
    var tokens = stripped.split(/\s+/).filter(function (t) {
      return t && noiseWords.indexOf(t) === -1;
    });

    for (var t = 0; t < tokens.length; t++) {
      pushCandidate(tokens[t]);
      if (t + 1 < tokens.length) {
        pushCandidate(tokens[t] + tokens[t + 1]);
      }
      if (t + 2 < tokens.length) {
        pushCandidate(tokens[t] + tokens[t + 1] + tokens[t + 2]);
      }
    }

    // Ventana deslizante sobre línea compacta larga (ej. si quedó texto pegado)
    var targetLen = tipo === 'MOTO' ? 5 : 6;
    if (compactLine.length > targetLen) {
      for (var s = 0; s <= compactLine.length - targetLen; s++) {
        pushCandidate(compactLine.substring(s, s + targetLen));
      }
    }
  }

  var patterns = tipo === 'MOTO' ? ['LLLDD'] : ['LLLLDD', 'LLDDDD'];

  // 1. Buscar coincidencia exacta (0 correcciones)
  for (var cIdx = 0; cIdx < candidates.length; cIdx++) {
    var cand = candidates[cIdx];
    for (var pIdx = 0; pIdx < patterns.length; pIdx++) {
      if (cand.length !== patterns[pIdx].length) continue;
      var exact = coerceToPattern_(cand, patterns[pIdx]);
      if (exact && exact.corrections === 0) {
        return {
          patente: exact.value,
          patenteRaw: cand,
          matched: true,
          confidence: 'alta',
          corrections: 0
        };
      }
    }
  }

  // 2. Buscar mejor coincidencia con corrección posicional (mínimo número de correcciones)
  var best = null;
  for (var cIdx2 = 0; cIdx2 < candidates.length; cIdx2++) {
    var cand2 = candidates[cIdx2];
    for (var pIdx2 = 0; pIdx2 < patterns.length; pIdx2++) {
      if (cand2.length !== patterns[pIdx2].length) continue;
      var coerced = coerceToPattern_(cand2, patterns[pIdx2]);
      if (!coerced) continue;
      if (coerced.corrections > 2) continue;
      if (!best || coerced.corrections < best.corrections) {
        best = {
          patente: coerced.value,
          patenteRaw: cand2,
          matched: true,
          confidence: coerced.corrections === 1 ? 'media' : 'baja',
          corrections: coerced.corrections
        };
      }
    }
  }

  if (best) return best;

  // 3. Fallback: devolver el primer candidato de longitud cercana
  var fallbackRaw = candidates.length > 0 ? candidates[0] : cleanPlate(text).substring(0, 6);
  return {
    patente: fallbackRaw,
    patenteRaw: fallbackRaw,
    matched: false,
    confidence: 'ninguna',
    corrections: 0
  };
}

/**
 * Formatea un teléfono chileno móvil a "+56 9 XXXX XXXX".
 * Acepta 8 dígitos ("76493511"), 9 dígitos ("976493511"), o 11 dígitos ("+56976493511").
 */
function formatChileanPhone(rawDigits) {
  var digits = String(rawDigits || '').replace(/\D/g, '');
  if (!digits) return '';

  if (digits.length === 11 && digits.indexOf('569') === 0) {
    digits = digits.substring(3);
  } else if (digits.length === 10 && digits.indexOf('56') === 0) {
    digits = digits.substring(2);
  } else if (digits.length === 9 && digits.charAt(0) === '9') {
    digits = digits.substring(1);
  }

  if (digits.length === 8) {
    return '+56 9 ' + digits.substring(0, 4) + ' ' + digits.substring(4);
  }
  return String(rawDigits || '').trim();
}

/**
 * Extrae solo los últimos 8 dígitos si es un celular chileno válido.
 */
function extractPhone8Digits(rawDigits) {
  var digits = String(rawDigits || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 11 && digits.indexOf('569') === 0) {
    return digits.substring(3);
  }
  if (digits.length === 9 && digits.charAt(0) === '9') {
    return digits.substring(1);
  }
  if (digits.length === 8) {
    return digits;
  }
  return digits;
}

/**
 * Obtiene día de semana (1=Lun..7=Dom) y hora HH:mm:ss en zona horaria dada.
 */
function getZonedDayAndTime_(dateObj, timeZone) {
  var tz = timeZone || PRICING_DEFAULTS.TIMEZONE;
  var d = dateObj instanceof Date ? dateObj : new Date(dateObj);
  var formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  });
  var parts = formatter.formatToParts(d);
  var map = {};
  for (var i = 0; i < parts.length; i++) {
    map[parts[i].type] = parts[i].value;
  }
  var dayMap = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7
  };
  var hh = map.hour === '24' ? '00' : map.hour;
  var mm = map.minute || '00';
  var ss = map.second || '00';
  return {
    dayOfWeek: dayMap[map.weekday] || 0,
    timeStr: hh + ':' + mm + ':' + ss
  };
}

/**
 * Normaliza un string de hora ("8:00:00", "08:00", "19:59:59") a "HH:mm:ss".
 */
function normalizeTimeStr_(timeVal) {
  var s = String(timeVal || '').trim();
  if (!s) return '00:00:00';
  var m = s.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/);
  if (!m) return '00:00:00';
  var hh = ('0' + m[1]).slice(-2);
  var mm = ('0' + m[2]).slice(-2);
  var ss = ('0' + (m[3] || '0')).slice(-2);
  return hh + ':' + mm + ':' + ss;
}

/**
 * Verifica si la fecha/hora de ingreso cae en la ventana válida de cupones:
 * Lunes a Viernes entre 15:00:00 y 19:00:00 inclusive (hora Chile).
 */
function isCouponWindowValid(entryDateObj, timeZone) {
  if (!entryDateObj) return false;
  var dt = entryDateObj instanceof Date ? entryDateObj : new Date(entryDateObj);
  if (isNaN(dt.getTime())) return false;
  var info = getZonedDayAndTime_(dt, timeZone);
  var isWeekday = info.dayOfWeek >= 1 && info.dayOfWeek <= 5;
  var isInHours = info.timeStr >= '15:00:00' && info.timeStr <= '19:00:00';
  return isWeekday && isInHours;
}

/**
 * Calcula el cobro de estacionamiento respetando exactamente las reglas de AppSheet.
 */
function calculateParkingFee(params) {
  var entryDate = params.entryDate instanceof Date ? params.entryDate : new Date(params.entryDate);
  var exitDate = params.exitDate instanceof Date ? params.exitDate : new Date(params.exitDate || Date.now());
  var tz = params.timeZone || PRICING_DEFAULTS.TIMEZONE;
  var cupon = String(params.cupon || 'NINGUNO').toUpperCase().trim();
  if (!cupon) cupon = 'NINGUNO';

  var tarifas = Array.isArray(params.tarifas) ? params.tarifas : [];
  var cobroMinimo = params.cobroMinimo || { estado: 'DESACTIVADO', valor: 300 };
  var cobroHorario = params.cobroHorario || { estado: 'DESACTIVADO' };

  var diffMs = exitDate.getTime() - entryDate.getTime();
  var rawMinutes = diffMs > 0 ? Math.ceil(diffMs / 60000) : 0;
  var minutosCobro = rawMinutes < 1 ? 1 : rawMinutes;

  var couponWindowOk = isCouponWindowValid(entryDate, tz);
  var couponSelected = cupon !== 'NINGUNO' && PRICING_DEFAULTS.COUPON_RATES[cupon] !== undefined;
  var cuponInvalidoHorario = couponSelected && !couponWindowOk;

  // Regla 1: Estadía corta (< 10 minutos) => cobro fijo $300
  if (rawMinutes < PRICING_DEFAULTS.SHORT_STAY_MAX_MINUTES) {
    return {
      minutos: minutosCobro,
      valorMinuto: 0,
      totalParking: PRICING_DEFAULTS.SHORT_STAY_FLAT_FEE,
      reglaAplicada: 'Tarifa < 10 min ($300)',
      cuponAplicado: false,
      cuponInvalidoHorario: cuponInvalidoHorario
    };
  }

  // Regla 2: Determinar valor por minuto
  var valorMinuto = PRICING_DEFAULTS.DEFAULT_FLAT_RATE;
  var reglaAplicada = 'Tarifa Plana ($30/min)';
  var cuponAplicado = false;

  // Buscar tarifa plana (ID_TARIFAS === '1')
  var tarifaPlana = null;
  for (var i = 0; i < tarifas.length; i++) {
    if (String(tarifas[i].idTarifas || tarifas[i].ID_TARIFAS) === '1') {
      tarifaPlana = tarifas[i];
      break;
    }
  }
  var flatRate = tarifaPlana ? Number(tarifaPlana.valor !== undefined ? tarifaPlana.valor : tarifaPlana.VALOR) : PRICING_DEFAULTS.DEFAULT_FLAT_RATE;
  if (!isFinite(flatRate) || flatRate <= 0) flatRate = PRICING_DEFAULTS.DEFAULT_FLAT_RATE;

  if (couponSelected && couponWindowOk && rawMinutes >= PRICING_DEFAULTS.COUPON_MIN_MINUTES) {
    valorMinuto = PRICING_DEFAULTS.COUPON_RATES[cupon];
    reglaAplicada = 'Cupón ' + cupon + ' ($' + valorMinuto + '/min)';
    cuponAplicado = true;
  } else if (String(cobroHorario.estado || cobroHorario.ESTADO).toUpperCase() === 'ACTIVADO') {
    var entryInfo = getZonedDayAndTime_(entryDate, tz);
    var matchedHorario = null;

    for (var j = 0; j < tarifas.length; j++) {
      var t = tarifas[j];
      var tid = String(t.idTarifas !== undefined ? t.idTarifas : t.ID_TARIFAS);
      if (tid === '1') continue; // Excluir tarifa Plana para que no sombree tramos horarios

      var hInicio = normalizeTimeStr_(t.horaInicio !== undefined ? t.horaInicio : t.HORA_INICIO);
      var hFin = normalizeTimeStr_(t.horaFin !== undefined ? t.horaFin : t.HORA_FIN);
      if (hInicio === hFin) continue; // Excluir filas degeneradas (ej. "Minimo")

      var inRange = hInicio <= hFin
        ? (entryInfo.timeStr >= hInicio && entryInfo.timeStr <= hFin)
        : (entryInfo.timeStr >= hInicio || entryInfo.timeStr <= hFin);

      if (inRange) {
        matchedHorario = t;
        break;
      }
    }

    if (matchedHorario) {
      var hVal = Number(matchedHorario.valor !== undefined ? matchedHorario.valor : matchedHorario.VALOR);
      var hName = String(matchedHorario.concepto !== undefined ? matchedHorario.concepto : matchedHorario.CONCEPTO || 'Horario');
      valorMinuto = isFinite(hVal) && hVal > 0 ? hVal : flatRate;
      reglaAplicada = 'Tarifa ' + hName + ' ($' + valorMinuto + '/min)';
    } else {
      valorMinuto = flatRate;
      reglaAplicada = 'Tarifa Plana ($' + flatRate + '/min)';
    }
  } else {
    valorMinuto = flatRate;
    reglaAplicada = 'Tarifa Plana ($' + flatRate + '/min)';
  }

  var rawTotal = Math.round(minutosCobro * valorMinuto);
  var totalParking = rawTotal;

  // Regla 3: Cobro mínimo (solo si está ACTIVADO)
  var minActivo = String(cobroMinimo.estado || cobroMinimo.ESTADO).toUpperCase() === 'ACTIVADO';
  var minValor = Number(cobroMinimo.valor !== undefined ? cobroMinimo.valor : cobroMinimo.VALOR);
  if (minActivo && isFinite(minValor) && minValor > rawTotal) {
    totalParking = Math.round(minValor);
    reglaAplicada = 'Cobro Mínimo ($' + totalParking + ')';
  }

  return {
    minutos: minutosCobro,
    valorMinuto: valorMinuto,
    totalParking: totalParking,
    reglaAplicada: reglaAplicada,
    cuponAplicado: cuponAplicado,
    cuponInvalidoHorario: cuponInvalidoHorario
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    PRICING_DEFAULTS: PRICING_DEFAULTS,
    cleanPlate: cleanPlate,
    validateChileanPlate: validateChileanPlate,
    extractChileanPlateFromOcr: extractChileanPlateFromOcr,
    formatChileanPhone: formatChileanPhone,
    extractPhone8Digits: extractPhone8Digits,
    isCouponWindowValid: isCouponWindowValid,
    calculateParkingFee: calculateParkingFee,
    normalizeTimeStr_: normalizeTimeStr_
  };
}
