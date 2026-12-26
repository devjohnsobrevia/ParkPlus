/**
 * ParkPlus — Autenticación por PIN y control de acceso por roles (RBAC).
 * Las constantes y helpers puros también son exportables para pruebas en Node.js.
 */

var PUBLIC_ACTIONS = [
  'ping',
  'apiLoginWithPin',
  'apiCheckSession'
];

var OPERATOR_ACTIONS = [
  'apiGetBootstrap',
  'apiRecognizePlate',
  'apiLookupPlatePhone',
  'apiRegisterEntry',
  'apiAddOrUpdateCartItem',
  'apiRemoveCartItem',
  'apiUpdateVehicleCoupon',
  'apiUpdateVehicleInfo',
  'apiCheckoutVehicle',
  'apiSaveEntryTicketPdf'
];

var ADMIN_ONLY_ACTIONS = [
  'apiDeleteVehicle',
  'apiGetDailyReport',
  'apiCreateDailyReportPdf',
  'apiSendDailyReportEmail',
  'apiSaveTarifa',
  'apiDeleteTarifa',
  'apiSaveCobroMinimo',
  'apiSaveCobroHorario',
  'apiSaveProducto',
  'apiDeleteProducto',
  'apiSaveSettings',
  'apiGetUsers',
  'apiSaveUser',
  'apiDeleteUser'
];

var USERS_HEADERS_ = ['ID_USUARIO', 'NOMBRE', 'EMAIL', 'PIN', 'ROL', 'ACTIVO'];

/**
 * Valida que el PIN tenga entre 4 y 6 dígitos numéricos.
 */
function validatePinFormat(pin) {
  var s = String(pin === null || pin === undefined ? '' : pin).trim();
  return /^\d{4,6}$/.test(s);
}

/**
 * Verifica si un rol tiene permiso para ejecutar una acción del API.
 */
function isActionAllowedForRole(action, role) {
  var act = String(action || '').trim();
  if (PUBLIC_ACTIONS.indexOf(act) !== -1) return true;

  var r = String(role || '').toUpperCase().trim();
  if (r === 'ADMIN') {
    return OPERATOR_ACTIONS.indexOf(act) !== -1 || ADMIN_ONLY_ACTIONS.indexOf(act) !== -1;
  }
  if (r === 'OPERADOR') {
    return OPERATOR_ACTIONS.indexOf(act) !== -1;
  }
  return false;
}

// ============================================================
// Gestión de hoja 950_USUARIOS y tokens firmados HMAC-SHA256
// ============================================================

function toBase64Url_(input) {
  var encoded = (typeof input === 'string')
    ? Utilities.base64EncodeWebSafe(input, Utilities.Charset.UTF_8)
    : Utilities.base64EncodeWebSafe(input);
  return encoded.replace(/=+$/g, '');
}

function constantTimeEquals_(a, b) {
  var sa = String(a || '');
  var sb = String(b || '');
  if (sa.length !== sb.length) return false;
  var diff = 0;
  for (var i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function getAuthSecret_() {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty('AUTH_SECRET');
  if (!secret || secret.length < 32) {
    secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('AUTH_SECRET', secret);
  }
  return secret;
}

function shortPinHash_(pin) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(pin || '') + ':' + getAuthSecret_(),
    Utilities.Charset.UTF_8
  );
  return toBase64Url_(digest).substring(0, 12);
}

function ensureUsersSheet_() {
  var ss = getSpreadsheet_();
  var name = APP_CONFIG.SHEETS.USUARIOS;
  var sheet = ss.getSheetByName(name);
  if (sheet) return sheet;

  return withScriptLock_(function () {
    var existing = ss.getSheetByName(name);
    if (existing) return existing;

    var created = ss.insertSheet(name);
    created.getRange(1, 1, 1, USERS_HEADERS_.length).setValues([USERS_HEADERS_]);
    created.getRange(1, 1, 1, USERS_HEADERS_.length).setFontWeight('bold');
    // Columna D (PIN) en formato texto plano para conservar ceros a la izquierda (ej. "0000")
    created.getRange('D:D').setNumberFormat('@');

    var seeds = APP_CONFIG.DEFAULT_USERS || [];
    if (seeds.length > 0) {
      var rows = seeds.map(function (u) {
        return USERS_HEADERS_.map(function (h) {
          return u[h] !== undefined ? String(u[h]) : '';
        });
      });
      created.getRange(2, 1, rows.length, USERS_HEADERS_.length).setValues(rows);
      created.getRange(2, 4, rows.length, 1).setNumberFormat('@');
    }
    return created;
  });
}

