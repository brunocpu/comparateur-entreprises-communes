// Extraction d'un fichier ZIP et lecture du CSV en flux, sans dépendance :
// la décompression s'appuie sur DecompressionStream('deflate-raw').
//
// Les ZIP de l'API Melodi utilisent un descripteur de données (bit 3 des
// indicateurs) : les tailles ne figurent pas dans les en-têtes locaux mais après
// les données compressées. Les positions et les tailles sont donc lues dans le
// répertoire central, en fin d'archive.

const SIG_EOCD  = 0x06054b50;
const SIG_CDFH  = 0x02014b50;
const SIG_LFH   = 0x04034b50;

// Localise l'enregistrement de fin du répertoire central (EOCD), suivi d'un
// commentaire facultatif de 65 535 octets au plus.
function findEOCD(buffer) {
  const dv = new DataView(buffer);
  const len = buffer.byteLength;
  const scanStart = Math.max(0, len - 65557); // 22 (EOCD) + 65535 (commentaire)
  for (let i = len - 22; i >= scanStart; i--) {
    if (dv.getUint32(i, true) === SIG_EOCD) {
      // Contrôle : le commentaire doit se terminer exactement à la fin du fichier.
      const commentLen = dv.getUint16(i + 20, true);
      if (i + 22 + commentLen === len) return i;
    }
  }
  throw new Error('ZIP : End of Central Directory introuvable');
}

// Lit le répertoire central → tableau de { filename, method, csize, lfhOffset }.
function parseCentralDirectory(buffer) {
  const dv = new DataView(buffer);
  const eocd = findEOCD(buffer);
  const totalEntries = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);

  // Marqueur ZIP64 (archives de plus de 4 Go), non pris en charge.
  if (cdOffset === 0xffffffff) {
    throw new Error('ZIP64 non supporté');
  }

  const entries = [];
  let p = cdOffset;
  const cdEnd = cdOffset + cdSize;
  for (let i = 0; i < totalEntries && p < cdEnd; i++) {
    if (dv.getUint32(p, true) !== SIG_CDFH) {
      throw new Error(`Central directory: signature manquante à offset ${p}`);
    }
    const method  = dv.getUint16(p + 10, true);
    const csize   = dv.getUint32(p + 20, true);
    const namelen = dv.getUint16(p + 28, true);
    const extralen = dv.getUint16(p + 30, true);
    const commentlen = dv.getUint16(p + 32, true);
    const lfhOffset = dv.getUint32(p + 42, true);
    const filename = new TextDecoder('utf-8').decode(
      new Uint8Array(buffer, p + 46, namelen)
    );
    entries.push({ filename, method, csize, lfhOffset });
    p += 46 + namelen + extralen + commentlen;
  }
  return entries;
}

// Position du début des données compressées d'un fichier, d'après son en-tête
// local.
function dataOffsetOf(buffer, lfhOffset) {
  const dv = new DataView(buffer);
  if (dv.getUint32(lfhOffset, true) !== SIG_LFH) {
    throw new Error(`Local file header attendu à offset ${lfhOffset}`);
  }
  const namelen = dv.getUint16(lfhOffset + 26, true);
  const extralen = dv.getUint16(lfhOffset + 28, true);
  return lfhOffset + 30 + namelen + extralen;
}

// Décompresse des octets « deflate » en un flux de lignes UTF-8, sans leurs
// caractères de fin de ligne.
function inflateToLines(compressedBytes, method) {
  if (method === 0) {
    // Méthode 0 : données non compressées.
    return new ReadableStream({
      start(controller) {
        const text = new TextDecoder('utf-8').decode(compressedBytes);
        let start = 0;
        for (let i = 0; i < text.length; i++) {
          if (text.charCodeAt(i) === 10) {
            let s = text.slice(start, i);
            if (s.length && s.charCodeAt(s.length - 1) === 13) s = s.slice(0, -1);
            controller.enqueue(s);
            start = i + 1;
          }
        }
        if (start < text.length) {
          let s = text.slice(start);
          if (s.length && s.charCodeAt(s.length - 1) === 13) s = s.slice(0, -1);
          controller.enqueue(s);
        }
        controller.close();
      }
    });
  }
  if (method !== 8) throw new Error(`Méthode ZIP ${method} non supportée`);

  const inflated = new Blob([compressedBytes]).stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .pipeThrough(new TextDecoderStream('utf-8'));

  let buf = '';
  return new ReadableStream({
    async start(controller) {
      const reader = inflated.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          let i = 0;
          while (true) {
            const j = buf.indexOf('\n', i);
            if (j < 0) break;
            let line = buf.slice(i, j);
            if (line.length && line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
            controller.enqueue(line);
            i = j + 1;
          }
          buf = buf.slice(i);
        }
        if (buf) {
          if (buf.length && buf.charCodeAt(buf.length - 1) === 13) buf = buf.slice(0, -1);
          controller.enqueue(buf);
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    }
  });
}

// Lit en flux les lignes d'un CSV contenu dans un ZIP.
//
// `zipBuffer`       : ArrayBuffer du ZIP complet
// `filenamePattern` : expression régulière désignant le fichier à lire
// `handlers` :
//   onHeader(header, headerIdx)  appelé une fois, avant les données ; `headerIdx`
//                                associe chaque nom de colonne à sa position
//   onRow(row, idx)              appelé pour chaque ligne de données
//   onProgress(rowCount)         facultatif, appelé périodiquement
export async function streamCsvFromZip(zipBuffer, filenamePattern, handlers) {
  const { onHeader, onRow, onProgress } = handlers;
  const entries = parseCentralDirectory(zipBuffer);
  const entry = entries.find(e => filenamePattern.test(e.filename));
  if (!entry) {
    throw new Error(`Aucune entrée ${filenamePattern} dans le ZIP (entrées : ${entries.map(e => e.filename).join(', ')})`);
  }

  const dataStart = dataOffsetOf(zipBuffer, entry.lfhOffset);
  const compressed = new Uint8Array(zipBuffer, dataStart, entry.csize);

  const stream = inflateToLines(compressed, entry.method);
  const reader = stream.getReader();

  let header = null;
  let count = 0;
  const progressEvery = 50000;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (!header) {
      header = parseCsvLine(value);
      if (onHeader) onHeader(header, headerIndex(header));
      continue;
    }
    if (onRow) onRow(parseCsvLine(value), count);
    count++;
    if (onProgress && (count % progressEvery === 0)) onProgress(count);
  }
  if (onProgress) onProgress(count);
  return { header, count };
}

// Découpe une ligne de CSV. Les exports Melodi séparent les champs par « ; »,
// avec des guillemets autour des chaînes. La fonction suppose qu'aucun champ ne
// contient de « ; » ni de saut de ligne.
export function parseCsvLine(line) {
  const parts = line.split(';');
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i];
    if (s.length >= 2 && s.charCodeAt(0) === 34 && s.charCodeAt(s.length - 1) === 34) {
      parts[i] = s.slice(1, -1);
    }
  }
  return parts;
}

// Associe chaque nom de colonne à sa position.
export function headerIndex(header) {
  const idx = {};
  header.forEach((h, i) => { idx[h] = i; });
  return idx;
}
