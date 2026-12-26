/**
 * ParkPlus — Generación de Tickets PDF, Informes Diarios y envío por correo.
 */

function formatClp_(amount) {
  var n = Math.round(Number(amount) || 0);
  return '$' + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function escapeHtml_(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getReportsFolder_() {
  var folderName = 'INFORMES_DIARIOS';
  try {
    var parent = DriveApp.getFolderById(APP_CONFIG.DRIVE_IDS.TICKETS_FOLDER);
    var iter = parent.getFoldersByName(folderName);
    if (iter.hasNext()) return iter.next();
    return parent.createFolder(folderName);
  } catch (err) {
    var rootIter = DriveApp.getFoldersByName('ParkPlus_Informes');
    if (rootIter.hasNext()) return rootIter.next();
    return DriveApp.createFolder('ParkPlus_Informes');
  }
}

/**
 * Genera el Ticket de Ingreso en PDF (replicando formato térmico Ticket_BWXY51.pdf)
 * y lo guarda en la carpeta TICKETS de Google Drive.
 */
function generateEntryTicketPdf(idRegistro) {
  var vehicle = getVehicleById_(idRegistro);
  if (!vehicle) {
    throw new Error('Registro no encontrado: ' + idRegistro);
  }

  var settings = getAppSettings();
  var logoBw = getCachedDriveImageDataUri_(APP_CONFIG.DRIVE_IDS.LOGO_BW, 'pp_logo_bw');
  var qrUrl = 'https://quickchart.io/qr?text=' + encodeURIComponent(vehicle.idRegistro) + '&size=260';

  var widthPt = settings.ticketWidthMm === '80' ? '226pt' : '164pt';
  var html = '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<style>' +
    '@page { margin: 8pt; size: ' + widthPt + ' auto; }' +
    'body { font-family: Arial, Helvetica, sans-serif; color: #000; text-align: center; margin: 0; padding: 6pt; font-size: 9pt; }' +
    '.sep { border-top: 1.5pt dashed #000; margin: 6pt 0; }' +
    '.logo { width: 58pt; height: 58pt; margin: 4pt auto; display: block; }' +
    '.title { font-weight: bold; font-size: 10pt; margin: 4pt 0; }' +
    '.meta { font-size: 8.5pt; line-height: 1.45; margin: 4pt 0; }' +
    '.plate { font-size: 13pt; font-weight: bold; letter-spacing: 1pt; margin: 4pt 0; }' +
    '.qr { width: 112pt; height: 112pt; margin: 8pt auto; display: block; }' +
    '.footer { font-size: 8pt; margin-top: 6pt; }' +
    '</style></head><body>' +
    '<div class="sep"></div>' +
    (logoBw ? '<img class="logo" src="' + logoBw + '" />' : '') +
    '<div class="title">' + escapeHtml_(settings.businessName) + ' - TICKET INGRESO</div>' +
    '<div class="sep"></div>' +
    '<div class="meta">' +
    'Ingreso: ' + escapeHtml_(vehicle.fechaIngresoDisplay) + '<br>' +
    'N&deg; Ticket: ' + escapeHtml_(vehicle.idRegistro) + '<br>' +
    (vehicle.tipoVehiculo ? 'Tipo: ' + escapeHtml_(vehicle.tipoVehiculo) + '<br>' : '') +
    '</div>' +
    '<div class="plate">PATENTE: ' + escapeHtml_(vehicle.patente) + '</div>' +
    '<div class="sep"></div>' +
    '<img class="qr" src="' + qrUrl + '" />' +
    '<div class="sep"></div>' +
    '<div class="footer">' + escapeHtml_(settings.ticketFooter) + '</div>' +
    (settings.businessPhone ? '<div class="footer">' + escapeHtml_(settings.businessPhone) + '</div>' : '') +
    '<div class="sep"></div>' +
    '</body></html>';

  var fileName = 'Ticket_' + vehicle.patente + '_' + vehicle.idRegistro + '.pdf';
  var pdfBlob = Utilities.newBlob(html, 'text/html', fileName.replace(/\.pdf$/, '.html')).getAs('application/pdf');
  pdfBlob.setName(fileName);

  var folder;
  try {
    folder = DriveApp.getFolderById(APP_CONFIG.DRIVE_IDS.TICKETS_FOLDER);
  } catch (e) {
    folder = DriveApp.getRootFolder();
  }
  var file = folder.createFile(pdfBlob);

  var ticketId = vehicle.idGeneraTicket || generateShortId_();
  updateRowByKey_(APP_CONFIG.SHEETS.REGISTRO, 'ID_REGISTRO', vehicle.idRegistro, {
    ID_GENERA_TICKET: ticketId,
    TICKET_PDF: 'TICKETS/' + fileName
  });

  return {
    ok: true,
    fileId: file.getId(),
    fileName: fileName,
    pdfUrl: file.getUrl()
  };
}

/**
 * Construye los datos consolidados del Informe Diario para dateStr ("YYYY-MM-DD").
 */
function buildDailyReportData(dateStr) {
  var targetKey = dateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))
    ? String(dateStr)
    : Utilities.formatDate(new Date(), APP_CONFIG.TIMEZONE, 'yyyy-MM-dd');

  var registros = readSheetObjects_(APP_CONFIG.SHEETS.REGISTRO);
  var products = getProductos_();
  var productsById = {};
  products.forEach(function (p) { productsById[p.idProducto] = p; });
  var cartMap = getVentasExtrasMap_(productsById);
  var tarifas = getTarifas_();
  var cobroMinimo = getCobroMinimo_();
  var cobroHorario = getCobroHorario_();

  var items = [];
  var totalParking = 0;
  var totalProductos = 0;
  var totalCobrado = 0;
  var totalActivos = 0;
  var totalFinalizados = 0;
  var countAutos = 0;
  var countMotos = 0;
  var productBreakdown = {};

  for (var i = 0; i < registros.length; i++) {
    var r = registros[i];
    var idReg = String(r.ID_REGISTRO || '').trim();
    if (!idReg) continue;
    var entryDate = parseSheetDate_(r.FECHA_HORA_INGRESO);
    if (!entryDate) continue;
    var key = formatDateOnlyIso_(entryDate);
    if (key !== targetKey) continue;

    var cart = cartMap[idReg] || [];
    var estado = String(r.ESTADO || 'ACTIVO').toUpperCase().trim();
    var exitDate = estado === 'FINALIZADO' ? parseSheetDate_(r.FECHA_HORA_SALIDA) : new Date();
    var fee = calculateParkingFee({
      entryDate: entryDate,
      exitDate: exitDate || new Date(),
      cupon: r.CUPON,
      tarifas: tarifas,
      cobroMinimo: cobroMinimo,
      cobroHorario: cobroHorario,
      timeZone: APP_CONFIG.TIMEZONE
    });

    var serialized = serializeRegistroRow_(r, cart, fee);
    items.push(serialized);

    if (serialized.tipoVehiculo === 'MOTO') countMotos++;
    else countAutos++;

    if (estado === 'FINALIZADO') {
      totalFinalizados++;
      var prodSum = serialized.totalProductos || 0;
      var pagado = serialized.totalPagar || (fee.totalParking + prodSum);
      var parkPortion = Math.max(0, pagado - prodSum);
      totalParking += parkPortion;
      totalProductos += prodSum;
      totalCobrado += pagado;

      cart.forEach(function (it) {
        if (!productBreakdown[it.nombreProducto]) {
          productBreakdown[it.nombreProducto] = { nombre: it.nombreProducto, cantidad: 0, total: 0 };
        }
        productBreakdown[it.nombreProducto].cantidad += Number(it.cantidad) || 0;
        productBreakdown[it.nombreProducto].total += Number(it.subtotal) || 0;
      });
    } else {
      totalActivos++;
    }
  }

  // Ordenar por hora de ingreso descendente
  items.sort(function (a, b) {
    return (b.fechaIngresoIso || '').localeCompare(a.fechaIngresoIso || '');
  });

  var parts = targetKey.split('-');
  var displayDate = parts[2] + '-' + parts[1] + '-' + parts[0];

  return {
    dateKey: targetKey,
    dateDisplay: displayDate,
    nombreInforme: 'INFORME DEL ' + displayDate,
    totalVehiculos: items.length,
    totalActivos: totalActivos,
    totalFinalizados: totalFinalizados,
    countAutos: countAutos,
    countMotos: countMotos,
    totalParking: Math.round(totalParking),
    totalProductos: Math.round(totalProductos),
    totalCobrado: Math.round(totalCobrado),
    productBreakdown: Object.keys(productBreakdown).map(function (k) { return productBreakdown[k]; }),
    items: items
  };
}

