// ---- API para la pagina de GitHub (devuelve JSON) ----
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Clave opcional: si existe la propiedad de script CLAVE, todas las peticiones deben traerla.
// (Configuracion del proyecto -> Propiedades de la secuencia de comandos -> CLAVE)
function claveOk_(k) {
  const esperada = PropertiesService.getScriptProperties().getProperty('CLAVE');
  return !esperada || String(k || '') === String(esperada);
}

// GET ?action=libros  |  ?action=metricas&libro=Titulo  |  ?action=resumen
function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    if (!claveOk_(p.k)) return json_({ ok: false, error: 'clave' });
    if (p.action === 'libros') return json_(getReadingBooks());
    if (p.action === 'metricas') return json_(getReadingMetrics(p.libro || ''));
    if (p.action === 'resumen') return json_(getResumen());
    return json_({ ok: true, servicio: 'cronometro-lectura' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

// POST {action:'guardar', id, bookTitle, minutes, progress, kindleFalta, fecha, partes:[{fecha, minutos, avance?}]}
// POST {action:'datosLibro', bookTitle, formato, totalPages, autor} -> guarda
// el formato, las páginas totales y el autor en la pestaña "Libros"
// (la llama la app al confirmar los datos de un libro, o el Excel al
// registrar una lectura nueva).
function doPost(e) {
  try {
    const d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!claveOk_(d.k)) return json_({ ok: false, error: 'clave' });
    if (d.action === 'guardar') {
      const guardada = saveSession(d.bookTitle, d.minutes, d.progress, d.kindleFalta, d.fecha, d.id, d.partes);
      return json_({ ok: true, guardada: guardada });
    }
    if (d.action === 'datosLibro') {
      const guardado = guardarDatosLibro_(d.bookTitle, d.formato, d.totalPages, d.autor);
      return json_({ ok: true, guardado: guardado });
    }
    return json_({ ok: false, error: 'Accion desconocida' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

// Obtener la lista de libros activos (< 100%)
function getReadingBooks() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("Sesiones") || ss.getSheets()[0];
  if (!sheet || sheet.getLastRow() <= 1) return [];

  const lastRow = sheet.getLastRow();
  const data = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
  const booksMap = new Map();

  for (let i = 0; i < data.length; i++) {
    const title = String(data[i][1] || '').trim();
    const progressVal = data[i][3];

    if (title) {
      let progress = 0;
      const exacto = parseAvance_(progressVal);
      if (exacto !== null) {
        progress = Math.round(exacto);
        if (progress >= 100 && exacto < 100) progress = 99; // 99,7 % no es libro terminado
      } else if (booksMap.has(title)) {
        progress = booksMap.get(title);
      }
      booksMap.set(title, progress);
    }
  }

  const datos = getDatosLibros_();
  const books = [];
  booksMap.forEach((progress, title) => {
    if (progress < 100) {
      const libro = {
        title: title,
        author: "En lectura",
        progress: progress
      };
      const d = datos[title.toLowerCase()];
      if (d) {
        if (d.formato) libro.formato = d.formato;
        if (d.totalPages) libro.totalPages = d.totalPages;
        if (d.autor) libro.autor = d.autor;
      }
      books.push(libro);
    }
  });

  // Libros dados de alta en la pestaña "Libros" que aún no tienen sesión
  // (recién registrados en el Excel): aparecen en la lista con 0% para
  // confirmarlos en la app al abrirla por primera vez.
  const conSesion = new Set();
  booksMap.forEach(function(_, t) { conSesion.add(t.toLowerCase()); });
  Object.keys(datos).forEach(function(clave) {
    if (conSesion.has(clave)) return;
    const d = datos[clave];
    const libroNuevo = { title: d.titulo || clave, author: "En lectura", autor: d.autor || "", progress: 0 };
    if (d.formato) libroNuevo.formato = d.formato;
    if (d.totalPages) libroNuevo.totalPages = d.totalPages;
    books.push(libroNuevo);
  });

  return books;
}

// Convierte el valor de la celda Avance a puntos de porcentaje (0-100).
// Acepta números de Sheets (0,53 = 53 %), textos con "%" ("53%") y números
// sueltos ("53"). Devuelve null si la celda está vacía o no es un número.
function parseAvance_(valor) {
  if (valor === null || valor === undefined) return null;
  const original = String(valor).trim();
  const texto = original.replace('%', '').trim();
  if (texto === '') return null;
  const n = Number(texto);
  if (!isFinite(n)) return null;
  if (original.indexOf('%') !== -1) return n;
  return n <= 1 ? n * 100 : n;
}

// Datos del libro desde la pestaña "Libros": A Título | B Formato | C Páginas | D Autor.
// Formato: Kobo, Kindle o Físico. Si un libro no está en "Libros", la app
// usa lo guardado en ese aparato, como hasta ahora.
function getDatosLibros_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("Libros");
  const mapa = {};
  if (!sheet || sheet.getLastRow() <= 1) return mapa;
  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  data.forEach(function(r) {
    const titulo = String(r[0] || '').trim();
    if (!titulo) return;
    const paginas = Number(r[2]);
    mapa[titulo.toLowerCase()] = {
      titulo: titulo,
      formato: String(r[1] || '').trim(),
      autor: String(r[3] || '').trim(),
      totalPages: (isFinite(paginas) && paginas > 0) ? Math.floor(paginas) : 0
    };
  });
  return mapa;
}

// Guarda/actualiza el formato, las páginas totales y el autor de un libro
// en la pestaña "Libros". Solo rellena los valores que vienen; no borra
// lo que ya hay. Crea la pestaña si no existe. La llama la app al confirmar
// los datos de un libro, o el Excel al registrar una lectura nueva.
function guardarDatosLibro_(titulo, formato, totalPages, autor) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName("Libros");
    if (!sheet) {
      sheet = ss.insertSheet("Libros");
      sheet.getRange(1, 1, 1, 4).setValues([["Título", "Formato", "Páginas", "Autor"]]);
    }
    if (!sheet.getRange(1, 4).getValue()) sheet.getRange(1, 4).setValue("Autor");
    const t = String(titulo || '').trim();
    if (!t) throw new Error('Falta el título del libro.');
    const a = String(autor || '').trim();
    const fRaw = String(formato || '').trim().toLowerCase();
    const f = fRaw === 'kobo' ? 'Kobo'
      : fRaw === 'kindle' ? 'Kindle'
      : (fRaw === 'fisico' || fRaw === 'físico') ? 'Físico'
      : String(formato || '').trim();
    const p = Number(totalPages);
    const paginas = (isFinite(p) && p > 0) ? Math.floor(p) : 0;
    const lastRow = sheet.getLastRow();
    let fila = -1;
    if (lastRow > 1) {
      const titulos = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < titulos.length; i++) {
        if (String(titulos[i][0] || '').trim().toLowerCase() === t.toLowerCase()) { fila = i + 2; break; }
      }
    }
    if (fila === -1) {
      sheet.getRange(lastRow + 1, 1, 1, 4).setValues([[t, f, paginas || '', a]]);
    } else {
      if (f) sheet.getRange(fila, 2).setValue(f);
      if (paginas > 0) sheet.getRange(fila, 3).setValue(paginas);
      if (a) sheet.getRange(fila, 4).setValue(a);
    }
    return true;
  } finally {
    lock.releaseLock();
  }
}

