'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {
  cleanPlate,
  validateChileanPlate,
  extractChileanPlateFromOcr,
  formatChileanPhone,
  isCouponWindowValid,
  calculateParkingFee
} = require('../src/Pricing.gs');

const {
  PUBLIC_ACTIONS,
  OPERATOR_ACTIONS,
  ADMIN_ONLY_ACTIONS,
  validatePinFormat,
  isActionAllowedForRole
} = require('../src/AuthService.gs');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('✓ ' + name);
}

const REAL_TARIFAS = [
  { idTarifas: '1', concepto: 'Plana', valor: 30, horaInicio: '00:00:00', horaFin: '23:59:59' },
  { idTarifas: '2', concepto: 'Nocturna / Madrugada', valor: 20, horaInicio: '00:00:00', horaFin: '07:59:59' },
  { idTarifas: '3', concepto: 'Diurna Normal', valor: 50, horaInicio: '08:00:00', horaFin: '19:59:59' },
  { idTarifas: '4', concepto: 'Nocturna / Tarde', valor: 20, horaInicio: '20:00:00', horaFin: '23:59:59' },
  { idTarifas: '3a526555', concepto: 'Minimo', valor: 300, horaInicio: '12:21:30', horaFin: '12:21:30' }
];

// 1. Limpieza y validación de patentes chilenas
test('cleanPlate normaliza guiones, espacios y puntos', () => {
  assert.strictEqual(cleanPlate('TH KG-50'), 'THKG50');
  assert.strictEqual(cleanPlate('pj-yc-31'), 'PJYC31');
  assert.strictEqual(cleanPlate('BW.XY 51'), 'BWXY51');
  assert.strictEqual(cleanPlate('abc - 12'), 'ABC12');
});

test('validateChileanPlate acepta formatos válidos y rechaza inválidos', () => {
  assert.strictEqual(validateChileanPlate('THKG50', 'AUTO').valid, true);
  assert.strictEqual(validateChileanPlate('AB1234', 'AUTO').valid, true);
  assert.strictEqual(validateChileanPlate('THKG50', 'CAMIONETA').valid, true);
  assert.strictEqual(validateChileanPlate('ABC12', 'MOTO').valid, true);

  assert.strictEqual(validateChileanPlate('ABC12', 'AUTO').valid, false);
  assert.strictEqual(validateChileanPlate('THKG50', 'MOTO').valid, false);
  assert.strictEqual(validateChileanPlate('123456', 'AUTO').valid, false);
  assert.strictEqual(validateChileanPlate('', 'AUTO').valid, false);
});

// 2. Extracción OCR y corrección posicional
test('extractChileanPlateFromOcr extrae patentes con ruido y espacios', () => {
  const r1 = extractChileanPlateFromOcr('REPUBLICA DE CHILE\nTH KG·50\nREGISTRO CIVIL', 'AUTO');
  assert.strictEqual(r1.patente, 'THKG50');
  assert.strictEqual(r1.matched, true);
  assert.strictEqual(r1.confidence, 'alta');

  const r2 = extractChileanPlateFromOcr('PJ-YC-31\nCHILE', 'AUTO');
  assert.strictEqual(r2.patente, 'PJYC31');
  assert.strictEqual(r2.matched, true);

  const r3 = extractChileanPlateFromOcr('CHILE\n8W XY 51', 'AUTO');
  assert.strictEqual(r3.patente, 'BWXY51');
  assert.strictEqual(r3.matched, true);
  assert.strictEqual(r3.corrections, 1);

  const r4 = extractChileanPlateFromOcr('ABCD0O', 'AUTO');
  assert.strictEqual(r4.patente, 'ABCD00');
  assert.strictEqual(r4.matched, true);
  assert.strictEqual(r4.corrections, 1);

  const r5 = extractChileanPlateFromOcr('CHILE\nAB C12', 'MOTO');
  assert.strictEqual(r5.patente, 'ABC12');
  assert.strictEqual(r5.matched, true);
});