function buildDailyReportHtml_(report, logoColorDataUri, settings) {
  var rowsHtml = report.items.map(function (it) {
    var estadoStyle = it.estado === 'FINALIZADO' ? 'color:#047857;font-weight:bold;' : 'color:#B45309;font-weight:bold;';
    var prodTxt = it.totalProductos > 0 ? formatClp_(it.totalProductos) : '-';
    var totalTxt = it.estado === 'FINALIZADO' ? formatClp_(it.totalPagar) : formatClp_(it.totalEnVivo + it.totalProductos) + '*';
    return '<tr>' +
      '<td><strong>' + escapeHtml_(it.patente) + '</strong></td>' +
      '<td>' + escapeHtml_(it.tipoVehiculo) + '</td>' +
      '<td>' + escapeHtml_(it.fechaIngresoDisplay.split(' ')[1] || it.fechaIngresoDisplay) + '</td>' +
      '<td>' + escapeHtml_(it.estado === 'FINALIZADO' ? (it.fechaSalidaDisplay.split(' ')[1] || '-') : 'En curso') + '</td>' +
      '<td>' + escapeHtml_(it.cupon) + '</td>' +
      '<td style="text-align:right;">' + prodTxt + '</td>' +
      '<td style="text-align:right;"><strong>' + totalTxt + '</strong></td>' +
      '<td style="' + estadoStyle + '">' + escapeHtml_(it.estado) + '</td>' +
      '</tr>';
  }).join('');

  var prodRowsHtml = report.productBreakdown.length > 0
    ? report.productBreakdown.map(function (p) {
        return '<tr><td>' + escapeHtml_(p.nombre) + '</td><td style="text-align:center;">' + p.cantidad + '</td><td style="text-align:right;">' + formatClp_(p.total) + '</td></tr>';
      }).join('')
    : '<tr><td colspan="3" style="color:#64748B;text-align:center;">Sin ventas de productos finalizadas en esta fecha.</td></tr>';

  return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<style>' +
    'body { font-family: Arial, Helvetica, sans-serif; color: #0F172A; margin: 20px; font-size: 11px; }' +
    '.header { display: flex; align-items: center; border-bottom: 3px solid #F56E0F; padding-bottom: 10px; margin-bottom: 16px; }' +
    '.logo { width: 58px; height: 58px; margin-right: 14px; border-radius: 50%; }' +
    'h1 { color: #0B2253; font-size: 18px; margin: 0; }' +
    '.sub { color: #475569; margin: 3px 0 0 0; font-size: 11px; }' +
    '.kpis { width: 100%; border-collapse: separate; border-spacing: 8px 0; margin: 12px 0 18px 0; }' +
    '.kpi { background: #F4F6FA; border-left: 4px solid #0B2253; padding: 10px; }' +
    '.kpi.accent { border-left-color: #F56E0F; }' +
    '.kpi.green { border-left-color: #10B981; background: #ECFDF5; }' +
    '.kpi-lbl { font-size: 9px; text-transform: uppercase; color: #64748B; }' +
    '.kpi-val { font-size: 16px; font-weight: bold; color: #0B2253; margin-top: 3px; }' +
    'h2 { font-size: 13px; color: #0B2253; margin: 16px 0 6px 0; }' +
    'table.data { width: 100%; border-collapse: collapse; }' +
    'table.data th { background: #0B2253; color: #FFF; padding: 6px; text-align: left; font-size: 10px; }' +
    'table.data td { border-bottom: 1px solid #E2E8F0; padding: 6px; font-size: 10px; }' +
    'table.data tr:nth-child(even) td { background: #F8FAFC; }' +
    '.note { margin-top: 12px; font-size: 9px; color: #64748B; }' +
    '</style></head><body>' +
    '<div class="header">' +
    (logoColorDataUri ? '<img class="logo" src="' + logoColorDataUri + '" />' : '') +
    '<div><h1>' + escapeHtml_(settings.businessName) + ' — ' + escapeHtml_(report.nombreInforme) + '</h1>' +
    '<div class="sub">Generado el ' + formatDateTimeDisplay_(new Date()) + ' (hora Chile)</div></div>' +
    '</div>' +
    '<table class="kpis"><tr>' +
    '<td class="kpi green"><div class="kpi-lbl">Total Recaudado</div><div class="kpi-val">' + formatClp_(report.totalCobrado) + '</div></td>' +
    '<td class="kpi"><div class="kpi-lbl">Estacionamiento</div><div class="kpi-val">' + formatClp_(report.totalParking) + '</div></td>' +
    '<td class="kpi accent"><div class="kpi-lbl">Productos Extras</div><div class="kpi-val">' + formatClp_(report.totalProductos) + '</div></td>' +
    '<td class="kpi"><div class="kpi-lbl">Vehículos</div><div class="kpi-val">' + report.totalVehiculos + ' (' + report.totalFinalizados + ' pag.)</div></td>' +
    '</tr></table>' +
    '<h2>Movimientos del Día (' + report.countAutos + ' Autos / ' + report.countMotos + ' Motos)</h2>' +
    '<table class="data"><thead><tr>' +
    '<th>Patente</th><th>Tipo</th><th>Ingreso</th><th>Salida</th><th>Cupón</th><th style="text-align:right;">Productos</th><th style="text-align:right;">Total</th><th>Estado</th>' +
    '</tr></thead><tbody>' +
    (rowsHtml || '<tr><td colspan="8" style="text-align:center;color:#64748B;">Sin movimientos registrados en esta fecha.</td></tr>') +
    '</tbody></table>' +
    '<h2>Resumen de Productos Vendidos</h2>' +
    '<table class="data" style="width:65%;"><thead><tr><th>Producto</th><th style="text-align:center;">Cant.</th><th style="text-align:right;">Total</th></tr></thead><tbody>' +
    prodRowsHtml +
    '</tbody></table>' +
    '<div class="note">* Los montos marcados con asterisco corresponden a vehículos aún ACTIVOS (no incluidos en el Total Recaudado).</div>' +
    '</body></html>';
}