// Guardar sesión de lectura (con tiempo de cronómetro o captura manual).
// "fecha" (yyyy-MM-dd) es la fecha de una sesión manual, guardada sin conexión o de clientes antiguos.
// "partes" es opcional: [{ fecha: "yyyy-MM-dd", minutos: 25, avance? }, ...].
// Si ya existe un corte de medianoche para esa fecha, se completa esa fila con
// los minutos de la sesión y se conserva su avance y tiempo Kindle.
// "id" evita duplicados y permite completar una escritura parcial al reintentar:
// si la página reenvía una sesión cuya respuesta se perdió, no se escribe otra vez.
// Devuelve true si guardó y false si esa sesión ya estaba guardada.
const MAX_IDS_RECIENTES = 80;

function saveSession(bookTitle, minutes, progress, kindleFalta, fecha, id, partes) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("Sesiones") || ss.getSheets()[0];
  if (!sheet) throw new Error('No se encontró una hoja para guardar sesiones.');
  const tz = ss.getSpreadsheetTimeZone();

  const titulo = String(bookTitle || '').trim();
  const mins = Number(minutes);
  const sessionId = String(id || '').trim();

  const hoy = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");
  const f = String(fecha || '');
  // Misma regla que las partes: fecha real, como máximo mañana (zonas horarias distintas).
  const fechaUnica = fechaValidaParaParte_(f, hoy) ? f : hoy;

  if (!titulo) throw new Error('Falta el título del libro.');
  if (!isFinite(mins) || mins < 0 || mins > 1440) {
    throw new Error('Los minutos deben estar entre 0 y 1440.');
  }

  // Validar y consolidar las partes por fecha. Se acepta mañana como máximo
  // para tolerar una diferencia de zona horaria entre el dispositivo y la hoja.
  let partesNormalizadas = null;
  if (partes !== undefined && partes !== null) {
    if (!Array.isArray(partes)) {
      throw new Error('El desglose por fecha no es válido.');
    }
    partesNormalizadas = normalizarPartesFecha_(partes, hoy);

    if (partesNormalizadas.length > 3) {
      throw new Error('Una sesión no puede abarcar más de tres fechas.');
    }

    const sumaPartes = partesNormalizadas.reduce(function(suma, parte) {
      return suma + parte.minutos;
    }, 0);
    if (Math.abs(sumaPartes - mins) > 0.000001) {
      throw new Error('La suma del desglose no coincide con los minutos de la sesión.');
    }
  }

  let avance = null;

  if (progress !== undefined && progress !== null &&
      String(progress).trim() !== '') {
    const n = Number(String(progress).replace('%', '').trim());

    if (!isFinite(n) || n < 0 || n > 100) {
      throw new Error('El avance debe estar entre 0 y 100.');
    }

    avance = n;
  } else {
    avance = buscarUltimoAvance_(sheet, titulo);
  }

  const kindle = String(kindleFalta || '').trim();
  let registros;

  if (partesNormalizadas && partesNormalizadas.length) {
    registros = partesNormalizadas.map(function(parte, indice) {
      const esUltimaFecha = indice === partesNormalizadas.length - 1;
      return {
        fecha: parte.fecha,
        minutos: parte.minutos,
        avance: parte.avance !== null && parte.avance !== undefined
          ? parte.avance
          : (esUltimaFecha ? avance : null),
        kindle: esUltimaFecha ? kindle : '',
        id: sessionId ? sessionId + ':' + parte.fecha : ''
      };
    });
  } else {
    registros = [{
      fecha: fechaUnica,
      minutos: mins,
      avance: avance,
      kindle: kindle,
      id: sessionId
    }];
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const props = PropertiesService.getScriptProperties();

    // Compatibilidad con los IDs que ya se guardaban anteriormente.
    let idsRecientes = [];
    try {
      idsRecientes = JSON.parse(
        props.getProperty('idsRecientes') || '[]'
      );
      if (!Array.isArray(idsRecientes)) idsRecientes = [];
    } catch (e) {
      idsRecientes = [];
    }

    let idsHoja = [];
    const ultimaFila = sheet.getLastRow();

    if (ultimaFila >= 2) {
      idsHoja = sheet
        .getRange(2, 6, ultimaFila - 1, 1)
        .getDisplayValues()
        .map(function(row) { return String(row[0]).trim(); });
    }

    // Si este ID ya se guardó con la versión anterior, no volver a registrar
    // la sesión como varias partes.
    if (sessionId && partesNormalizadas && (
      idsRecientes.indexOf(sessionId) !== -1 ||
      idsHoja.indexOf(sessionId) !== -1
    )) {
      return false;
    }

    // Mantener el encabezado de la columna F.
    if (!String(sheet.getRange(1, 6).getDisplayValue()).trim()) {
      sheet.getRange(1, 6).setValue('ID sesión');
    }

    // Si la sesión cruza medianoche, el corte guarda primero el avance y el
    // Kindle en una fila de 0 minutos. Al cerrar la sesión, reutilizamos esa
    // fila incluso si los minutos de ese día redondean a 0.
    const datosHoja = ultimaFila >= 2
      ? sheet.getRange(2, 1, ultimaFila - 1, 6).getValues()
      : [];
    const pendientes = [];
    const idsGuardados = [];
    let cortesCompletados = 0;

    registros.forEach(function(registro) {
      if (registro.id && (
        idsRecientes.indexOf(registro.id) !== -1 ||
        idsHoja.indexOf(registro.id) !== -1
      )) return;

      let filaCorte = -1;
      if (partesNormalizadas && registro.id) {
        const prefijoCorte = 'avance-' + registro.fecha + '-';
        for (let i = datosHoja.length - 1; i >= 0; i--) {
          const fila = datosHoja[i];
          const fechaFila = fila[0] instanceof Date
            ? Utilities.formatDate(fila[0], tz, 'yyyy-MM-dd')
            : String(fila[0] || '').trim().slice(0, 10);
          const tituloFila = String(fila[1] || '').trim().toLowerCase();
          const idFila = String(fila[5] || '').trim();
          const minutosFila = Number(fila[2]) || 0;

          if (fechaFila === registro.fecha &&
              tituloFila === titulo.toLowerCase() &&
              minutosFila === 0 &&
              idFila.indexOf(prefijoCorte) === 0) {
            filaCorte = i;
            break;
          }
        }
      }

      if (filaCorte >= 0) {
        const fila = datosHoja[filaCorte];
        // El avance que viene del cliente está en puntos de porcentaje (53) y se escribe como "53%".
        // El que ya está en la hoja se conserva tal cual: getValues() lo da como número (0.53 = 53 %).
        let avanceGuardado;
        if (registro.avance !== null && registro.avance !== undefined) {
          avanceGuardado = registro.avance + '%';
        } else if (fila[3] !== '' && fila[3] !== null) {
          avanceGuardado = fila[3];
        } else {
          const ultimo = ultimoAvanceEn_(datosHoja, titulo);
          avanceGuardado = ultimo === null ? '' : ultimo + '%';
        }
        const kindleGuardado = String(fila[4] || '').trim() || registro.kindle;
        const filaActualizada = [
          fila[0] || registro.fecha,
          titulo,
          (Number(fila[2]) || 0) + registro.minutos,
          avanceGuardado,
          kindleGuardado,
          registro.id
        ];

        sheet.getRange(filaCorte + 2, 1, 1, 6).setValues([filaActualizada]);
        datosHoja[filaCorte] = filaActualizada;
        idsHoja.push(registro.id);
        idsGuardados.push(registro.id);
        cortesCompletados++;
        return;
      }

      pendientes.push(registro);
    });

    const filas = pendientes.map(function(registro) {
      let avanceFila = registro.avance;

      // En la fila anterior a la fecha final se conserva el último avance
      // conocido del libro, sin copiar el avance nuevo de la sesión.
      if (avanceFila === null || avanceFila === undefined) {
        avanceFila = ultimoAvanceEn_(datosHoja, titulo);
      }

      return [
        registro.fecha,
        titulo,
        registro.minutos,
        avanceFila === null ? '' : avanceFila + '%',
        registro.kindle,
        registro.id
      ];
    });

    if (filas.length) {
      sheet.getRange(sheet.getLastRow() + 1, 1, filas.length, 6).setValues(filas);
    }

    pendientes.forEach(function(registro) {
      if (registro.id) idsGuardados.push(registro.id);
    });

    if (!idsGuardados.length && !cortesCompletados) return false;

    idsGuardados.forEach(function(registroId) {
      if (idsRecientes.indexOf(registroId) === -1) idsRecientes.push(registroId);
    });

    // Las propiedades del script admiten ~9 KB por valor: con IDs de ~50
    // caracteres, 200 no caben. La columna F de la hoja es la defensa
    // principal contra duplicados; esto solo es un respaldo, y un fallo aquí
    // no debe reportar error cuando las filas ya se escribieron.
    if (idsGuardados.length) {
      try {
        props.setProperty(
          'idsRecientes',
          JSON.stringify(idsRecientes.slice(-MAX_IDS_RECIENTES))
        );
      } catch (err) {
        console.warn('No se pudo guardar idsRecientes: ' + err);
      }
    }

    return true;
  } finally {
    lock.releaseLock();
  }
}

