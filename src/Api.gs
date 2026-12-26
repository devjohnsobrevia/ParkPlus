/**
 * ParkPlus — Controlador Web App, API JSON (CORS-free para PWA) y dispatcher autenticado con RBAC.
 */

var API_DISPATCH_MAP_ = {
  apiLoginWithPin: apiLoginWithPin,
  apiCheckSession: apiCheckSession,
  apiGetBootstrap: apiGetBootstrap,
  apiRecognizePlate: apiRecognizePlate,
  apiLookupPlatePhone: apiLookupPlatePhone,
  apiRegisterEntry: apiRegisterEntry,
  apiAddOrUpdateCartItem: apiAddOrUpdateCartItem,
  apiRemoveCartItem: apiRemoveCartItem,
  apiUpdateVehicleCoupon: apiUpdateVehicleCoupon,
  apiUpdateVehicleInfo: apiUpdateVehicleInfo,
  apiCheckoutVehicle: apiCheckoutVehicle,
  apiDeleteVehicle: apiDeleteVehicle,
  apiSaveEntryTicketPdf: apiSaveEntryTicketPdf,
  apiSaveTarifa: apiSaveTarifa,
  apiDeleteTarifa: apiDeleteTarifa,
  apiSaveCobroMinimo: apiSaveCobroMinimo,
  apiSaveCobroHorario: apiSaveCobroHorario,
  apiSaveProducto: apiSaveProducto,
  apiDeleteProducto: apiDeleteProducto,
  apiSaveSettings: apiSaveSettings,
  apiGetDailyReport: apiGetDailyReport,
  apiCreateDailyReportPdf: apiCreateDailyReportPdf,
  apiSendDailyReportEmail: apiSendDailyReportEmail,
  apiGetUsers: apiGetUsers,
  apiSaveUser: apiSaveUser,
  apiDeleteUser: apiDeleteUser
};

function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Dispatcher central unificado usado por doPost, doGet?action=... y google.script.run.
 * Valida token HMAC y permisos por rol en servidor antes de ejecutar cualquier endpoint protegido.
 */
