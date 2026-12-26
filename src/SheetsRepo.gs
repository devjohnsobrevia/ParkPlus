/**
 * ParkPlus — Repositorio dinámico de acceso a Google Sheets.
 * Garantiza LockService en escrituras y serialización segura sin objetos Date crudos.
 */

function generateShortId_() {
  return Utilities.getUuid().replace(/-/g, '').substring(0, 8);
}

function getSheet_(sheetName) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    throw new Error('No se encontró la hoja "' + sheetName + '" en el libro.');
  }
  return sheet;
}

/**
 * Parsea un valor de fecha desde Sheets (Date, "dd/MM/yyyy HH:mm:ss", "dd/MM/yyyy" o ISO).
 */
function parseSheetDate_(val) {
  if (!val && val !== 0) return null;
  if (val instanceof Date) {
    return isNaN(val.getTime()) ? null : val;
  }
  var s = String(val).trim();
  if (!s) return null;

  // dd/MM/yyyy HH:mm:ss o dd/MM/yyyy H:mm:ss
  var m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (m) {
    var dd = ('0' + m[1]).slice(-2);
    var mm = ('0' + m[2]).slice(-2);
    var yyyy = m[3];
    var hh = ('0' + (m[4] || '0')).slice(-2);
    var mi = ('0' + (m[5] || '0')).slice(-2);
    var ss = ('0' + (m[6] || '0')).slice(-2);
    // Interpretar en zona America/Santiago usando Utilities.parseDate si está disponible
    try {
      return Utilities.parseDate(
        yyyy + '-' + mm + '-' + dd + ' ' + hh + ':' + mi + ':' + ss,
        APP_CONFIG.TIMEZONE,
        'yyyy-MM-dd HH:mm:ss'
      );
    } catch (e) {
      return new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(mi), Number(ss));
    }
  }

  var parsed = new Date(s);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function formatDateTimeDisplay_(dateObj) {
  if (!dateObj) return '';
  var d = dateObj instanceof Date ? dateObj : parseSheetDate_(dateObj);
  if (!d) return String(dateObj || '');
  return Utilities.formatDate(d, APP_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm:ss');
}

function formatDateOnlyIso_(dateObj) {
  if (!dateObj) return '';
  var d = dateObj instanceof Date ? dateObj : parseSheetDate_(dateObj);
  if (!d) return '';
  return Utilities.formatDate(d, APP_CONFIG.TIMEZONE, 'yyyy-MM-dd');
}

function formatDateOnlyDisplay_(dateObj) {
  if (!dateObj) return '';
  var d = dateObj instanceof Date ? dateObj : parseSheetDate_(dateObj);
  if (!d) return String(dateObj || '');
  return Utilities.formatDate(d, APP_CONFIG.TIMEZONE, 'dd-MM-yyyy');
}

/**
 * Convierte un valor de hora de Sheets (Date 1899-12-30 o string) a "HH:mm:ss".
 */
function formatSheetTime_(val) {
  if (val === null || val === undefined || val === '') return '00:00:00';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '00:00:00';
    return Utilities.formatDate(val, APP_CONFIG.TIMEZONE, 'HH:mm:ss');
  }
  return normalizeTimeStr_(String(val));
}

function toSafeCellValue_(val) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    return val.toISOString();
  }
  return val;
}

/**
 * Lee una hoja como arreglo de objetos indexados por nombre de encabezado.
 * Filtra filas completamente vacías.
 */
function readSheetObjects_(sheetName) {
  var sheet = getSheet_(sheetName);
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0].map(function (h) {
    return String(h || '').trim();
  });

  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var rowArr = values[r];
    var isEmpty = true;
    for (var c = 0; c < headers.length; c++) {
      if (rowArr[c] !== '' && rowArr[c] !== null && rowArr[c] !== undefined) {
        isEmpty = false;
        break;
      }
    }
    if (isEmpty) continue;

    var obj = { _rowNumber: r + 1 };
    for (var c2 = 0; c2 < headers.length; c2++) {
      if (!headers[c2]) continue;
      obj[headers[c2]] = rowArr[c2];
    }
    rows.push(obj);
  }
  return rows;
}

function getSheetHeaders_(sheet) {
  var lastCol = sheet.getLastColumn();
  if (lastCol < 1) return [];
  return sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });
}

function withScriptLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function appendRowObject_(sheetName, obj) {
  return withScriptLock_(function () {
    var sheet = getSheet_(sheetName);
    var headers = getSheetHeaders_(sheet);
    var row = headers.map(function (h) {
      return obj[h] !== undefined && obj[h] !== null ? obj[h] : '';
    });
    sheet.appendRow(row);
    return sheet.getLastRow();
  });
}

function updateRowByKey_(sheetName, keyCol, keyVal, patchObj) {
  return withScriptLock_(function () {
    var sheet = getSheet_(sheetName);
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    if (lastRow < 2 || lastCol < 1) return false;

    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
      return String(h || '').trim();
    });
    var keyIdx = headers.indexOf(keyCol);
    if (keyIdx === -1) throw new Error('Columna clave "' + keyCol + '" no existe en ' + sheetName);

    var targetKey = String(keyVal);
    var data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    for (var i = 0; i < data.length; i++) {
      if (String(data[i][keyIdx]) === targetKey) {
        var rowNum = i + 2;
        var updated = data[i].slice();
        Object.keys(patchObj).forEach(function (colName) {
          var colIdx = headers.indexOf(colName);
          if (colIdx !== -1 && patchObj[colName] !== undefined) {
            updated[colIdx] = patchObj[colName];
          }
        });
        sheet.getRange(rowNum, 1, 1, lastCol).setValues([updated]);
        return true;
      }
    }
    return false;
  });
}

function deleteRowByKey_(sheetName, keyCol, keyVal) {
  return withScriptLock_(function () {
    var sheet = getSheet_(sheetName);
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    if (lastRow < 2 || lastCol < 1) return false;

    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
      return String(h || '').trim();
    });
    var keyIdx = headers.indexOf(keyCol);
    if (keyIdx === -1) return false;

    var targetKey = String(keyVal);
    var keys = sheet.getRange(2, keyIdx + 1, lastRow - 1, 1).getValues();
    for (var i = keys.length - 1; i >= 0; i--) {
      if (String(keys[i][0]) === targetKey) {
        sheet.deleteRow(i + 2);
        return true;
      }
    }
    return false;
  });
}

function deleteRowsByField_(sheetName, fieldCol, fieldVal) {
  return withScriptLock_(function () {
    var sheet = getSheet_(sheetName);
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    if (lastRow < 2 || lastCol < 1) return 0;

    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
      return String(h || '').trim();
    });
    var colIdx = headers.indexOf(fieldCol);
    if (colIdx === -1) return 0;

    var target = String(fieldVal);
    var vals = sheet.getRange(2, colIdx + 1, lastRow - 1, 1).getValues();
    var deleted = 0;
    for (var i = vals.length - 1; i >= 0; i--) {
      if (String(vals[i][0]) === target) {
        sheet.deleteRow(i + 2);
        deleted++;
      }
    }
    return deleted;
  });
}

// ============================================================
// Helpers de dominio (siempre devuelven objetos serializables)
// ============================================================

function getTarifas_() {
  var rows = readSheetObjects_(APP_CONFIG.SHEETS.TARIFAS);
  return rows
    .filter(function (r) { return String(r.ID_TARIFAS || '').trim() !== ''; })
    .map(function (r) {
      var hInicio = formatSheetTime_(r.HORA_INICIO);
      var hFin = formatSheetTime_(r.HORA_FIN);
      return {
        idTarifas: String(r.ID_TARIFAS).trim(),
        concepto: String(r.CONCEPTO || '').trim(),
        valor: Number(r.VALOR) || 0,
        horaInicio: hInicio,
        horaFin: hFin,
        horariosMostrar: hInicio + ' - ' + hFin
      };
    });
}

function getCobroMinimo_() {
  var rows = readSheetObjects_(APP_CONFIG.SHEETS.COBRO_MINIMO);
  var row = rows.find(function (r) { return String(r.ID_COBRO_MIN || '').trim() === '1'; }) || rows[0];
  if (!row) {
    return { id: '1', descripcion: 'COBRO MINIMO', estado: 'DESACTIVADO', valor: 300 };
  }
  return {
    id: String(row.ID_COBRO_MIN || '1').trim(),
    descripcion: String(row.DESCRIPCION || 'COBRO MINIMO').trim(),
    estado: String(row.ESTADO || 'DESACTIVADO').toUpperCase().trim() === 'ACTIVADO' ? 'ACTIVADO' : 'DESACTIVADO',
    valor: Number(row.VALOR) || 300
  };
}