// Consolida minutos enteros por fecha y valida fechas reales.
// La app envía una fila por cada día con tiempo activo, incluso si la parte
// de ese día redondea a 0 minutos, para que el avance final quede en su fecha.
function normalizarPartesFecha_(partes, hoy) {
  const porFecha = {};

  partes.forEach(function(parte) {
    const fecha = String((parte && parte.fecha) || '').trim();
    const minutos = Number(parte && parte.minutos);
    let avance = null;

    if (parte && parte.avance !== undefined && parte.avance !== null &&
        String(parte.avance).trim() !== '') {
      const n = Number(String(parte.avance).replace('%', '').trim());
      if (!isFinite(n) || n < 0 || n > 100) {
        throw new Error('El avance de una parte debe estar entre 0 y 100.');
      }
      avance = n;
    }

    if (!fechaValidaParaParte_(fecha, hoy)) {
      throw new Error('La fecha de una parte de la sesión no es válida.');
    }
    if (!isFinite(minutos) || minutos < 0 || !Number.isInteger(minutos) || minutos > 1440) {
      throw new Error('Los minutos de una parte deben ser un entero entre 0 y 1440.');
    }

    if (!porFecha[fecha]) {
      porFecha[fecha] = { fecha: fecha, minutos: 0, avance: null };
    }
    porFecha[fecha].minutos += minutos;
    if (avance !== null) porFecha[fecha].avance = avance;
  });

  return Object.keys(porFecha).sort().map(function(fecha) { return porFecha[fecha]; });
}