// 3. Paridad histórica exacta con APP_ESTACIONAMIENTO (25/09/2026, Chile UTC-3)
test('calculateParkingFee coincide exactamente con registros reales de APP_ESTACIONAMIENTO', () => {
  const baseParams = {
    tarifas: REAL_TARIFAS,
    cobroMinimo: { estado: 'DESACTIVADO', valor: 300 },
    cobroHorario: { estado: 'DESACTIVADO' },
    cupon: 'NINGUNO',
    timeZone: 'America/Santiago'
  };

  // THKG50: 25/09/2026 8:22:46 -> 12:28:05 = 246 min * $30 = $7,380
  const thkg = calculateParkingFee({
    ...baseParams,
    entryDate: new Date('2026-09-25T08:22:46-03:00'),
    exitDate: new Date('2026-09-25T12:28:05-03:00')
  });
  assert.strictEqual(thkg.minutos, 246);
  assert.strictEqual(thkg.totalParking, 7380);

  // PJYC31: 25/09/2026 8:23:11 -> 8:30:09 = 7 min (< 10) = $300
  const pjyc = calculateParkingFee({
    ...baseParams,
    entryDate: new Date('2026-09-25T08:23:11-03:00'),
    exitDate: new Date('2026-09-25T08:30:09-03:00')
  });
  assert.strictEqual(pjyc.totalParking, 300);

  // PSGH47: 25/09/2026 8:24:02 -> 10:48:24 = 145 min * $30 = $4,350
  const psgh = calculateParkingFee({
    ...baseParams,
    entryDate: new Date('2026-09-25T08:24:02-03:00'),
    exitDate: new Date('2026-09-25T10:48:24-03:00')
  });
  assert.strictEqual(psgh.minutos, 145);
  assert.strictEqual(psgh.totalParking, 4350);

  // HDGD79: 25/09/2026 8:28:01 -> 10:29:54 = 122 min * $30 = $3,660
  const hdgd = calculateParkingFee({
    ...baseParams,
    entryDate: new Date('2026-09-25T08:28:01-03:00'),
    exitDate: new Date('2026-09-25T10:29:54-03:00')
  });
  assert.strictEqual(hdgd.minutos, 122);
  assert.strictEqual(hdgd.totalParking, 3660);
});

// 4. Cupones PP20 / PP22 / PP24
test('Cupones solo aplican Lun–Vie 15:00–19:00 y estadía >= 60 min', () => {
  // Viernes 25/09/2026 16:00 Chile (válido)
  const friEntry = new Date('2026-09-25T16:00:00-03:00');
  assert.strictEqual(isCouponWindowValid(friEntry, 'America/Santiago'), true);

  const pp20 = calculateParkingFee({
    entryDate: friEntry,
    exitDate: new Date('2026-09-25T17:00:00-03:00'), // 60 min
    cupon: 'PP20',
    tarifas: REAL_TARIFAS,
    cobroMinimo: { estado: 'DESACTIVADO', valor: 300 },
    cobroHorario: { estado: 'DESACTIVADO' },
    timeZone: 'America/Santiago'
  });
  assert.strictEqual(pp20.cuponAplicado, true);
  assert.strictEqual(pp20.valorMinuto, 20);
  assert.strictEqual(pp20.totalParking, 1200);

  // Misma hora pero solo 45 min (< 60) -> tarifa plana $30
  const pp20Short = calculateParkingFee({
    entryDate: friEntry,
    exitDate: new Date('2026-09-25T16:45:00-03:00'),
    cupon: 'PP20',
    tarifas: REAL_TARIFAS,
    cobroMinimo: { estado: 'DESACTIVADO', valor: 300 },
    cobroHorario: { estado: 'DESACTIVADO' },
    timeZone: 'America/Santiago'
  });
  assert.strictEqual(pp20Short.cuponAplicado, false);
  assert.strictEqual(pp20Short.valorMinuto, 30);
  assert.strictEqual(pp20Short.totalParking, 1350);

  // Sábado 26/09/2026 16:00 Chile (inválido)
  const satEntry = new Date('2026-09-26T16:00:00-03:00');
  assert.strictEqual(isCouponWindowValid(satEntry, 'America/Santiago'), false);

  const satFee = calculateParkingFee({
    entryDate: satEntry,
    exitDate: new Date('2026-09-26T17:00:00-03:00'),
    cupon: 'PP22',
    tarifas: REAL_TARIFAS,
    cobroMinimo: { estado: 'DESACTIVADO', valor: 300 },
    cobroHorario: { estado: 'DESACTIVADO' },
    timeZone: 'America/Santiago'
  });
  assert.strictEqual(satFee.cuponAplicado, false);
  assert.strictEqual(satFee.cuponInvalidoHorario, true);
  assert.strictEqual(satFee.totalParking, 1800);

  // Viernes 14:59:59 (inválido)
  assert.strictEqual(isCouponWindowValid(new Date('2026-09-25T14:59:59-03:00'), 'America/Santiago'), false);
  // Viernes 19:00:01 (inválido)
  assert.strictEqual(isCouponWindowValid(new Date('2026-09-25T19:00:01-03:00'), 'America/Santiago'), false);
});

