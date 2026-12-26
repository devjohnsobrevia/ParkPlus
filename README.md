# ParkPlus — PWA Instalable + Google Apps Script API

Aplicación web progresiva (**PWA instalable** con `manifest.json`, `sw.js`, iconos PNG reales y modo `standalone`) conectada al backend **Google Apps Script** vinculado al libro **`APP_ESTACIONAMIENTO`** (`1BHVX3ESzsB--c5w9OH8TuhSkv7QR6yji4Xl9WYTE5OA`).

## URLs del proyecto
- **PWA instalable (GitHub Pages `/docs`):** `https://devjohnsobrevia.github.io/ParkPlus/`
- **Backend Apps Script API / Web App:** `https://script.google.com/macros/s/AKfycbyBfS5fmRZrtcEhSCczZfDn0gElSpv6dp09ey9pQqipQv8lh9wA7-nXW3imC3QyxCRS/exec`
- **Editor Apps Script:** `https://script.google.com/d/1rLtcNj22W_BYz_9BUgnVu1xyF27uZezmOlH5-0THL8aFM4mEsqdSgObi/edit`

## Activar GitHub Pages (una sola vez)
1. En GitHub abre **Settings → Pages**.
2. En **Build and deployment**, selecciona **Source: Deploy from a branch**, **Branch: `main`**, **Folder: `/docs`** y haz clic en **Save**.
3. Espera ~1 minuto y abre `https://devjohnsobrevia.github.io/ParkPlus/` desde Chrome (Android) o Safari (iPhone) para **instalar ParkPlus como app**.

## Acceso con PIN y roles (`950_USUARIOS`)
La API valida un token firmado HMAC-SHA256 (30 días, invalidable automáticamente al cambiar el PIN) y permisos por rol en el servidor (`src/AuthService.gs`):
- **`ADMIN`** (`estacionamientoparkplus@gmail.com` / `devjohnsobrevia@gmail.com`): acceso completo (Ingresar, Activos, POS, Informes, Config, eliminar registros y administrar usuarios/PINs).
- **`OPERADOR`** (`usuarioparkplus@gmail.com`): acceso solo a operación diaria (Ingresar, Activos, POS/Cobro y Tickets). Las acciones administrativas responden `forbidden: true` en backend y se ocultan en la interfaz.

Usuarios iniciales creados automáticamente en la pestaña **`950_USUARIOS`** *(cámbialos en **Config → Usuarios y PINs**)*:
| Nombre | Correo | Rol | PIN inicial |
| :--- | :--- | :--- | :--- |
| Admin ParkPlus | `estacionamientoparkplus@gmail.com` | `ADMIN` | `1234` |
| John Dev | `devjohnsobrevia@gmail.com` | `ADMIN` | `2026` |
| Operador ParkPlus | `usuarioparkplus@gmail.com` | `OPERADOR` | `0000` |

## Características principales
- **PWA real instalable:** Manifiesto Web (`docs/manifest.json`), Service Worker con caché offline para shell/logos (`docs/sw.js`), iconos `192×192`, `512×512`, `maskable 512×512` y `apple-touch-icon`.
- **Cámara trasera directa + OCR nativo de Google Drive:** `<input type="file" accept="image/*" capture="environment">` abre la cámara al instante sin menús intermedios, comprime la foto en el cliente, lee la patente con Drive API v3 OCR y corrige confusiones comunes (`0/O`, `1/I`, `5/S`, `8/B`) según formato chileno (`ABCD12`, `AB1234`, `ABC12`).
- **Carrito POS integrado al cobro:** Agrega productos de `400_PRODUCTOS` directamente a cualquier vehículo activo (guardando en `500_VENTAS_EXTRAS`) con controles `+/−`, cupón (`PP20`/`PP22`/`PP24`) y cobro unificado en un toque.
- **Motor de tarifas exacto:** Respeta `< 10 min = $300`, tarifa plana (`150_TARIFAS` ID `1`), cobro por horario (`170_COBRO_HORARIO`), cobro mínimo (`160_COBRO_MINIMO`) y ventana de cupones (Lunes a Viernes 15:00–19:00, ≥ 60 min).
- **Tickets térmicos (58mm / 80mm) con QR inline:** Vista previa e impresión directa con logo monocromo de ParkPlus (`LOGO_BW.png`), QR SVG 100% offline, respaldo PDF en Drive (`TICKETS/`) y envío de comprobante por WhatsApp.
- **Informes diarios:** Resumen en vivo por fecha, exportación a PDF en Drive y envío por correo con adjunto (actualizando `800_INFORMES`).

## Estructura
- `docs/` — **Frontend PWA instalable** publicado en GitHub Pages (`index.html`, `manifest.json`, `sw.js`, `config.js`, `styles.css`, `qr.js`, `app.js`, `icons/`, `assets/`).
- `src/` — **Backend Google Apps Script** (API JSON CORS-free en `doPost`/`doGet?action=...` + respaldo `HtmlService`).
- `tests/pricing_and_ocr.test.js` — Pruebas unitarias (`npm test`).

## Comandos
```bash
npm test                  # Ejecuta pruebas unitarias
npx clasp push --force    # Sube src/ al proyecto Apps Script
npx clasp deploy -i AKfycbyBfS5fmRZrtcEhSCczZfDn0gElSpv6dp09ey9pQqipQv8lh9wA7-nXW3imC3QyxCRS -d "Descripción"  # Actualiza la implementación sin cambiar la URL
```