function fechaValidaParaParte_(fecha, hoy) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;

  const p = fecha.split('-').map(Number);
  const utc = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  if (utc.getUTCFullYear() !== p[0] ||
      utc.getUTCMonth() + 1 !== p[1] ||
      utc.getUTCDate() !== p[2]) {
    return false;
  }

  const max = new Date(Date.UTC(Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7)) - 1, Number(hoy.slice(8, 10))));
  max.setUTCDate(max.getUTCDate() + 1);
  const maxFecha = max.getUTCFullYear() + '-' +
    String(max.getUTCMonth() + 1).padStart(2, '0') + '-' +
    String(max.getUTCDate()).padStart(2, '0');

  return fecha <= maxFecha;
}

// Último avance (en puntos de porcentaje) registrado para el libro, o null.
// "filas" son las filas de datos de la hoja, sin el encabezado.
function ultimoAvanceEn_(filas, titulo) {
  const objetivo = String(titulo).trim().toLowerCase();
  for (let i = filas.length - 1; i >= 0; i--) {
    if (String(filas[i][1] || '').trim().toLowerCase() === objetivo && filas[i][3] !== '') {
      return parseAvance_(filas[i][3]);
    }
  }
  return null;
}

function buscarUltimoAvance_(sheet, titulo) {
  const ultima = sheet.getLastRow();
  if (ultima < 2) return null;
  return ultimoAvanceEn_(sheet.getRange(2, 1, ultima - 1, 4).getValues(), titulo);
}