function apiDispatch(action, args, token) {
  try {
    var act = String(action || '').trim();
    var safeArgs = Array.isArray(args) ? args : [];

    if (!act) {
      return { ok: false, error: 'Falta el campo "action".' };
    }

    if (act === 'ping') {
      return {
        ok: true,
        service: 'ParkPlus API',
        version: '3.0',
        authRequired: true,
        serverNowIso: new Date().toISOString()
      };
    }

    if (!API_DISPATCH_MAP_[act]) {
      return { ok: false, error: 'Acción API no permitida: ' + act };
    }

    // Endpoints públicos de autenticación
    if (act === 'apiLoginWithPin') {
      var loginRes = apiLoginWithPin(safeArgs[0]);
      return { ok: true, data: loginRes };
    }
    if (act === 'apiCheckSession') {
      var checkRes = apiCheckSession(safeArgs[0] !== undefined ? safeArgs[0] : token);
      return { ok: true, data: checkRes };
    }

    // Endpoints protegidos: verificar sesión y rol
    var user = verifyAuthToken_(token);
    if (!user) {
      return {
        ok: false,
        authRequired: true,
        error: 'Sesión requerida o expirada. Ingresa tu PIN.'
      };
    }

    if (!isActionAllowedForRole(act, user.rol)) {
      return {
        ok: false,
        forbidden: true,
        error: 'Permiso denegado: esta acción requiere rol Administrador.'
      };
    }

    var result;
    if (act === 'apiGetBootstrap') {
      var opts = (safeArgs[0] && typeof safeArgs[0] === 'object') ? safeArgs[0] : {};
      result = apiGetBootstrap({ skipLogos: !!opts.skipLogos, user: user });
    } else if (act === 'apiDeleteUser') {
      result = apiDeleteUser(safeArgs[0], user);
    } else {
      result = API_DISPATCH_MAP_[act].apply(null, safeArgs);
    }

    return { ok: true, data: result };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

function doGet(e) {
  if (e && e.parameter && e.parameter.action) {
    var action = String(e.parameter.action).trim();
    var args = [];
    if (e.parameter.args) {
      try { args = JSON.parse(e.parameter.args); } catch (parseErr) { args = []; }
    }
    var token = e.parameter.token || '';
    return jsonResponse_(apiDispatch(action, args, token));
  }

  var template = HtmlService.createTemplateFromFile('Index');
  return template
    .evaluate()
    .setTitle('ParkPlus — Estacionamiento')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var body = JSON.parse(raw);
    return jsonResponse_(apiDispatch(body.action, body.args, body.token));
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Carga inicial completa para la app móvil.
 * @param {{skipLogos?: boolean, user?: Object}=} opts
 */
function apiGetBootstrap(opts) {
  var options = opts || {};
  var user = options.user || null;
  var now = new Date();
  var tarifas = getTarifas_();
  var cobroMinimo = getCobroMinimo_();
  var cobroHorario = getCobroHorario_();
  var products = getProductos_();
  var productsById = {};
  products.forEach(function (p) { productsById[p.idProducto] = p; });
  var cartMap = getVentasExtrasMap_(productsById);

  var registros = readSheetObjects_(APP_CONFIG.SHEETS.REGISTRO);
  var activeVehicles = [];
  var finishedVehicles = [];

  for (var i = 0; i < registros.length; i++) {
    var r = registros[i];
    var idReg = String(r.ID_REGISTRO || '').trim();
    if (!idReg) continue;
    var estado = String(r.ESTADO || 'ACTIVO').toUpperCase().trim();
    var entryDate = parseSheetDate_(r.FECHA_HORA_INGRESO);
    var cart = cartMap[idReg] || [];

    if (estado === 'ACTIVO') {
      var fee = entryDate
        ? calculateParkingFee({
            entryDate: entryDate,
            exitDate: now,
            cupon: r.CUPON,
            tarifas: tarifas,
            cobroMinimo: cobroMinimo,
            cobroHorario: cobroHorario,
            timeZone: APP_CONFIG.TIMEZONE
          })
        : null;
      activeVehicles.push(serializeRegistroRow_(r, cart, fee));
    } else {
      finishedVehicles.push(serializeRegistroRow_(r, cart, null));
    }
  }

  activeVehicles.sort(function (a, b) {
    return (b.fechaIngresoIso || '').localeCompare(a.fechaIngresoIso || '');
  });
  finishedVehicles.sort(function (a, b) {
    return (b.fechaSalidaIso || b.fechaIngresoIso || '').localeCompare(a.fechaSalidaIso || a.fechaIngresoIso || '');
  });

  var logos = options.skipLogos
    ? { color: '', bw: '' }
    : {
        color: getCachedDriveImageDataUri_(APP_CONFIG.DRIVE_IDS.LOGO_COLOR, 'pp_logo_color'),
        bw: getCachedDriveImageDataUri_(APP_CONFIG.DRIVE_IDS.LOGO_BW, 'pp_logo_bw')
      };

  return {
    currentUser: user,
    users: (user && user.rol === 'ADMIN') ? getUsersSafe_() : [],
    logos: logos,
    settings: getAppSettings(),
    activeVehicles: activeVehicles,
    recentFinished: finishedVehicles.slice(0, 25),
    products: products,
    tarifas: tarifas,
    cobroMinimo: cobroMinimo,
    cobroHorario: cobroHorario,
    serverNowIso: now.toISOString(),
    todayDateKey: Utilities.formatDate(now, APP_CONFIG.TIMEZONE, 'yyyy-MM-dd')
  };
}

/**
 * OCR de patente con Google Drive API v3 + autocompletado de teléfono.
 */
function apiRecognizePlate(base64Image, mimeType, tipoVehiculo) {
  return recognizePlateWithDriveOcr(base64Image, mimeType, tipoVehiculo);
}

/**
 * Busca teléfono registrado previamente para una patente.
 */
function apiLookupPlatePhone(patente) {
  var cleaned = cleanPlate(patente);
  var phone = lookupPhoneByPlate_(cleaned);
  return { patente: cleaned, phone: phone };
}

/**
 * Registra un nuevo ingreso de vehículo en 100_REGISTRO_ESTACIONAMIENTO.
 */
function apiRegisterEntry(payload) {
  var p = payload || {};
  var tipo = String(p.tipoVehiculo || 'AUTO').toUpperCase().trim();
  if (tipo !== 'MOTO' && tipo !== 'CAMIONETA') tipo = 'AUTO';

  var rawPlateInput = String(p.patente || p.patenteRaw || '').trim();
  var validation = validateChileanPlate(rawPlateInput, tipo);
  if (!validation.valid) {
    return { ok: false, error: validation.error };
  }
  var patente = validation.cleaned;

  // Verificar que la patente no tenga un ingreso ACTIVO duplicado
  var registros = readSheetObjects_(APP_CONFIG.SHEETS.REGISTRO);
  var dup = registros.find(function (r) {
    return String(r.ESTADO || '').toUpperCase().trim() === 'ACTIVO' &&
      cleanPlate(r.PATENTE || r.PATENTE_RAW) === patente;
  });
  if (dup) {
    return { ok: false, error: 'Esta patente ya se encuentra con un ingreso ACTIVO en el estacionamiento.' };
  }

  var now = new Date();
  var cupon = String(p.cupon || 'NINGUNO').toUpperCase().trim();
  if (['NINGUNO', 'PP20', 'PP22', 'PP24'].indexOf(cupon) === -1) cupon = 'NINGUNO';
  if (cupon !== 'NINGUNO' && !isCouponWindowValid(now, APP_CONFIG.TIMEZONE)) {
    return { ok: false, error: 'Cupón no disponible: Válido solo de lunes a viernes entre 15:00 y 19:00 hrs.' };
  }

  var idRegistro = generateShortId_();
  var phoneInput = String(p.phone || '').trim();
  var phone8 = extractPhone8Digits(phoneInput);
  var phoneFormatted = phoneInput ? formatChileanPhone(phoneInput) : lookupPhoneByPlate_(patente);
  var registroPhoneVal = phone8 || (phoneFormatted ? extractPhone8Digits(phoneFormatted) : '');

  // Guardar foto en Drive si fue adjuntada
  var fotoRef = '';
  if (p.fotoBase64) {
    fotoRef = savePlatePhotoToDrive_(p.fotoBase64, p.fotoMimeType || 'image/jpeg', idRegistro, patente);
  }

  var entryStr = Utilities.formatDate(now, APP_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm:ss');
  var qrUrl = 'https://quickchart.io/qr?text=' + idRegistro + '&size=200';
  var touchId = generateShortId_();

  appendRowObject_(APP_CONFIG.SHEETS.REGISTRO, {
    ID_REGISTRO: idRegistro,
    PATENTE: patente,
    FECHA_HORA_INGRESO: entryStr,
    FECHA_HORA_SALIDA: '',
    ESTADO: 'ACTIVO',
    TOTAL_PAGAR: '',
    URL_QR: qrUrl,
    ID_CLIENTE: '',
    TIPO_VEHICULO: tipo,
    ID_GENERA_TICKET: '',
    TICKET_PDF: '',
    TOUCH: touchId,
    ULTIMA_INTERACCION: entryStr,
    PHONE: phoneFormatted ? phoneFormatted.replace(/\s+/g, ' ') : '',
    FOTO_PATENTE: fotoRef,
    PATENTE_RAW: rawPlateInput || patente,
    CUPON: cupon,
    REGISTRO_PHONE: registroPhoneVal
  });

  if (phoneFormatted) {
    try {
      upsertCliente_(patente, phoneFormatted);
    } catch (e) {
      console.error('No se pudo actualizar 200_CLIENTES:', e);
    }
  }

  var created = getVehicleById_(idRegistro);
  return { ok: true, vehicle: created };
}

/**
 * Agrega, suma o resta un producto en el carrito (500_VENTAS_EXTRAS) de un registro.
 */
function apiAddOrUpdateCartItem(idRegistro, idProducto, deltaQty) {
  var regId = String(idRegistro || '').trim();
  var prodId = String(idProducto || '').trim();
  var delta = Number(deltaQty);
  if (!regId || !prodId || !isFinite(delta) || delta === 0) {
    return { ok: false, error: 'Datos inválidos para el carrito.' };
  }

  var vehicle = getVehicleById_(regId);
  if (!vehicle) return { ok: false, error: 'Registro no encontrado.' };
  if (vehicle.estado !== 'ACTIVO') return { ok: false, error: 'No se pueden modificar productos de un registro finalizado.' };

  var products = getProductos_();
  var product = products.find(function (p) { return p.idProducto === prodId; });
  if (!product) return { ok: false, error: 'Producto no encontrado.' };

  var rows = readSheetObjects_(APP_CONFIG.SHEETS.VENTAS_EXTRAS);
  var existing = rows.find(function (r) {
    return String(r.ID_REGISTRO || '').trim() === regId &&
      String(r.PRODUCTO || '').trim() === prodId;
  });

  if (existing) {
    var nextQty = (Number(existing.CANTIDAD) || 0) + delta;
    if (nextQty <= 0) {
      deleteRowByKey_(APP_CONFIG.SHEETS.VENTAS_EXTRAS, 'ID_VENTA', existing.ID_VENTA);
    } else {
      updateRowByKey_(APP_CONFIG.SHEETS.VENTAS_EXTRAS, 'ID_VENTA', existing.ID_VENTA, {
        CANTIDAD: nextQty,
        SUBTOTAL: Math.round(nextQty * product.precio)
      });
    }
  } else if (delta > 0) {
    appendRowObject_(APP_CONFIG.SHEETS.VENTAS_EXTRAS, {
      ID_VENTA: generateShortId_(),
      ID_REGISTRO: regId,
      PRODUCTO: prodId,
      CANTIDAD: delta,
      SUBTOTAL: Math.round(delta * product.precio)
    });
  }

  var nowStr = Utilities.formatDate(new Date(), APP_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm:ss');
  updateRowByKey_(APP_CONFIG.SHEETS.REGISTRO, 'ID_REGISTRO', regId, {
    TOUCH: generateShortId_(),
    ULTIMA_INTERACCION: nowStr
  });

  return { ok: true, vehicle: getVehicleById_(regId) };
}

function apiRemoveCartItem(idVenta, idRegistro) {
  var ventaId = String(idVenta || '').trim();
  if (!ventaId) return { ok: false, error: 'ID de ítem inválido.' };
  deleteRowByKey_(APP_CONFIG.SHEETS.VENTAS_EXTRAS, 'ID_VENTA', ventaId);

  if (idRegistro) {
    var nowStr = Utilities.formatDate(new Date(), APP_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm:ss');
    updateRowByKey_(APP_CONFIG.SHEETS.REGISTRO, 'ID_REGISTRO', idRegistro, {
      TOUCH: generateShortId_(),
      ULTIMA_INTERACCION: nowStr
    });
  }
  return { ok: true, vehicle: idRegistro ? getVehicleById_(idRegistro) : null };
}

/**
 * Actualiza el cupón de un registro activo validando ventana horaria.
 */
function apiUpdateVehicleCoupon(idRegistro, cupon) {
  var regId = String(idRegistro || '').trim();
  var code = String(cupon || 'NINGUNO').toUpperCase().trim();
  if (['NINGUNO', 'PP20', 'PP22', 'PP24'].indexOf(code) === -1) code = 'NINGUNO';

  var rows = readSheetObjects_(APP_CONFIG.SHEETS.REGISTRO);
  var found = rows.find(function (r) { return String(r.ID_REGISTRO || '').trim() === regId; });
  if (!found) return { ok: false, error: 'Registro no encontrado.' };

  var entryDate = parseSheetDate_(found.FECHA_HORA_INGRESO);
  if (code !== 'NINGUNO' && (!entryDate || !isCouponWindowValid(entryDate, APP_CONFIG.TIMEZONE))) {
    return { ok: false, error: 'Cupón no disponible: Válido solo de lunes a viernes entre 15:00 y 19:00 hrs.' };
  }

  var nowStr = Utilities.formatDate(new Date(), APP_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm:ss');
  updateRowByKey_(APP_CONFIG.SHEETS.REGISTRO, 'ID_REGISTRO', regId, {
    CUPON: code,
    TOUCH: generateShortId_(),
    ULTIMA_INTERACCION: nowStr
  });

  return { ok: true, vehicle: getVehicleById_(regId) };
}

/**
 * Actualiza patente, tipo de vehículo o teléfono de un registro.
 */
function apiUpdateVehicleInfo(idRegistro, patch) {
  var regId = String(idRegistro || '').trim();
  var p = patch || {};
  var vehicle = getVehicleById_(regId);
  if (!vehicle) return { ok: false, error: 'Registro no encontrado.' };

  var updates = {};
  var tipo = p.tipoVehiculo ? String(p.tipoVehiculo).toUpperCase().trim() : vehicle.tipoVehiculo;
  if (p.tipoVehiculo) updates.TIPO_VEHICULO = tipo;

  if (p.patente !== undefined) {
    var val = validateChileanPlate(p.patente, tipo);
    if (!val.valid) return { ok: false, error: val.error };
    updates.PATENTE = val.cleaned;
    updates.PATENTE_RAW = String(p.patente).trim();
  }

  if (p.phone !== undefined) {
    var rawPhone = String(p.phone || '').trim();
    updates.PHONE = rawPhone ? formatChileanPhone(rawPhone) : '';
    updates.REGISTRO_PHONE = rawPhone ? extractPhone8Digits(rawPhone) : '';
    if (updates.PHONE) {
      try {
        upsertCliente_(updates.PATENTE || vehicle.patente, updates.PHONE);
      } catch (e) {}
    }
  }

  updates.TOUCH = generateShortId_();
  updates.ULTIMA_INTERACCION = Utilities.formatDate(new Date(), APP_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm:ss');

  updateRowByKey_(APP_CONFIG.SHEETS.REGISTRO, 'ID_REGISTRO', regId, updates);
  return { ok: true, vehicle: getVehicleById_(regId) };
}

/**
 * Finaliza el cobro de un vehículo activo calculando el total autoritativo en servidor.
 */
function apiCheckoutVehicle(idRegistro, payload) {
  var regId = String(idRegistro || '').trim();
  var p = payload || {};
  var rows = readSheetObjects_(APP_CONFIG.SHEETS.REGISTRO);
  var found = rows.find(function (r) { return String(r.ID_REGISTRO || '').trim() === regId; });
  if (!found) return { ok: false, error: 'Registro no encontrado.' };
  if (String(found.ESTADO || '').toUpperCase().trim() === 'FINALIZADO') {
    return { ok: false, error: 'Este vehículo ya fue cobrado y finalizado.' };
  }

  var cupon = p.cupon !== undefined ? String(p.cupon || 'NINGUNO').toUpperCase().trim() : String(found.CUPON || 'NINGUNO').toUpperCase().trim();
  if (['NINGUNO', 'PP20', 'PP22', 'PP24'].indexOf(cupon) === -1) cupon = 'NINGUNO';

  var entryDate = parseSheetDate_(found.FECHA_HORA_INGRESO);
  if (!entryDate) return { ok: false, error: 'Fecha de ingreso inválida en el registro.' };
  var now = new Date();

  if (cupon !== 'NINGUNO' && !isCouponWindowValid(entryDate, APP_CONFIG.TIMEZONE)) {
    cupon = 'NINGUNO';
  }

  var fee = calculateParkingFee({
    entryDate: entryDate,
    exitDate: now,
    cupon: cupon,
    tarifas: getTarifas_(),
    cobroMinimo: getCobroMinimo_(),
    cobroHorario: getCobroHorario_(),
    timeZone: APP_CONFIG.TIMEZONE
  });

  var products = getProductos_();
  var productsById = {};
  products.forEach(function (pr) { productsById[pr.idProducto] = pr; });
  var cartMap = getVentasExtrasMap_(productsById);
  var cart = cartMap[regId] || [];
  var totalProductos = cart.reduce(function (sum, it) { return sum + (Number(it.subtotal) || 0); }, 0);
  var grandTotal = Math.round(fee.totalParking + totalProductos);

  var nowStr = Utilities.formatDate(now, APP_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm:ss');
  updateRowByKey_(APP_CONFIG.SHEETS.REGISTRO, 'ID_REGISTRO', regId, {
    ESTADO: 'FINALIZADO',
    FECHA_HORA_SALIDA: nowStr,
    CUPON: cupon,
    TOTAL_PAGAR: grandTotal,
    TOUCH: generateShortId_(),
    ULTIMA_INTERACCION: nowStr
  });

  var finalized = getVehicleById_(regId);
  finalized.totalParkingCobrado = fee.totalParking;
  finalized.minutosCobrado = fee.minutos;
  finalized.reglaAplicada = fee.reglaAplicada;
  finalized.cuponAplicado = fee.cuponAplicado;

  return { ok: true, receipt: finalized };
}

function apiDeleteVehicle(idRegistro) {
  var regId = String(idRegistro || '').trim();
  if (!regId) return { ok: false, error: 'ID inválido.' };
  deleteRowsByField_(APP_CONFIG.SHEETS.VENTAS_EXTRAS, 'ID_REGISTRO', regId);
  var deleted = deleteRowByKey_(APP_CONFIG.SHEETS.REGISTRO, 'ID_REGISTRO', regId);
  return { ok: deleted, error: deleted ? '' : 'Registro no encontrado.' };
}

function apiSaveEntryTicketPdf(idRegistro) {
  try {
    return generateEntryTicketPdf(idRegistro);
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

// ============================================================
// Administración: Tarifas, Cobro Mínimo, Horario, Productos, Ajustes
// ============================================================

function apiSaveTarifa(tarifa) {
  var t = tarifa || {};
  var concepto = String(t.concepto || '').trim();
  var valor = Number(t.valor);
  if (!concepto || !isFinite(valor) || valor < 0) {
    return { ok: false, error: 'Ingrese un concepto y valor válidos.' };
  }
  var hInicio = normalizeTimeStr_(t.horaInicio || '00:00:00');
  var hFin = normalizeTimeStr_(t.horaFin || '23:59:59');
  var id = String(t.idTarifas || '').trim();

  if (id) {
    var updated = updateRowByKey_(APP_CONFIG.SHEETS.TARIFAS, 'ID_TARIFAS', id, {
      CONCEPTO: concepto,
      VALOR: valor,
      HORA_INICIO: hInicio,
      HORA_FIN: hFin
    });
    if (!updated) {
      return { ok: false, error: 'No se encontró la tarifa a actualizar.' };
    }
  } else {
    appendRowObject_(APP_CONFIG.SHEETS.TARIFAS, {
      ID_TARIFAS: generateShortId_(),
      CONCEPTO: concepto,
      VALOR: valor,
      HORA_INICIO: hInicio,
      HORA_FIN: hFin
    });
  }
  return { ok: true, tarifas: getTarifas_() };
}

function apiDeleteTarifa(idTarifas) {
  var id = String(idTarifas || '').trim();
  if (id === '1') {
    return { ok: false, error: 'No se puede eliminar la tarifa Plana principal (ID 1).' };
  }
  deleteRowByKey_(APP_CONFIG.SHEETS.TARIFAS, 'ID_TARIFAS', id);
  return { ok: true, tarifas: getTarifas_() };
}

function apiSaveCobroMinimo(estado, valor) {
  var st = String(estado || '').toUpperCase().trim() === 'ACTIVADO' ? 'ACTIVADO' : 'DESACTIVADO';
  var val = Number(valor);
  if (!isFinite(val) || val < 0) val = 0;

  var updated = updateRowByKey_(APP_CONFIG.SHEETS.COBRO_MINIMO, 'ID_COBRO_MIN', '1', {
    ESTADO: st,
    VALOR: val
  });
  if (!updated) {
    appendRowObject_(APP_CONFIG.SHEETS.COBRO_MINIMO, {
      ID_COBRO_MIN: '1',
      DESCRIPCION: 'COBRO MINIMO $' + val,
      ESTADO: st,
      VALOR: val
    });
  }
  return { ok: true, cobroMinimo: getCobroMinimo_() };
}

function apiSaveCobroHorario(estado) {
  var st = String(estado || '').toUpperCase().trim() === 'ACTIVADO' ? 'ACTIVADO' : 'DESACTIVADO';
  var updated = updateRowByKey_(APP_CONFIG.SHEETS.COBRO_HORARIO, 'ID_HORARIO', '1', {
    ESTADO: st
  });
  if (!updated) {
    appendRowObject_(APP_CONFIG.SHEETS.COBRO_HORARIO, {
      ID_HORARIO: '1',
      DESCRIPCION: 'COBRO HORARIO 1',
      ESTADO: st
    });
  }
  return { ok: true, cobroHorario: getCobroHorario_() };
}

function apiSaveProducto(prod) {
  var p = prod || {};
  var nombre = String(p.nombre || '').trim();
  var precio = Number(p.precio);
  if (!nombre || !isFinite(precio) || precio < 0) {
    return { ok: false, error: 'Ingrese un nombre y precio válidos.' };
  }
  var id = String(p.idProducto || '').trim();
  if (id) {
    var updated = updateRowByKey_(APP_CONFIG.SHEETS.PRODUCTOS, 'ID_PRODUCTO', id, {
      NOMBRE_PRODUCTO: nombre,
      PRECIO: Math.round(precio)
    });
    if (!updated) return { ok: false, error: 'No se encontró el producto.' };
  } else {
    appendRowObject_(APP_CONFIG.SHEETS.PRODUCTOS, {
      ID_PRODUCTO: generateShortId_(),
      NOMBRE_PRODUCTO: nombre,
      PRECIO: Math.round(precio),
      IMAGEN: ''
    });
  }
  return { ok: true, products: getProductos_() };
}

function apiDeleteProducto(idProducto) {
  deleteRowByKey_(APP_CONFIG.SHEETS.PRODUCTOS, 'ID_PRODUCTO', String(idProducto || '').trim());
  return { ok: true, products: getProductos_() };
}

function apiSaveSettings(settings) {
  return { ok: true, settings: saveAppSettings(settings) };
}

// ============================================================
// Informes Diarios
// ============================================================

function apiGetDailyReport(dateStr) {
  try {
    return { ok: true, reportData: buildDailyReportData(dateStr) };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

function apiCreateDailyReportPdf(dateStr) {
  try {
    return createDailyReportPdf(dateStr);
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

function apiSendDailyReportEmail(dateStr, email) {
  try {
    return sendDailyReportEmail(dateStr, email);
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}