function getUsersRaw_() {
  var sheet = ensureUsersSheet_();
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  // Usar getDisplayValues() para preservar ceros a la izquierda en PIN
  var values = sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  var headers = values[0].map(function (h) { return String(h || '').trim().toUpperCase(); });
  var iId = headers.indexOf('ID_USUARIO');
  var iNombre = headers.indexOf('NOMBRE');
  var iEmail = headers.indexOf('EMAIL');
  var iPin = headers.indexOf('PIN');
  var iRol = headers.indexOf('ROL');
  var iActivo = headers.indexOf('ACTIVO');

  var users = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var id = iId >= 0 ? String(row[iId] || '').trim() : '';
    var pin = iPin >= 0 ? String(row[iPin] || '').trim() : '';
    if (!id && !pin) continue;

    var rolRaw = iRol >= 0 ? String(row[iRol] || 'OPERADOR').toUpperCase().trim() : 'OPERADOR';
    var rol = rolRaw === 'ADMIN' ? 'ADMIN' : 'OPERADOR';
    var actRaw = iActivo >= 0 ? String(row[iActivo] || 'SI').toUpperCase().trim() : 'SI';
    var activo = (actRaw === 'NO' || actRaw === 'FALSE' || actRaw === 'INACTIVO') ? 'NO' : 'SI';

    users.push({
      _rowNumber: r + 1,
      idUsuario: id,
      nombre: iNombre >= 0 ? String(row[iNombre] || '').trim() : id,
      email: iEmail >= 0 ? String(row[iEmail] || '').trim() : '',
      pin: pin,
      rol: rol,
      activo: activo
    });
  }
  return users;
}

function toSafeUser_(u) {
  return {
    idUsuario: u.idUsuario,
    nombre: u.nombre,
    email: u.email,
    rol: u.rol,
    activo: u.activo
  };
}

function getUsersSafe_() {
  return getUsersRaw_().map(toSafeUser_);
}

function signAuthToken_(user) {
  var ttlMs = (APP_CONFIG.AUTH_TOKEN_TTL_DAYS || 30) * 86400000;
  var payload = {
    uid: user.idUsuario,
    rol: user.rol,
    ph: shortPinHash_(user.pin),
    exp: Date.now() + ttlMs
  };
  var payloadB64 = toBase64Url_(JSON.stringify(payload));
  var sigBytes = Utilities.computeHmacSha256Signature(payloadB64, getAuthSecret_());
  var sigB64 = toBase64Url_(sigBytes);
  return payloadB64 + '.' + sigB64;
}

function verifyAuthToken_(token) {
  try {
    var t = String(token || '').trim();
    if (!t) return null;
    var parts = t.split('.');
    if (parts.length !== 2) return null;

    var payloadB64 = parts[0];
    var sigB64 = parts[1];
    var expectedSig = toBase64Url_(Utilities.computeHmacSha256Signature(payloadB64, getAuthSecret_()));
    if (!constantTimeEquals_(sigB64, expectedSig)) return null;

    var jsonStr = Utilities.newBlob(Utilities.base64DecodeWebSafe(payloadB64)).getDataAsString('UTF-8');
    var payload = JSON.parse(jsonStr);
    if (!payload || !payload.uid || !payload.exp) return null;
    if (Number(payload.exp) <= Date.now()) return null;

    var users = getUsersRaw_();
    var user = users.find(function (u) { return u.idUsuario === String(payload.uid); });
    if (!user || user.activo !== 'SI') return null;
    if (!constantTimeEquals_(shortPinHash_(user.pin), payload.ph)) return null;

    return {
      idUsuario: user.idUsuario,
      nombre: user.nombre,
      email: user.email,
      rol: user.rol
    };
  } catch (err) {
    return null;
  }
}

// ============================================================
// Endpoints Auth & CRUD Usuarios
// ============================================================

function apiLoginWithPin(pin) {
  var cleanPin = String(pin === null || pin === undefined ? '' : pin).trim();
  if (!validatePinFormat(cleanPin)) {
    return { ok: false, error: 'El PIN debe tener entre 4 y 6 dígitos.' };
  }

  var users = getUsersRaw_();
  var matched = users.find(function (u) {
    return u.activo === 'SI' && constantTimeEquals_(u.pin, cleanPin);
  });

  if (!matched) {
    return { ok: false, error: 'PIN incorrecto o usuario inactivo.' };
  }

  var token = signAuthToken_(matched);
  return {
    ok: true,
    token: token,
    user: {
      idUsuario: matched.idUsuario,
      nombre: matched.nombre,
      email: matched.email,
      rol: matched.rol
    }
  };
}