// 5. Cobro mínimo y Cobro por horario
test('Cobro mínimo y Cobro por horario (Plana no debe sombrear Diurna/Nocturna)', () => {
  // Cobro mínimo $1000 con 20 min * $30 = $600 -> debe cobrar $1000
  const minRes = calculateParkingFee({
    entryDate: new Date('2026-09-25T10:00:00-03:00'),
    exitDate: new Date('2026-09-25T10:20:00-03:00'),
    cupon: 'NINGUNO',
    tarifas: REAL_TARIFAS,
    cobroMinimo: { estado: 'ACTIVADO', valor: 1000 },
    cobroHorario: { estado: 'DESACTIVADO' },
    timeZone: 'America/Santiago'
  });
  assert.strictEqual(minRes.totalParking, 1000);

  // Cobro horario ACTIVADO a las 10:00 -> Diurna Normal ($50/min), no Plana ($30/min)
  const dayRes = calculateParkingFee({
    entryDate: new Date('2026-09-25T10:00:00-03:00'),
    exitDate: new Date('2026-09-25T10:20:00-03:00'),
    cupon: 'NINGUNO',
    tarifas: REAL_TARIFAS,
    cobroMinimo: { estado: 'DESACTIVADO', valor: 300 },
    cobroHorario: { estado: 'ACTIVADO' },
    timeZone: 'America/Santiago'
  });
  assert.strictEqual(dayRes.valorMinuto, 50);
  assert.strictEqual(dayRes.totalParking, 1000);

  // Cobro horario ACTIVADO a las 21:00 -> Nocturna / Tarde ($20/min)
  const nightRes = calculateParkingFee({
    entryDate: new Date('2026-09-25T21:00:00-03:00'),
    exitDate: new Date('2026-09-25T21:30:00-03:00'),
    cupon: 'NINGUNO',
    tarifas: REAL_TARIFAS,
    cobroMinimo: { estado: 'DESACTIVADO', valor: 300 },
    cobroHorario: { estado: 'ACTIVADO' },
    timeZone: 'America/Santiago'
  });
  assert.strictEqual(nightRes.valorMinuto, 20);
  assert.strictEqual(nightRes.totalParking, 600);
});

// 6. Formateo de teléfonos chilenos
test('formatChileanPhone normaliza 8, 9 y 11 dígitos', () => {
  assert.strictEqual(formatChileanPhone('976493511'), '+56 9 7649 3511');
  assert.strictEqual(formatChileanPhone('76493511'), '+56 9 7649 3511');
  assert.strictEqual(formatChileanPhone('+56976493511'), '+56 9 7649 3511');
  assert.strictEqual(formatChileanPhone(''), '');
});

