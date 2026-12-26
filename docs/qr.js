/**
 * ParkPlus — Generador compacto de códigos QR (SVG inline, 100% offline).
 * Basado en ISO/IEC 18004 (Byte mode, ECC Level L, Versiones 1 a 4).
 */
(function (global) {
  'use strict';

  // Tablas GF(256) con polinomio primitivo 0x11d
  var EXP = new Array(512);
  var LOG = new Array(256);
  (function initGf() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function polyMul(p, q) {
    var r = new Array(p.length + q.length - 1).fill(0);
    for (var i = 0; i < p.length; i++) {
      for (var j = 0; j < q.length; j++) {
        r[i + j] ^= gfMul(p[i], q[j]);
      }
    }
    return r;
  }

  function rsGenerator(degree) {
    var g = [1];
    for (var i = 0; i < degree; i++) {
      g = polyMul(g, [1, EXP[i]]);
    }
    return g;
  }

  function rsEncode(data, ecLen) {
    var gen = rsGenerator(ecLen);
    var res = new Array(ecLen).fill(0);
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ res[0];
      res.shift();
      res.push(0);
      for (var j = 0; j < ecLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return res;
  }

  // Especificaciones Version 1-4, ECC-L (1 bloque RS)
  var SPECS = [
    null,
    { size: 21, dataCw: 19, ecCw: 7, maxBytes: 17, align: [] },
    { size: 25, dataCw: 34, ecCw: 10, maxBytes: 32, align: [6, 18] },
    { size: 29, dataCw: 55, ecCw: 15, maxBytes: 53, align: [6, 22] },
    { size: 33, dataCw: 80, ecCw: 20, maxBytes: 78, align: [6, 26] }
  ];

  // Format Info precalculado para ECC-L (01) y máscaras 0..7 (con XOR 101010000010010)
  var FORMAT_INFO_L = [
    0x77c4, 0x72f3, 0x7daa, 0x789d,
    0x662f, 0x6318, 0x6c41, 0x6976
  ];

  function toUtf8Bytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  function makeMatrix(text) {
    var bytes = toUtf8Bytes(String(text || ''));
    var ver = 0;
    for (var v = 1; v < SPECS.length; v++) {
      if (bytes.length <= SPECS[v].maxBytes) { ver = v; break; }
    }
    if (!ver) return null;

    var spec = SPECS[ver];
    var bits = [];
    function pushBits(val, len) {
      for (var i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    }

    // Mode 0100 (Byte) + Length (8 bits para V1-V9) + Data + Terminator
    pushBits(4, 4);
    pushBits(bytes.length, 8);
    for (var i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
    var totalDataBits = spec.dataCw * 8;
    var termLen = Math.min(4, totalDataBits - bits.length);
    pushBits(0, termLen);
    while (bits.length % 8 !== 0) bits.push(0);

    var dataCw = [];
    for (var b = 0; b < bits.length; b += 8) {
      var byteVal = 0;
      for (var k = 0; k < 8; k++) byteVal = (byteVal << 1) | bits[b + k];
      dataCw.push(byteVal);
    }
    var padBytes = [0xec, 0x11];
    var p = 0;
    while (dataCw.length < spec.dataCw) {
      dataCw.push(padBytes[p % 2]);
      p++;
    }

    var ecCw = rsEncode(dataCw, spec.ecCw);
    var codewords = dataCw.concat(ecCw);

    var size = spec.size;
    var mod = [];
    var isFunc = [];
    for (var r = 0; r < size; r++) {
      mod.push(new Array(size).fill(0));
      isFunc.push(new Array(size).fill(false));
    }

    function setFunc(r, c, val) {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      mod[r][c] = val ? 1 : 0;
      isFunc[r][c] = true;
    }

    function drawFinder(top, left) {
      for (var r = -1; r <= 7; r++) {
        for (var c = -1; c <= 7; c++) {
          var rr = top + r, cc = left + c;
          if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
          var on = (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
                   (c >= 0 && c <= 6 && (r === 0 || r === 6)) ||
                   (r >= 2 && r <= 4 && c >= 2 && c <= 4);
          setFunc(rr, cc, on);
        }
      }
    }

    function drawAlign(cr, cc) {
      for (var r = -2; r <= 2; r++) {
        for (var c = -2; c <= 2; c++) {
          var on = Math.max(Math.abs(r), Math.abs(c)) !== 1;
          setFunc(cr + r, cc + c, on);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    if (spec.align.length >= 2) {
      drawAlign(spec.align[1], spec.align[1]);
    }

    // Timing patterns
    for (var t = 8; t < size - 8; t++) {
      setFunc(6, t, t % 2 === 0);
      setFunc(t, 6, t % 2 === 0);
    }

    // Dark module
    setFunc(size - 8, 8, 1);

    // Reserve format info modules
    for (var fi = 0; fi < 9; fi++) {
      if (!isFunc[8][fi]) setFunc(8, fi, 0);
      if (!isFunc[fi][8]) setFunc(fi, 8, 0);
    }
    for (var fj = 0; fj < 8; fj++) {
      if (!isFunc[8][size - 1 - fj]) setFunc(8, size - 1 - fj, 0);
      if (!isFunc[size - 1 - fj][8]) setFunc(size - 1 - fj, 8, 0);
    }

    // Place data bits (zigzag from bottom-right)
    var cwBits = [];
    for (var ci = 0; ci < codewords.length; ci++) {
      for (var cb = 7; cb >= 0; cb--) cwBits.push((codewords[ci] >> cb) & 1);
    }
    var bitIdx = 0;
    var upward = true;
    for (var col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (var step = 0; step < size; step++) {
        var row = upward ? (size - 1 - step) : step;
        for (var dx = 0; dx < 2; dx++) {
          var cc = col - dx;
          if (!isFunc[row][cc]) {
            mod[row][cc] = bitIdx < cwBits.length ? cwBits[bitIdx] : 0;
            bitIdx++;
          }
        }
      }
      upward = !upward;
    }

    // Evaluate masks 0..7 and pick lowest penalty
    function maskBit(mask, r, c) {
      switch (mask) {
        case 0: return (r + c) % 2 === 0;
        case 1: return r % 2 === 0;
        case 2: return c % 3 === 0;
        case 3: return (r + c) % 3 === 0;
        case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
        case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
        case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      }
      return false;
    }

    function applyFormat(mat, mask) {
      var info = FORMAT_INFO_L[mask];
      // ISO/IEC 18004 §7.9: bit 14 (MSB) en (8,0), bit 0 (LSB) en (0,8)
      for (var i = 0; i < 6; i++) mat[8][i] = (info >> (14 - i)) & 1;
      mat[8][7] = (info >> 8) & 1;
      mat[8][8] = (info >> 7) & 1;
      mat[7][8] = (info >> 6) & 1;
      for (var j = 0; j < 6; j++) mat[5 - j][8] = (info >> (5 - j)) & 1;

      // Segunda copia: bit 14 (MSB) en (size-1,8) subiendo a bit 8 en (size-7,8);
      // bit 7 en (8,size-8) yendo a la derecha hasta bit 0 (LSB) en (8,size-1).
      for (var k = 0; k < 7; k++) mat[size - 1 - k][8] = (info >> (14 - k)) & 1;
      for (var m = 0; m < 8; m++) mat[8][size - 8 + m] = (info >> (7 - m)) & 1;
      mat[size - 8][8] = 1;
    }

    function penalty(mat) {
      var score = 0;
      for (var r = 0; r < size; r++) {
        var run = 1;
        for (var c = 1; c < size; c++) {
          if (mat[r][c] === mat[r][c - 1]) {
            run++;
            if (run === 5) score += 3;
            else if (run > 5) score += 1;
          } else run = 1;
        }
      }
      for (var c2 = 0; c2 < size; c2++) {
        var run2 = 1;
        for (var r2 = 1; r2 < size; r2++) {
          if (mat[r2][c2] === mat[r2 - 1][c2]) {
            run2++;
            if (run2 === 5) score += 3;
            else if (run2 > 5) score += 1;
          } else run2 = 1;
        }
      }
      for (var r3 = 0; r3 < size - 1; r3++) {
        for (var c3 = 0; c3 < size - 1; c3++) {
          var s = mat[r3][c3] + mat[r3][c3 + 1] + mat[r3 + 1][c3] + mat[r3 + 1][c3 + 1];
          if (s === 0 || s === 4) score += 3;
        }
      }
      return score;
    }

    var bestMat = null;
    var bestScore = Infinity;
    for (var m = 0; m < 8; m++) {
      var clone = mod.map(function (row) { return row.slice(); });
      for (var rr = 0; rr < size; rr++) {
        for (var cc = 0; cc < size; cc++) {
          if (!isFunc[rr][cc] && maskBit(m, rr, cc)) {
            clone[rr][cc] ^= 1;
          }
        }
      }
      applyFormat(clone, m);
      var sc = penalty(clone);
      if (sc < bestScore) {
        bestScore = sc;
        bestMat = clone;
      }
    }

    return { size: size, modules: bestMat };
  }

  function createQrSvg(text, pxSize) {
    var qr = makeMatrix(text);
    if (!qr) {
      var safeUrl = 'https://quickchart.io/qr?text=' + encodeURIComponent(String(text || '')) + '&size=' + (pxSize || 200);
      return '<img src="' + safeUrl + '" alt="QR" width="' + (pxSize || 180) + '" height="' + (pxSize || 180) + '" style="display:block;margin:0 auto;" />';
    }
    var quiet = 2;
    var dim = qr.size + quiet * 2;
    var path = '';
    for (var r = 0; r < qr.size; r++) {
      for (var c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          path += 'M' + (c + quiet) + ',' + (r + quiet) + 'h1v1h-1z';
        }
      }
    }
    var sz = pxSize || 180;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim + '" width="' + sz + '" height="' + sz + '" shape-rendering="crispEdges" style="display:block;margin:0 auto;background:#fff;">' +
      '<rect width="100%" height="100%" fill="#ffffff"/>' +
      '<path d="' + path + '" fill="#000000"/>' +
      '</svg>';
  }

  global.ParkPlusQR = {
    makeMatrix: makeMatrix,
    createQrSvg: createQrSvg
  };
})(typeof window !== 'undefined' ? window : this);