function probarDuplicado() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const hoja = ss.getSheetByName("Sesiones") || ss.getSheets()[0];

  const ultimaFilaAntes = hoja.getLastRow();

  if (ultimaFilaAntes < 2) {
    throw new Error("No hay sesiones para probar.");
  }

  const fila = hoja.getRange(ultimaFilaAntes, 1, 1, 6).getValues()[0];
  const id = String(fila[5] || "").trim();

  if (!id) {
    throw new Error(
      "La última fila no tiene ID en la columna F."
    );
  }

  Logger.log("ID que vamos a probar: " + id);

  const tz = ss.getSpreadsheetTimeZone();
  const fecha = fila[0] instanceof Date
    ? Utilities.formatDate(fila[0], tz, "yyyy-MM-dd")
    : String(fila[0] || '').slice(0, 10);

  const resultado = saveSession(
    fila[1],                // título
    fila[2],                // minutos
    parseAvance_(fila[3]),  // avance en puntos de porcentaje, como lo manda la app
    fila[4],                // Kindle
    fecha,                  // fecha yyyy-MM-dd
    id                      // el mismo ID existente
  );

  const ultimaFilaDespues = hoja.getLastRow();

  Logger.log("Resultado de saveSession: " + resultado);
  Logger.log("Última fila antes: " + ultimaFilaAntes);
  Logger.log("Última fila después: " + ultimaFilaDespues);

  if (resultado === false && ultimaFilaAntes === ultimaFilaDespues) {
    Logger.log("PRUEBA CORRECTA: el duplicado fue bloqueado.");
  } else {
    Logger.log("REVISAR: el resultado no fue el esperado.");
  }
}