// 7. Generador QR SVG inline
test('QrLib.html genera matriz QR V1 válida y SVG nítido', () => {
  const qrHtml = fs.readFileSync(path.join(__dirname, '..', 'src', 'QrLib.html'), 'utf8');
  const scriptMatch = qrHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'QrLib.html debe contener <script>');
  const sandbox = {};
  vm.runInNewContext(scriptMatch[1], sandbox);
  assert.ok(sandbox.ParkPlusQR && typeof sandbox.ParkPlusQR.createQrSvg === 'function');
  const mat = sandbox.ParkPlusQR.makeMatrix('235199fb');
  assert.strictEqual(mat.size, 21);
  assert.strictEqual(mat.modules[0][0], 1); // finder top-left
  assert.strictEqual(mat.modules[6][6], 1); // finder top-left corner
  assert.strictEqual(mat.modules[mat.size - 8][8], 1); // dark module
  const svg = sandbox.ParkPlusQR.createQrSvg('235199fb', 160);
  assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'));

  // Verificar que ambas copias de Format Info (ISO/IEC 18004 §7.9) coinciden exactamente
  const VALID_FORMAT_L = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976];
  const m = mat.modules;
  const s = mat.size;
  let fmt1 = 0;
  for (let i = 0; i < 6; i++) fmt1 = (fmt1 << 1) | m[8][i];
  fmt1 = (fmt1 << 1) | m[8][7];
  fmt1 = (fmt1 << 1) | m[8][8];
  fmt1 = (fmt1 << 1) | m[7][8];
  for (let j = 5; j >= 0; j--) fmt1 = (fmt1 << 1) | m[j][8];

  let fmt2 = 0;
  for (let k = 0; k < 7; k++) fmt2 = (fmt2 << 1) | m[s - 1 - k][8];
  for (let x = 0; x < 8; x++) fmt2 = (fmt2 << 1) | m[8][s - 8 + x];

  assert.strictEqual(fmt1, fmt2, 'Ambas copias de format info QR deben coincidir');
  assert.ok(VALID_FORMAT_L.includes(fmt1), 'Format info QR debe pertenecer a tabla ECC-L válida');
});

// 8. Autenticación por PIN y control de acceso por roles (RBAC)
test('validatePinFormat acepta 4-6 dígitos y rechaza formatos inválidos', () => {
  assert.strictEqual(validatePinFormat('0000'), true);
  assert.strictEqual(validatePinFormat('1234'), true);
  assert.strictEqual(validatePinFormat('123456'), true);
  assert.strictEqual(validatePinFormat('123'), false);
  assert.strictEqual(validatePinFormat('1234567'), false);
  assert.strictEqual(validatePinFormat('12ab'), false);
  assert.strictEqual(validatePinFormat(''), false);
});

test('isActionAllowedForRole aplica RBAC estricto para público, OPERADOR y ADMIN', () => {
  // Públicas sin rol
  PUBLIC_ACTIONS.forEach(act => {
    assert.strictEqual(isActionAllowedForRole(act, null), true, act + ' debe ser pública');
    assert.strictEqual(isActionAllowedForRole(act, 'OPERADOR'), true);
    assert.strictEqual(isActionAllowedForRole(act, 'ADMIN'), true);
  });

  // Operador permitido en operación diaria
  ['apiGetBootstrap', 'apiRegisterEntry', 'apiRecognizePlate', 'apiAddOrUpdateCartItem', 'apiCheckoutVehicle', 'apiSaveEntryTicketPdf'].forEach(act => {
    assert.strictEqual(isActionAllowedForRole(act, 'OPERADOR'), true, 'OPERADOR debe poder usar ' + act);
  });

  // Operador denegado en acciones administrativas
  ADMIN_ONLY_ACTIONS.forEach(act => {
    assert.strictEqual(isActionAllowedForRole(act, 'OPERADOR'), false, 'OPERADOR NO debe poder usar ' + act);
    assert.strictEqual(isActionAllowedForRole(act, 'ADMIN'), true, 'ADMIN debe poder usar ' + act);
    assert.strictEqual(isActionAllowedForRole(act, null), false, 'Sin rol NO debe poder usar ' + act);
  });

  // Ningún solapamiento accidental
  OPERATOR_ACTIONS.forEach(act => {
    assert.strictEqual(ADMIN_ONLY_ACTIONS.includes(act), false, act + ' no debe estar duplicada');
  });
});

console.log('\n✅ Todas las pruebas pasaron (' + passed + '/' + passed + ').');
