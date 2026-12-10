// Exportação de tabelas: CSV (padrão brasileiro, ";" e vírgula decimal) e XLSX (Excel),
// sem bibliotecas. Uma tabela é uma lista de linhas; a primeira é o cabeçalho. Números
// ficam como números (no XLSX, somáveis); o resto vira texto.
const numero = (v) => typeof v === "number" && Number.isFinite(v);
const arredondar = (n) => Math.round(n * 1e6) / 1e6;

export function csvTabela(linhas) {
  const cel = (v) => {
    if (numero(v)) return String(arredondar(v)).replace(".", ",");
    let s = v === null || v === undefined ? "" : String(v);
    // Evita que o Excel interprete o texto como fórmula.
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\uFEFF" + linhas.map((l) => l.map(cel).join(";")).join("\r\n");
}

// ------------------------------------------------------------------------------ XLSX ---
const esc = (s) =>
  String(s)
    // Remove caracteres de controle que o XML não aceita.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function coluna(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function nomeAba(nome, usados) {
  let n = String(nome || "Planilha").replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || "Planilha";
  for (let i = 2; usados.has(n.toLowerCase()); i++) n = `${n.slice(0, 28)} ${i}`;
  usados.add(n.toLowerCase());
  return n;
}

function planilhaXml(linhas) {
  const larguras = [];
  for (const l of linhas) l.forEach((v, i) => (larguras[i] = Math.min(60, Math.max(larguras[i] || 8, String(v ?? "").length + 2))));
  const cols = larguras.length ? `<cols>${larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  const rows = linhas
    .map((l, r) => {
      const cels = l
        .map((v, c) => {
          if (v === null || v === undefined || v === "") return "";
          const ref = `${coluna(c)}${r + 1}`;
          const estilo = r === 0 ? ' s="1"' : "";
          if (numero(v)) return `<c r="${ref}"${estilo}><v>${arredondar(v)}</v></c>`;
          return `<c r="${ref}" t="inlineStr"${estilo}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cels}</row>`;
    })
    .join("");
  const congelar = linhas.length > 1 ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${congelar}${cols}<sheetData>${rows}</sheetData></worksheet>`;
}

// abas: [{ nome, linhas }]. Devolve os bytes do arquivo .xlsx.
export function gerarXlsx(abas) {
  const usados = new Set();
  const nomes = abas.map((a) => nomeAba(a.nome, usados));
  const arquivos = [
    [
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${abas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    ],
    [
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ],
    [
      "xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nomes.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${abas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${abas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    [
      "xl/styles.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0" xfId="0"/><xf fontId="1" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    ],
    ...abas.map((a, i) => [`xl/worksheets/sheet${i + 1}.xml`, planilhaXml(a.linhas)]),
  ];
  return zip(arquivos.map(([nome, texto]) => [nome, new TextEncoder().encode(texto)]));
}

// ------------------------------------------------------------------- ZIP (sem compressão) ---
let TABELA;
function crc32(bytes) {
  if (!TABELA) {
    TABELA = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      TABELA[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of bytes) c = TABELA[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(arquivos) {
  const partes = [];
  const central = [];
  let pos = 0;
  const cab = (tam) => {
    const b = new Uint8Array(tam);
    return { b, v: new DataView(b.buffer) };
  };
  for (const [nome, dados] of arquivos) {
    const n = new TextEncoder().encode(nome);
    const crc = crc32(dados);
    const l = cab(30);
    l.v.setUint32(0, 0x04034b50, true);
    l.v.setUint16(4, 20, true);
    l.v.setUint16(6, 0x0800, true); // nomes em UTF-8
    l.v.setUint16(10, 0, true);
    l.v.setUint16(12, 0x21, true); // 1980-01-01
    l.v.setUint32(14, crc, true);
    l.v.setUint32(18, dados.length, true);
    l.v.setUint32(22, dados.length, true);
    l.v.setUint16(26, n.length, true);
    partes.push(l.b, n, dados);
    const c = cab(46);
    c.v.setUint32(0, 0x02014b50, true);
    c.v.setUint16(4, 20, true);
    c.v.setUint16(6, 20, true);
    c.v.setUint16(8, 0x0800, true);
    c.v.setUint16(14, 0x21, true);
    c.v.setUint32(16, crc, true);
    c.v.setUint32(20, dados.length, true);
    c.v.setUint32(24, dados.length, true);
    c.v.setUint16(28, n.length, true);
    c.v.setUint32(42, pos, true);
    central.push(c.b, n);
    pos += 30 + n.length + dados.length;
  }
  const tamCentral = central.reduce((a, b) => a + b.length, 0);
  const fim = cab(22);
  fim.v.setUint32(0, 0x06054b50, true);
  fim.v.setUint16(8, arquivos.length, true);
  fim.v.setUint16(10, arquivos.length, true);
  fim.v.setUint32(12, tamCentral, true);
  fim.v.setUint32(16, pos, true);
  const todas = [...partes, ...central, fim.b];
  const out = new Uint8Array(todas.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const p of todas) out.set(p, o), (o += p.length);
  return out;
}