// Obtener métricas filtradas por el libro seleccionado
// avgDaily = minutos totales / dias distintos en que se leyo ese libro (no dias de calendario)
// Las sesiones de 0 minutos (alta del libro) no cuentan.
// ultimaSesion = fecha yyyy-MM-dd de la última sesión del libro (o null si no tiene).
function getReadingMetrics(bookTitle) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("Sesiones") || ss.getSheets()[0];

  if (!sheet || sheet.getLastRow() <= 1 || !bookTitle) {
    return { totalMinutes: 0, avgDaily: 0, ultimaSesion: null };
  }

  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  let totalMinutes = 0;
  const uniqueDays = new Set();
  let ultimaSesion = null;

  const targetTitle = String(bookTitle).trim().toLowerCase();

  for (let i = 0; i < data.length; i++) {
    const rawDate = data[i][0];
    const title = String(data[i][1] || '').trim().toLowerCase();
    const mins = Number(data[i][2]) || 0;

    if (title === targetTitle) {
      if (rawDate) {
        const formattedDate = (rawDate instanceof Date)
          ? Utilities.formatDate(rawDate, ss.getSpreadsheetTimeZone(), "yyyy-MM-dd")
          : String(rawDate).slice(0, 10);
        if (!ultimaSesion || formattedDate > ultimaSesion) ultimaSesion = formattedDate;
      }
      if (mins > 0) {
        totalMinutes += mins;
        if (rawDate) {
          const formattedDate = (rawDate instanceof Date)
            ? Utilities.formatDate(rawDate, ss.getSpreadsheetTimeZone(), "yyyy-MM-dd")
            : String(rawDate);
          uniqueDays.add(formattedDate);
        }
      }
    }
  }

  const avgDaily = uniqueDays.size > 0 ? Math.round(totalMinutes / uniqueDays.size) : 0;

  return {
    totalMinutes: totalMinutes,
    avgDaily: avgDaily,
    ultimaSesion: ultimaSesion
  };
}

