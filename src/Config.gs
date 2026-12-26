/**
 * ParkPlus — Configuración central y preferencias de aplicación.
 */
const APP_CONFIG = {
  SPREADSHEET_ID: '1BHVX3ESzsB--c5w9OH8TuhSkv7QR6yji4Xl9WYTE5OA',
  TIMEZONE: 'America/Santiago',
  SHEETS: {
    REGISTRO: '100_REGISTRO_ESTACIONAMIENTO',
    TARIFAS: '150_TARIFAS',
    COBRO_MINIMO: '160_COBRO_MINIMO',
    COBRO_HORARIO: '170_COBRO_HORARIO',
    CLIENTES: '200_CLIENTES',
    PLAZAS: '300_PLAZAS_ESTACIONAMIENTO',
    PRODUCTOS: '400_PRODUCTOS',
    VENTAS_EXTRAS: '500_VENTAS_EXTRAS',
    INFORMES: '800_INFORMES',
    MENU: '900_MENU_PRINC',
    USUARIOS: '950_USUARIOS'
  },
  AUTH_TOKEN_TTL_DAYS: 30,
  DEFAULT_USERS: [
    { ID_USUARIO: 'admin1', NOMBRE: 'Admin ParkPlus', EMAIL: 'estacionamientoparkplus@gmail.com', PIN: '1234', ROL: 'ADMIN', ACTIVO: 'SI' },
    { ID_USUARIO: 'dev1', NOMBRE: 'John Dev', EMAIL: 'devjohnsobrevia@gmail.com', PIN: '2026', ROL: 'ADMIN', ACTIVO: 'SI' },
    { ID_USUARIO: 'oper1', NOMBRE: 'Operador ParkPlus', EMAIL: 'usuarioparkplus@gmail.com', PIN: '0000', ROL: 'OPERADOR', ACTIVO: 'SI' }
  ],
  DRIVE_IDS: {
    LOGO_COLOR: '1-WfLIhqydxtGxVIX3Cns8hW62Ql2W2V9',
    LOGO_BW: '1D8ANJilyzRSw4yz0cVJJ6q4jxdMmITVP',
    LAUNCH_LOGO: '13El4l1GFaNWd-7yrYt4v3_cBWkenNflD',
    TICKETS_FOLDER: '1KJ608ijADhH7eV0LnalQI9uWiJXOrd5k',
    IMAGES_FOLDER: '15Htz6prHK8cAVsyPmwBHUFT_FcR4O8fd'
  },
  COUPON_RATES: {
    PP20: 20,
    PP22: 22,
    PP24: 24
  },
  SHORT_STAY_MAX_MINUTES: 10,
  SHORT_STAY_FLAT_FEE: 300,
  DEFAULT_REPORT_EMAIL: 'estacionamientoparkplus@gmail.com',
  DEFAULT_SETTINGS: {
    ticketWidthMm: '58',
    reportEmail: 'estacionamientoparkplus@gmail.com',
    businessName: 'PARK PLUS',
    businessSubtitle: 'Estacionamiento',
    ticketFooter: 'Conserve este ticket para su salida.',
    businessPhone: '',
    businessAddress: ''
  }
};

/**
 * Obtiene el libro activo si el script está vinculado, o lo abre por ID.
 */
function getSpreadsheet_() {
  try {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active && active.getId() === APP_CONFIG.SPREADSHEET_ID) {
      return active;
    }
    if (active) {
      return active;
    }
  } catch (err) {
    // Fallback por ID si se ejecuta fuera de contexto vinculado
  }
  return SpreadsheetApp.openById(APP_CONFIG.SPREADSHEET_ID);
}

/**
 * Lee preferencias guardadas en ScriptProperties con valores por defecto.
 */
function getAppSettings() {
  const props = PropertiesService.getScriptProperties().getProperties();
  const defaults = APP_CONFIG.DEFAULT_SETTINGS;
  return {
    ticketWidthMm: props.ticketWidthMm === '80' ? '80' : defaults.ticketWidthMm,
    reportEmail: (props.reportEmail || defaults.reportEmail).trim(),
    businessName: (props.businessName || defaults.businessName).trim(),
    businessSubtitle: (props.businessSubtitle || defaults.businessSubtitle).trim(),
    ticketFooter: (props.ticketFooter || defaults.ticketFooter).trim(),
    businessPhone: (props.businessPhone || '').trim(),
    businessAddress: (props.businessAddress || '').trim()
  };
}

/**
 * Actualiza preferencias en ScriptProperties.
 */
function saveAppSettings(patch) {
  const safePatch = patch || {};
  const toSet = {};
  if (safePatch.ticketWidthMm !== undefined) {
    toSet.ticketWidthMm = String(safePatch.ticketWidthMm) === '80' ? '80' : '58';
  }
  if (safePatch.reportEmail !== undefined) {
    toSet.reportEmail = String(safePatch.reportEmail || '').trim() || APP_CONFIG.DEFAULT_REPORT_EMAIL;
  }
  if (safePatch.businessName !== undefined) {
    toSet.businessName = String(safePatch.businessName || '').trim() || 'PARK PLUS';
  }
  if (safePatch.businessSubtitle !== undefined) {
    toSet.businessSubtitle = String(safePatch.businessSubtitle || '').trim();
  }
  if (safePatch.ticketFooter !== undefined) {
    toSet.ticketFooter = String(safePatch.ticketFooter || '').trim() || 'Conserve este ticket para su salida.';
  }
  if (safePatch.businessPhone !== undefined) {
    toSet.businessPhone = String(safePatch.businessPhone || '').trim();
  }
  if (safePatch.businessAddress !== undefined) {
    toSet.businessAddress = String(safePatch.businessAddress || '').trim();
  }
  if (Object.keys(toSet).length > 0) {
    PropertiesService.getScriptProperties().setProperties(toSet, false);
  }
  return getAppSettings();
}