function getCobroHorario_() {
  var rows = readSheetObjects_(APP_CONFIG.SHEETS.COBRO_HORARIO);
  var row = rows.find(function (r) { return String(r.ID_HORARIO || '').trim() === '1'; }) || rows[0];
  if (!row) {
    return { id: '1', descripcion: 'COBRO HORARIO 1', estado: 'DESACTIVADO' };
  }
  return {
    id: String(row.ID_HORARIO || '1').trim(),
    descripcion: String(row.DESCRIPCION || 'COBRO HORARIO 1').trim(),
    estado: String(row.ESTADO || 'DESACTIVADO').toUpperCase().trim() === 'ACTIVADO' ? 'ACTIVADO' : 'DESACTIVADO'
  };
}

function getProductos_() {
  var rows = readSheetObjects_(APP_CONFIG.SHEETS.PRODUCTOS);
  return rows
    .filter(function (r) {
      return String(r.ID_PRODUCTO || '').trim() !== '' && String(r.NOMBRE_PRODUCTO || '').trim() !== '';
    })
    .map(function (r) {
      return {
        idProducto: String(r.ID_PRODUCTO).trim(),
        nombre: String(r.NOMBRE_PRODUCTO || '').trim(),
        precio: Number(r.PRECIO) || 0,
        imagen: String(r.IMAGEN || '').trim()
      };
    });
}

function getVentasExtrasMap_(productsById) {
  var rows = readSheetObjects_(APP_CONFIG.SHEETS.VENTAS_EXTRAS);
  var map = {};
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var idVenta = String(r.ID_VENTA || '').trim();
    var idReg = String(r.ID_REGISTRO || '').trim();
    if (!idVenta || !idReg) continue;
    var prodId = String(r.PRODUCTO || '').trim();
    var prod = productsById ? productsById[prodId] : null;
    var qty = Number(r.CANTIDAD) || 1;
    var unitPrice = prod ? Number(prod.precio) || 0 : 0;
    var subtotal = Number(r.SUBTOTAL);
    if (!isFinite(subtotal) || subtotal === 0) {
      subtotal = unitPrice * qty;
    }
    if (!map[idReg]) map[idReg] = [];
    map[idReg].push({
      idVenta: idVenta,
      idRegistro: idReg,
      idProducto: prodId,
      nombreProducto: prod ? prod.nombre : prodId,
      precioUnitario: unitPrice || (qty > 0 ? Math.round(subtotal / qty) : 0),
      cantidad: qty,
      subtotal: Math.round(subtotal)
    });
  }
  return map;
}

function serializeRegistroRow_(r, cartItems, feeCalc) {
  var entryDate = parseSheetDate_(r.FECHA_HORA_INGRESO);
  var exitDate = parseSheetDate_(r.FECHA_HORA_SALIDA);
  var totalProductos = (cartItems || []).reduce(function (sum, it) {
    return sum + (Number(it.subtotal) || 0);
  }, 0);
  var rawPhone = String(r.PHONE || '').trim();
  var displayPhone = rawPhone ? formatChileanPhone(rawPhone) : '';
  var waDigits = displayPhone ? displayPhone.replace(/\D/g, '') : '';

  return {
    idRegistro: String(r.ID_REGISTRO || '').trim(),
    patente: cleanPlate(r.PATENTE || r.PATENTE_RAW || ''),
    patenteRaw: String(r.PATENTE_RAW || r.PATENTE || '').trim(),
    fechaIngresoIso: entryDate ? entryDate.toISOString() : '',
    fechaIngresoDisplay: entryDate ? formatDateTimeDisplay_(entryDate) : String(r.FECHA_HORA_INGRESO || ''),
    fechaIngresoDateKey: entryDate ? formatDateOnlyIso_(entryDate) : '',
    fechaSalidaIso: exitDate ? exitDate.toISOString() : '',
    fechaSalidaDisplay: exitDate ? formatDateTimeDisplay_(exitDate) : String(r.FECHA_HORA_SALIDA || ''),
    estado: String(r.ESTADO || 'ACTIVO').toUpperCase().trim(),
    totalPagar: Number(r.TOTAL_PAGAR) || 0,
    urlQr: String(r.URL_QR || ('https://quickchart.io/qr?text=' + encodeURIComponent(String(r.ID_REGISTRO || '')) + '&size=200')),
    idCliente: String(r.ID_CLIENTE || '').trim(),
    tipoVehiculo: String(r.TIPO_VEHICULO || 'AUTO').toUpperCase().trim(),
    idGeneraTicket: String(r.ID_GENERA_TICKET || '').trim(),
    ticketPdf: String(r.TICKET_PDF || '').trim(),
    phone: displayPhone,
    phoneDigits: waDigits,
    registroPhone: String(r.REGISTRO_PHONE || '').trim(),
    fotoPatente: String(r.FOTO_PATENTE || '').trim(),
    cupon: String(r.CUPON || 'NINGUNO').toUpperCase().trim() || 'NINGUNO',
    cart: cartItems || [],
    totalProductos: Math.round(totalProductos),
    totalEnVivo: feeCalc ? feeCalc.totalParking : 0,
    minutosEnVivo: feeCalc ? feeCalc.minutos : 0,
    valorMinutoFinal: feeCalc ? feeCalc.valorMinuto : 0,
    reglaAplicada: feeCalc ? feeCalc.reglaAplicada : '',
    cuponAplicado: feeCalc ? !!feeCalc.cuponAplicado : false,
    cuponInvalidoHorario: feeCalc ? !!feeCalc.cuponInvalidoHorario : false
  };
}

