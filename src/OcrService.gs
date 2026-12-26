/**
 * ParkPlus — Servicio de OCR con Google Drive API v3 + gestión de imágenes en caché.
 */

/**
 * Lee una patente desde imagen en base64 usando Google Drive OCR nativo.
 * Siempre envía el documento temporal a la papelera al finalizar.
 */
function recognizePlateWithDriveOcr(base64Data, mimeType, tipoVehiculo) {
  var tempDocId = null;
  try {
    if (!base64Data) {
      return { ok: false, error: 'No se recibió imagen para analizar.' };
    }
    if (typeof Drive === 'undefined' || !Drive.Files || typeof Drive.Files.create !== 'function') {
      return {
        ok: false,
        error: 'El servicio avanzado Drive API (v3) no está habilitado. Actívalo en Servicios → Drive API.'
      };
    }

    var cleanBase64 = String(base64Data).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    var safeMime = mimeType || 'image/jpeg';
    var ext = safeMime.indexOf('png') !== -1 ? 'png' : 'jpg';
    var bytes = Utilities.base64Decode(cleanBase64);
    var blob = Utilities.newBlob(bytes, safeMime, 'parkplus_ocr_' + Date.now() + '.' + ext);

    var docFile = Drive.Files.create(
      {
        name: 'parkplus_ocr_tmp_' + Date.now(),
        mimeType: MimeType.GOOGLE_DOCS
      },
      blob,
      { ocrLanguage: 'es' }
    );

    tempDocId = docFile && docFile.id ? docFile.id : null;
    if (!tempDocId) {
      return { ok: false, error: 'Drive OCR no retornó un documento temporal.' };
    }

    var doc = DocumentApp.openById(tempDocId);
    var rawText = doc.getBody().getText() || '';
    var parsed = extractChileanPlateFromOcr(rawText, tipoVehiculo || 'AUTO');
    var knownPhone = parsed.patente ? lookupPhoneByPlate_(parsed.patente) : '';

    return {
      ok: true,
      patente: parsed.patente,
      patenteRaw: parsed.patenteRaw,
      rawText: rawText.trim(),
      matched: parsed.matched,
      confidence: parsed.confidence,
      corrections: parsed.corrections,
      phone: knownPhone
    };
  } catch (err) {
    return {
      ok: false,
      error: 'Error OCR: ' + (err && err.message ? err.message : String(err))
    };
  } finally {
    if (tempDocId) {
      try {
        DriveApp.getFileById(tempDocId).setTrashed(true);
      } catch (cleanupErr) {
        // Ignorar fallo menor en limpieza de temporal
      }
    }
  }
}

/**
 * Obtiene o crea la subcarpeta FOTO_PATENTES dentro de TICKETS (con fallback en raíz).
 */
function getPhotosFolder_() {
  var folderName = 'FOTO_PATENTES';
  try {
    var parent = DriveApp.getFolderById(APP_CONFIG.DRIVE_IDS.TICKETS_FOLDER);
    var iter = parent.getFoldersByName(folderName);
    if (iter.hasNext()) return iter.next();
    return parent.createFolder(folderName);
  } catch (err) {
    var rootIter = DriveApp.getFoldersByName('ParkPlus_Fotos');
    if (rootIter.hasNext()) return rootIter.next();
    return DriveApp.createFolder('ParkPlus_Fotos');
  }
}

/**
 * Guarda la fotografía de la patente en Google Drive y retorna su referencia.
 */
function savePlatePhotoToDrive_(base64Data, mimeType, idRegistro, patente) {
  if (!base64Data) return '';
  try {
    var cleanBase64 = String(base64Data).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    var safeMime = mimeType || 'image/jpeg';
    var ext = safeMime.indexOf('png') !== -1 ? 'png' : 'jpg';
    var stamp = Utilities.formatDate(new Date(), APP_CONFIG.TIMEZONE, 'HHmmss');
    var fileName = idRegistro + '.FOTO_PATENTE.' + cleanPlate(patente || 'SIN') + '.' + stamp + '.' + ext;
    var blob = Utilities.newBlob(Utilities.base64Decode(cleanBase64), safeMime, fileName);
    var folder = getPhotosFolder_();
    var file = folder.createFile(blob);
    return file.getUrl();
  } catch (err) {
    console.error('No se pudo guardar foto de patente:', err);
    return '';
  }
}

/**
 * Lee una imagen de Drive como data URI base64 usando caché fragmentada (chunks de 85 KB)
 * para respetar el límite de 100 KB por llave de CacheService.
 */
function getCachedDriveImageDataUri_(fileId, cacheKey) {
  var CHUNK_SIZE = 85000;
  var TTL_SECONDS = 21600; // 6 horas
  var cache = CacheService.getScriptCache();

  try {
    var countStr = cache.get(cacheKey + '_count');
    if (countStr) {
      var count = Number(countStr);
      if (count > 0) {
        var keys = [];
        for (var i = 0; i < count; i++) {
          keys.push(cacheKey + '_' + i);
        }
        var chunks = cache.getAll(keys);
        var combined = '';
        var complete = true;
        for (var j = 0; j < count; j++) {
          var part = chunks[cacheKey + '_' + j];
          if (part === undefined || part === null) {
            complete = false;
            break;
          }
          combined += part;
        }
        if (complete && combined) return combined;
      }
    }
  } catch (readErr) {
    // Continuar con lectura directa desde Drive
  }

  try {
    var file = DriveApp.getFileById(fileId);
    var blob = file.getBlob();
    var mime = blob.getContentType() || 'image/png';
    var dataUri = 'data:' + mime + ';base64,' + Utilities.base64Encode(blob.getBytes());

    try {
      var totalChunks = Math.ceil(dataUri.length / CHUNK_SIZE);
      var toPut = {};
      toPut[cacheKey + '_count'] = String(totalChunks);
      for (var k = 0; k < totalChunks; k++) {
        toPut[cacheKey + '_' + k] = dataUri.substring(k * CHUNK_SIZE, (k + 1) * CHUNK_SIZE);
      }
      cache.putAll(toPut, TTL_SECONDS);
    } catch (writeErr) {
      // Si la imagen excede límites de caché total, simplemente devolverla
    }

    return dataUri;
  } catch (err) {
    console.error('No se pudo cargar imagen de Drive (' + fileId + '):', err);
    return '';
  }
}