function upsertInformeRow_(dateKey, patch) {
  var rows = readSheetObjects_(APP_CONFIG.SHEETS.INFORMES);
  var parts = dateKey.split('-');
  var fechaSheets = parts[2] + '/' + parts[1] + '/' + parts[0];

  var existing = rows.find(function (r) {
    var d = parseSheetDate_(r.FECHA_INFORME);
    return d && formatDateOnlyIso_(d) === dateKey;
  });

  if (existing) {
    updateRowByKey_(APP_CONFIG.SHEETS.INFORMES, 'ID_INFORME', existing.ID_INFORME, patch);
    return String(existing.ID_INFORME);
  }
  var idInforme = generateShortId_();
  var obj = {
    ID_INFORME: idInforme,
    FECHA_INFORME: fechaSheets,
    GEN_PDF: patch.GEN_PDF || '',
    GEN_MAIL: patch.GEN_MAIL || ''
  };
  appendRowObject_(APP_CONFIG.SHEETS.INFORMES, obj);
  return idInforme;
}

/**
 * Crea el PDF del Informe Diario en Drive y actualiza la hoja 800_INFORMES.
 */
function createDailyReportPdf(dateStr) {
  var report = buildDailyReportData(dateStr);
  var settings = getAppSettings();
  var logoColor = getCachedDriveImageDataUri_(APP_CONFIG.DRIVE_IDS.LOGO_COLOR, 'pp_logo_color');
  var html = buildDailyReportHtml_(report, logoColor, settings);
  var fileName = report.nombreInforme + '.pdf';

  var pdfBlob = Utilities.newBlob(html, 'text/html', fileName.replace(/\.pdf$/, '.html')).getAs('application/pdf');
  pdfBlob.setName(fileName);
  var folder = getReportsFolder_();
  var file = folder.createFile(pdfBlob);

  var genPdfId = generateShortId_();
  var idInforme = upsertInformeRow_(report.dateKey, { GEN_PDF: genPdfId });

  return {
    ok: true,
    idInforme: idInforme,
    fileId: file.getId(),
    fileName: fileName,
    pdfUrl: file.getUrl(),
    reportData: report
  };
}