// Resumen para "Mi ritmo": minutos por dia (todo el historial, todos los libros)
// y libros terminados (100 %) en el año actual segun esta hoja.
function getResumen() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("Sesiones") || ss.getSheets()[0];
  const tz = ss.getSpreadsheetTimeZone();
  const hoy = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");
  const anio = Number(hoy.slice(0, 4));
  const res = { anio: anio, dias: {}, diasPaginas: {}, terminados: 0 };
  if (!sheet || sheet.getLastRow() <= 1) return res;

  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  const filas = data.map(function(r, i) {
    if (!r[0]) return null;
    const f = (r[0] instanceof Date) ? Utilities.formatDate(r[0], tz, "yyyy-MM-dd") : String(r[0]);
    const p = parseAvance_(r[3]) || 0;
    return { i: i, f: f, titulo: String(r[1]).trim(), mins: Number(r[2]) || 0, p: p };
  }).filter(function(x) { return x !== null; });

  const terminados = {};
  filas.forEach(function(x) {
    if (x.mins > 0) res.dias[x.f] = (res.dias[x.f] || 0) + x.mins;
    if (x.p >= 100 && x.f.slice(0, 4) === String(anio)) terminados[x.titulo.toLowerCase()] = true;
  });

  // Páginas por día: del avance de cada sesión (avance - avance anterior del
  // mismo libro) por las páginas totales del libro. Las filas se ordenan por
  // fecha para que una sesión enviada tarde no se coma las páginas de otra.
  // Solo sube el avance: un avance menor es una corrección y no suma. Los
  // trozos de una sesión partida solo traen avance en el último, así no se
  // cuenta doble. Sin páginas totales del libro, ese libro no suma.
  const libros = getDatosLibros_();
  const ultimoAvance = {};
  filas.slice().sort(function(a, b) {
    return a.f < b.f ? -1 : (a.f > b.f ? 1 : a.i - b.i);
  }).forEach(function(x) {
    if (x.p <= 0) return;
    const clave = x.titulo.toLowerCase();
    const tp = (libros[clave] && Number(libros[clave].totalPages)) || 0;
    const prev = ultimoAvance[clave] || 0;
    if (tp > 0 && x.p > prev) {
      res.diasPaginas[x.f] = (res.diasPaginas[x.f] || 0) + (x.p - prev) / 100 * tp;
    }
    if (x.p > prev) ultimoAvance[clave] = x.p;
  });

  // Promedio ponderado de libros con páginas y minutos registrados.
  // Usa el mismo avance máximo por libro que el cálculo de páginas diarias.
  const minutosPorLibro = {};
  filas.forEach(function(x) {
    const clave = x.titulo.toLowerCase();
    if (clave && x.mins > 0) minutosPorLibro[clave] = (minutosPorLibro[clave] || 0) + x.mins;
  });
  const ritmoHistorico = { paginas: 0, minutos: 0 };
  Object.keys(ultimoAvance).forEach(function(clave) {
    const tp = (libros[clave] && Number(libros[clave].totalPages)) || 0;
    if (tp > 0 && minutosPorLibro[clave] > 0) {
      ritmoHistorico.paginas += ultimoAvance[clave] / 100 * tp;
      ritmoHistorico.minutos += minutosPorLibro[clave];
    }
  });
  res.ritmoHistorico = ritmoHistorico;
  res.terminados = Object.keys(terminados).length;
  return res;
}

// Ejecutar UNA sola vez desde el editor (botón ▶): crea la pestaña "Libros"
// con los libros que ya tienen sesiones, para solo llenar Formato y Páginas.
function crearPestanaLibros() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName("Libros");
  if (!sheet) {
    sheet = ss.insertSheet("Libros");
    sheet.getRange(1, 1, 1, 4).setValues([["Título", "Formato", "Páginas", "Autor"]]);
  }
  const existentes = {};
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().forEach(function(r) {
      existentes[String(r[0] || '').trim().toLowerCase()] = true;
    });
  }
  const nuevos = getReadingBooks()
    .map(function(b) { return [b.title]; })
    .filter(function(r) { return !existentes[r[0].toLowerCase()]; });
  if (nuevos.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, nuevos.length, 1).setValues(nuevos);
  }
}