function apiCheckSession(token) {
  var user = verifyAuthToken_(token);
  return {
    ok: true,
    authenticated: !!user,
    user: user || null
  };
}

function apiGetUsers() {
  return {
    ok: true,
    users: getUsersSafe_()
  };
}

function apiSaveUser(payload) {
  var p = payload || {};
  var id = String(p.idUsuario || '').trim();
  var nombre = String(p.nombre || '').trim();
  var email = String(p.email || '').trim();
  var rol = String(p.rol || 'OPERADOR').toUpperCase().trim() === 'ADMIN' ? 'ADMIN' : 'OPERADOR';
  var activo = String(p.activo || 'SI').toUpperCase().trim() === 'NO' ? 'NO' : 'SI';
  var pinInput = String(p.pin === undefined || p.pin === null ? '' : p.pin).trim();

  if (!nombre) {
    return { ok: false, error: 'Ingrese el nombre del usuario.' };
  }

  var users = getUsersRaw_();
  var existing = id ? users.find(function (u) { return u.idUsuario === id; }) : null;

  if (!existing && !pinInput) {
    return { ok: false, error: 'Ingrese un PIN de 4 a 6 dígitos para el nuevo usuario.' };
  }
  if (pinInput && !validatePinFormat(pinInput)) {
    return { ok: false, error: 'El PIN debe tener entre 4 y 6 dígitos numéricos.' };
  }

  var finalPin = pinInput || (existing ? existing.pin : '');

  // Verificar PIN único entre usuarios activos
  if (activo === 'SI') {
    var dup = users.find(function (u) {
      return u.activo === 'SI' && u.idUsuario !== id && u.pin === finalPin;
    });
    if (dup) {
      return { ok: false, error: 'Ese PIN ya está asignado a otro usuario activo (' + dup.nombre + ').' };
    }
  }

  // Evitar dejar el sistema sin ningún ADMIN activo
  if (existing && existing.rol === 'ADMIN' && existing.activo === 'SI' && (rol !== 'ADMIN' || activo !== 'SI')) {
    var otherAdmins = users.filter(function (u) {
      return u.idUsuario !== existing.idUsuario && u.rol === 'ADMIN' && u.activo === 'SI';
    });
    if (otherAdmins.length === 0) {
      return { ok: false, error: 'No puedes desactivar ni quitar rol al último Administrador activo.' };
    }
  }

  withScriptLock_(function () {
    var sheet = ensureUsersSheet_();
    var targetId = existing ? existing.idUsuario : generateShortId_();
    var rowData = [targetId, nombre, email, finalPin, rol, activo];

    if (existing) {
      sheet.getRange(existing._rowNumber, 4, 1, 1).setNumberFormat('@');
      sheet.getRange(existing._rowNumber, 1, 1, USERS_HEADERS_.length).setValues([rowData]);
    } else {
      var nextRow = sheet.getLastRow() + 1;
      sheet.getRange(nextRow, 4, 1, 1).setNumberFormat('@');
      sheet.getRange(nextRow, 1, 1, USERS_HEADERS_.length).setValues([rowData]);
    }
  });

  return {
    ok: true,
    users: getUsersSafe_()
  };
}

function apiDeleteUser(idUsuario, currentUser) {
  var targetId = String(idUsuario || '').trim();
  if (!targetId) return { ok: false, error: 'ID de usuario inválido.' };
  if (currentUser && currentUser.idUsuario === targetId) {
    return { ok: false, error: 'No puedes eliminar tu propio usuario en sesión.' };
  }

  var users = getUsersRaw_();
  var target = users.find(function (u) { return u.idUsuario === targetId; });
  if (!target) return { ok: false, error: 'Usuario no encontrado.' };

  if (target.rol === 'ADMIN' && target.activo === 'SI') {
    var otherAdmins = users.filter(function (u) {
      return u.idUsuario !== targetId && u.rol === 'ADMIN' && u.activo === 'SI';
    });
    if (otherAdmins.length === 0) {
      return { ok: false, error: 'No puedes eliminar al último Administrador activo.' };
    }
  }

  withScriptLock_(function () {
    var sheet = ensureUsersSheet_();
    sheet.deleteRow(target._rowNumber);
  });

  return {
    ok: true,
    users: getUsersSafe_()
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    PUBLIC_ACTIONS: PUBLIC_ACTIONS,
    OPERATOR_ACTIONS: OPERATOR_ACTIONS,
    ADMIN_ONLY_ACTIONS: ADMIN_ONLY_ACTIONS,
    validatePinFormat: validatePinFormat,
    isActionAllowedForRole: isActionAllowedForRole
  };
}