function getVehicleById_(idRegistro) {
  var target = String(idRegistro || '').trim();
  if (!target) return null;
  var rows = readSheetObjects_(APP_CONFIG.SHEETS.REGISTRO);
  var found = rows.find(function (r) { return String(r.ID_REGISTRO || '').trim() === target; });
  if (!found) return null;

  var products = getProductos_();
  var productsById = {};
  products.forEach(function (p) { productsById[p.idProducto] = p; });
  var cartMap = getVentasExtrasMap_(productsById);
  var cart = cartMap[target] || [];
  var entryDate = parseSheetDate_(found.FECHA_HORA_INGRESO);
  var exitDate = found.ESTADO === 'FINALIZADO' && found.FECHA_HORA_SALIDA
    ? parseSheetDate_(found.FECHA_HORA_SALIDA)
    : new Date();

  var fee = entryDate
    ? calculateParkingFee({
        entryDate: entryDate,
        exitDate: exitDate || new Date(),
        cupon: found.CUPON,
        tarifas: getTarifas_(),
        cobroMinimo: getCobroMinimo_(),
        cobroHorario: getCobroHorario_(),
        timeZone: APP_CONFIG.TIMEZONE
      })
    : null;

  return serializeRegistroRow_(found, cart, fee);
}

/**
 * Busca el teléfono conocido de una patente en el historial y luego en 200_CLIENTES.
 */
function lookupPhoneByPlate_(patente) {
  var cleaned = cleanPlate(patente);
  if (!cleaned) return '';

  var registros = readSheetObjects_(APP_CONFIG.SHEETS.REGISTRO);
  for (var i = registros.length - 1; i >= 0; i--) {
    var r = registros[i];
    if (cleanPlate(r.PATENTE || r.PATENTE_RAW) === cleaned) {
      var ph = String(r.PHONE || r.REGISTRO_PHONE || '').trim();
      if (ph) return formatChileanPhone(ph);
    }
  }

  var clientes = readSheetObjects_(APP_CONFIG.SHEETS.CLIENTES);
  for (var j = 0; j < clientes.length; j++) {
    if (cleanPlate(clientes[j].ID_CLIENTE) === cleaned) {
      var fono = String(clientes[j].FONO || '').trim();
      if (fono) return formatChileanPhone(fono);
    }
  }
  return '';
}

function upsertCliente_(patente, phoneFormatted) {
  var cleaned = cleanPlate(patente);
  if (!cleaned || !phoneFormatted) return;
  var raw8 = extractPhone8Digits(phoneFormatted);
  var storePhone = raw8.length === 8 ? ('9' + raw8) : phoneFormatted.replace(/\D/g, '');

  var clientes = readSheetObjects_(APP_CONFIG.SHEETS.CLIENTES);
  var exists = clientes.find(function (c) { return cleanPlate(c.ID_CLIENTE) === cleaned; });
  if (exists) {
    if (String(exists.FONO || '').trim() !== storePhone) {
      updateRowByKey_(APP_CONFIG.SHEETS.CLIENTES, 'ID_CLIENTE', exists.ID_CLIENTE, { FONO: storePhone });
    }
  } else {
    appendRowObject_(APP_CONFIG.SHEETS.CLIENTES, {
      ID_CLIENTE: cleaned,
      NOMBRE_CLIENTE: '',
      FONO: storePhone,
      ID_DESCUENTO: 'NO'
    });
  }
}
