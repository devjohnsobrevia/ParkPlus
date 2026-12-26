/**
 * ParkPlus PWA — Service Worker
 * Cache-first para logos e iconos; network-first con respaldo offline para app shell.
 * Nunca intercepta llamadas POST ni requests hacia Apps Script.
 */
'use strict';

var CACHE_NAME = 'parkplus-pwa-v1';
var PRECACHE_URLS = [
  './',
  './index.html',
  './styles.css',
  './qr.js',
  './config.js',
  './app.js',
  './manifest.json',
  './assets/LOGO_PARK_PLUS.jpeg',
  './assets/LOGO_BW.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(PRECACHE_URLS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          if (key.indexOf('parkplus-pwa-') === 0 && key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return null;
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  // Solo interceptar mismo origen; nunca tocar Google Apps Script ni externos
  if (url.origin !== self.location.origin) return;

  var isStaticMedia = url.pathname.indexOf('/assets/') !== -1 || url.pathname.indexOf('/icons/') !== -1;

  if (isStaticMedia) {
    // Cache-first para imágenes e iconos
    event.respondWith(
      caches.match(req).then(function (cached) {
        if (cached) return cached;
        return fetch(req).then(function (resp) {
          if (resp && resp.status === 200) {
            var copy = resp.clone();
            caches.open(CACHE_NAME).then(function (c) { c.put(req, copy); });
          }
          return resp;
        });
      })
    );
    return;
  }

  // Network-first para HTML/CSS/JS/manifest (actualización automática al publicar cambios)
  event.respondWith(
    fetch(req).then(function (resp) {
      if (resp && resp.status === 200) {
        var copy = resp.clone();
        caches.open(CACHE_NAME).then(function (c) { c.put(req, copy); });
      }
      return resp;
    }).catch(function () {
      return caches.match(req).then(function (cached) {
        return cached || caches.match('./index.html');
      });
    })
  );
});
