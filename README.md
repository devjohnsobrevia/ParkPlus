# ParkPlus — Web App Móvil (Google Apps Script)

Aplicación web móvil HTML/CSS/JS construida 100% sobre **Google Apps Script**, conectada al libro **`APP_ESTACIONAMIENTO`** (`1BHVX3ESzsB--c5w9OH8TuhSkv7QR6yji4Xl9WYTE5OA`).

## Características principales
- **Cámara trasera directa + OCR nativo de Google Drive:** `<input type="file" accept="image/*" capture="environment">` abre la cámara al instante sin menús intermedios, comprime la foto en el cliente, lee la patente con Drive API v3 OCR y corrige confusiones comunes (`0/O`, `1/I`, `5/S`, `8/B`) según formato chileno (`ABCD12`, `AB1234`, `ABC12`).
- **Carrito POS integrado al cobro:** Agrega productos de `400_PRODUCTOS` directamente a cualquier vehículo activo (guardando en `500_VENTAS_EXTRAS`) con controles `+/−`, cupón (`PP20`/`PP22`/`PP24`) y cobro unificado en un toque.
- **Motor de tarifas exacto:** Respeta `< 10 min = $300`, tarifa plana (`150_TARIFAS` ID `1`), cobro por horario (`170_COBRO_HORARIO`), cobro mínimo (`160_COBRO_MINIMO`) y ventana de cupones (Lunes a Viernes 15:00–19:00, ≥ 60 min).
- **Tickets térmicos (58mm / 80mm) con QR inline:** Vista previa e impresión directa con logo monocromo de ParkPlus (`LOGO_BW.png`), QR SVG 100% offline, respaldo PDF en Drive (`TICKETS/`) y envío de comprobante por WhatsApp.
- **Informes diarios:** Resumen en vivo por fecha, exportación a PDF en Drive y envío por correo con adjunto (actualizando `800_INFORMES`).
- **Administración completa:** Gestión de tarifas, switches de cobro mínimo/horario, catálogo de productos y preferencias de ticket/correo.

## Estructura
- `src/appsscript.json` — Manifiesto (zona `America/Santiago`, servicio avanzado `Drive v3`).
- `src/Config.gs` — IDs de Drive/Sheets y preferencias (`ScriptProperties`).
- `src/Pricing.gs` — Lógica pura de patentes, OCR, teléfonos y tarificación (testeable en Node.js).
- `src/SheetsRepo.gs` — Acceso dinámico a hojas con `LockService`.
- `src/OcrService.gs` — Drive OCR v3, guardado de fotos y caché fragmentada de logos.
- `src/ReportService.gs` — Tickets PDF, informes diarios PDF y envío por correo.
- `src/Api.gs` — `doGet()` y endpoints RPC (`google.script.run`).
- `src/Index.html`, `src/Styles.html`, `src/AppJs.html`, `src/QrLib.html` — Interfaz móvil.
- `tests/pricing_and_ocr.test.js` — Pruebas unitarias (ejecutar con `npm test`).

## Comandos
```bash
npm test                  # Ejecuta pruebas unitarias
npx clasp login           # Inicia sesión en Google para clasp
npm run clasp:push        # Sube src/ al proyecto Apps Script
npm run clasp:open        # Abre el editor de Apps Script
npm run clasp:deploy      # Crea una nueva implementación
```