/**
 * Genera el PDF del Informe Diario y lo envía por correo adjunto.
 */
function sendDailyReportEmail(dateStr, recipientEmail) {
  var settings = getAppSettings();
  var to = String(recipientEmail || settings.reportEmail || APP_CONFIG.DEFAULT_REPORT_EMAIL).trim();
  if (!to || to.indexOf('@') === -1) {
    throw new Error('Ingrese un correo electrónico válido.');
  }

  var report = buildDailyReportData(dateStr);
  var logoColor = getCachedDriveImageDataUri_(APP_CONFIG.DRIVE_IDS.LOGO_COLOR, 'pp_logo_color');
  var html = buildDailyReportHtml_(report, logoColor, settings);
  var fileName = report.nombreInforme + '.pdf';

  var pdfBlob = Utilities.newBlob(html, 'text/html', fileName.replace(/\.pdf$/, '.html')).getAs('application/pdf');
  pdfBlob.setName(fileName);

  MailApp.sendEmail({
    to: to,
    subject: 'ParkPlus — ' + report.nombreInforme + ' (' + formatClp_(report.totalCobrado) + ')',
    htmlBody: html,
    attachments: [pdfBlob],
    name: settings.businessName
  });

  var genMailId = generateShortId_();
  var idInforme = upsertInformeRow_(report.dateKey, { GEN_MAIL: genMailId });

  return {
    ok: true,
    idInforme: idInforme,
    sentTo: to,
    reportData: report
  };
}
