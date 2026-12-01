import { validateHexColor } from './security';
import { AuditItem } from '../types';

/**
 * Converte string UTF-8 para bytes WinAnsi (Cp1252) para fontes PDF Type1 padrão (Helvetica),
 * preservando acentuação em português (á, é, í, ó, ú, ã, õ, ç, º, etc.).
 */
function toWinAnsiBytes(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 32 && code <= 126) {
      bytes.push(code);
    } else if (code >= 160 && code <= 255) {
      bytes.push(code);
    } else if (code === 8226) {
      bytes.push(149); // bullet •
    } else if (code === 8211 || code === 8212) {
      bytes.push(45); // hyphen -
    } else {
      bytes.push(63); // '?'
    }
  }
  return bytes;
}

function encodePdfLiteral(text: string): string {
  // Octal escapes keep the content stream ASCII while preserving WinAnsi glyphs.
  return toWinAnsiBytes(text)
    .map(byte => {
      if (byte === 40 || byte === 41 || byte === 92) return '\\' + String.fromCharCode(byte);
      if (byte > 126) return '\\' + byte.toString(8).padStart(3, '0');
      return String.fromCharCode(byte);
    })
    .join('');
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return [''];
  const limit = Math.max(4, maxChars);
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    if ((current ? current.length + 1 : 0) + w.length <= limit) {
      current = current ? `${current} ${w}` : w;
    } else {
      if (current) lines.push(current);
      let remainder = w;
      while (remainder.length > limit) {
        lines.push(remainder.slice(0, limit));
        remainder = remainder.slice(limit);
      }
      current = remainder;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

function hexToRgbString(hex: string): string {
  const safe = validateHexColor(hex);
  return [1, 3, 5]
    .map(start => (parseInt(safe.slice(start, start + 2), 16) / 255).toFixed(3))
    .join(' ');
}

function formatCodesCell(item: {
  ean?: string;
  reducedCode?: string;
  supplierCode?: string;
}): string[] {
  const parts: string[] = [];
  if (item.ean && item.ean !== '-') parts.push(`EAN ${item.ean}`);
  if (item.reducedCode) parts.push(`Red ${item.reducedCode}`);
  if (item.supplierCode) parts.push(`Forn ${item.supplierCode}`);
  return parts.length > 0 ? parts : ['Sem código'];
}

interface TableColumn {
  label: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

interface TableCell {
  lines: string[];
  color?: string;
  bold?: boolean;
}

export function exportAuditReportToPDF(
  audit: AuditItem,
  options: { storeName?: string; storeColor?: string; showSystemStock?: boolean } = {}
): void {
  const isInventory = audit.type === 'INVENTARIO';
  const isValidity = audit.type === 'VALIDADE';
  const showSystem = Boolean(options.showSystemStock);

  const dateLabel =
    audit.dataAuditoria ||
    (audit.date ? audit.date.slice(0, 10) : new Date().toISOString().slice(0, 10));
  const timeLabel =
    audit.horaAuditoria ||
    (audit.startedAtMs ? new Date(audit.startedAtMs).toTimeString().slice(0, 8) : '');
  const participantsText =
    audit.participants && audit.participants.length > 0
      ? audit.participants.join(', ')
      : audit.auditor || '-';

  // Paleta SuperPWA OpSys (RGB 0..1)
  const accent = hexToRgbString(options.storeColor || '#059669');
  const ink = '0.059 0.090 0.165'; // slate-900
  const slate700 = '0.200 0.255 0.333';
  const muted = '0.392 0.455 0.545'; // slate-500
  const white = '1 1 1';
  const cardBg = '0.973 0.980 0.988'; // slate-50
  const zebraBg = '0.976 0.984 0.992';
  const headerBg = '0.933 0.949 0.969'; // slate-100/200
  const border = '0.863 0.890 0.925';
  const borderLight = '0.914 0.933 0.957';

  const emeraldDark = '0.020 0.471 0.341';
  const emeraldBg = '0.925 0.992 0.961';
  const emeraldBar = '0.063 0.725 0.506';

  const amberDark = '0.706 0.325 0.035';
  const amberBg = '1.000 0.976 0.918';
  const amberBar = '0.961 0.620 0.043';

  const roseDark = '0.745 0.071 0.235';
  const roseBg = '1.000 0.945 0.949';
  const roseBar = '0.957 0.247 0.369';

  const margin = 36;
  const width = 523;
  const pageTop = 790;
  const bottom = 58;

  const pages: string[][] = [];
  let ops: string[] = [];
  let y = pageTop;

  function rect(x: number, bottomY: number, w: number, h: number, color: string) {
    ops.push(`q ${color} rg ${x.toFixed(2)} ${bottomY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f Q`);
  }

  function strokeRect(x: number, bottomY: number, w: number, h: number, color: string, lineWidth = 0.7) {
    ops.push(
      `q ${color} RG ${lineWidth} w ${x.toFixed(2)} ${bottomY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S Q`
    );
  }

  function hLine(x: number, lineY: number, w: number, color = border, lineWidth = 0.6) {
    ops.push(
      `q ${color} RG ${lineWidth} w ${x.toFixed(2)} ${lineY.toFixed(2)} m ${(x + w).toFixed(2)} ${lineY.toFixed(2)} l S Q`
    );
  }

  function vLine(x: number, bottomY: number, h: number, color = border, lineWidth = 0.6) {
    ops.push(
      `q ${color} RG ${lineWidth} w ${x.toFixed(2)} ${bottomY.toFixed(2)} m ${x.toFixed(2)} ${(bottomY + h).toFixed(2)} l S Q`
    );
  }

  function text(
    value: string,
    x: number,
    baseline: number,
    size: number,
    bold = false,
    color = ink
  ) {
    if (!value) return;
    ops.push(
      `BT ${color} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${baseline.toFixed(2)} Td (${encodePdfLiteral(value)}) Tj ET`
    );
  }

  function approxWidth(str: string, size: number, bold = false): number {
    return str.length * size * (bold ? 0.56 : 0.52);
  }

  function textAligned(
    value: string,
    colX: number,
    colW: number,
    baseline: number,
    size: number,
    bold = false,
    color = ink,
    align: 'left' | 'right' | 'center' = 'left'
  ) {
    if (!value) return;
    const estW = approxWidth(value, size, bold);
    let drawX = colX + 6;
    if (align === 'right') {
      drawX = Math.max(colX + 4, colX + colW - 6 - estW);
    } else if (align === 'center') {
      drawX = Math.max(colX + 4, colX + (colW - estW) / 2);
    }
    text(value, drawX, baseline, size, bold, color);
  }

  const categoryBadge = isInventory
    ? 'INVENTÁRIO CEGO'
    : isValidity
      ? 'AUDITORIA DE VALIDADE'
      : 'AUDITORIA DE PRESENÇA';
  const categoryBg = isInventory || isValidity ? amberBg : emeraldBg;
  const categoryTextColor = isInventory || isValidity ? amberDark : emeraldDark;
  const issuedStamp = `Emitido em ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;

  function startPage(isFirstPage = false) {
    ops = [];
    pages.push(ops);

    // Barra superior da identidade visual da loja
    rect(0, 836, 595, 6, accent);

    if (isFirstPage) {
      // Marca SuperPWA OpSys + Pill do tipo de auditoria
      rect(margin, 804, 14, 14, accent);
      text('S', margin + 4.1, 807.5, 9, true, white);
      text('SuperPWA OpSys', margin + 21, 807.5, 11.5, true, ink);

      const badgeW = approxWidth(categoryBadge, 7.5, true) + 16;
      const badgeX = margin + width - badgeW;
      rect(badgeX, 803, badgeW, 16, categoryBg);
      strokeRect(badgeX, 803, badgeW, 16, isInventory || isValidity ? amberBar : emeraldBar, 0.7);
      textAligned(categoryBadge, badgeX, badgeW, 808.2, 7.5, true, categoryTextColor, 'center');

      // Título principal do relatório
      const titleLines = wrapText(audit.title || categoryBadge, 52).slice(0, 2);
      titleLines.forEach((line, idx) => {
        text(line, margin, 780 - idx * 19, 15.5, true, ink);
      });

      const subY = 780 - titleLines.length * 19 + 3;
      text(
        `${options.storeName || audit.lojaId || 'Unidade'}  •  Setor ${audit.department || 'GERAL'}  •  ${issuedStamp}`,
        margin,
        subY,
        8.5,
        false,
        muted
      );
      hLine(margin, subY - 9, width, border, 0.9);
      y = subY - 21;
    } else {
      // Cabeçalho compacto nas páginas seguintes
      rect(margin, 811, 9, 9, accent);
      text('SuperPWA OpSys', margin + 14, 812, 9, true, ink);
      text(
        `${categoryBadge} • ${audit.department || 'GERAL'}`,
        margin + 125,
        812,
        8.5,
        false,
        muted
      );
      hLine(margin, 802, width, border, 0.7);
      y = 788;
    }
  }

  startPage(true);

  // =========================================================================
  // 1. BLOCO DE METADADOS DA SESSÃO (CARD ESTRUTURADO EM 2 COLUNAS)
  // =========================================================================
  const participantLines = wrapText(participantsText, 76);
  const metaRowsHeight = 4 * 18 + 12 + participantLines.length * 11 + 10;
  const metaBottom = y - metaRowsHeight;

  rect(margin, metaBottom, width, metaRowsHeight, cardBg);
  strokeRect(margin, metaBottom, width, metaRowsHeight, border, 0.8);
  rect(margin, metaBottom, 3.5, metaRowsHeight, accent);

  const colLeftX = margin + 12;
  const colRightX = margin + width / 2 + 6;
  const metaPairs: Array<[string, string, string, string]> = [
    ['LOJA:', options.storeName || audit.lojaId || '-', 'SETOR:', audit.department || '-'],
    ['DATA / HORA:', `${dateLabel}${timeLabel ? ` às ${timeLabel}` : ''}`, 'CHAVE:', audit.chaveAuditoria || audit.id || '-'],
    ['INICIADA POR:', audit.startedBy || audit.auditor || '-', 'FINALIZADA POR:', audit.auditor || '-'],
    ['DURAÇÃO:', audit.durationLabel || '-', 'STATUS:', audit.status || 'Concluída'],
  ];

  let metaCursorY = y - 15;
  metaPairs.forEach(([lLabel, lVal, rLabel, rVal], idx) => {
    text(lLabel, colLeftX, metaCursorY, 7.5, true, muted);
    text(wrapText(lVal, 30)[0], colLeftX + 66, metaCursorY, 8.2, idx === 0, ink);

    text(rLabel, colRightX, metaCursorY, 7.5, true, muted);
    text(wrapText(rVal, 29)[0], colRightX + 74, metaCursorY, 8.2, idx === 0, ink);

    if (idx < metaPairs.length - 1) {
      hLine(margin + 8, metaCursorY - 6, width - 16, borderLight, 0.5);
    }
    metaCursorY -= 18;
  });

  hLine(margin + 8, metaCursorY + 11, width - 16, border, 0.6);
  text('PARTICIPANTES:', colLeftX, metaCursorY - 1, 7.5, true, muted);
  participantLines.forEach((line, idx) => {
    text(line, colLeftX + 74, metaCursorY - 1 - idx * 11, 8.2, false, slate700);
  });

  y = metaBottom - 14;

  // =========================================================================
  // 2. CARDS DE KPI / INDICADORES
  // =========================================================================
  const confirmed = audit.confirmedList || [];
  const pending = audit.pendingList || [];
  const ruptures = audit.ruptureList || [];

  const totalCount = audit.totalItems ?? confirmed.length + pending.length;
  const confirmedCount = audit.confirmedItems ?? confirmed.length;
  const pendingCount = audit.pendingItems ?? pending.length;
  const divergenceItemsCount = confirmed.filter(
    item => typeof item.systemQuantity === 'number' && (item.physicalQuantity ?? 0) !== item.systemQuantity
  ).length;

  const metrics: Array<{ label: string; value: string; bg: string; bar: string; textColor: string }> = [
    {
      label: isValidity ? 'SELECIONADOS' : 'TOTAL DO SETOR',
      value: String(totalCount),
      bg: cardBg,
      bar: slate700,
      textColor: ink,
    },
    {
      label: isInventory ? 'CONTADOS' : isValidity ? 'CONFERIDOS' : 'CONFIRMADOS',
      value: String(confirmedCount),
      bg: emeraldBg,
      bar: emeraldBar,
      textColor: emeraldDark,
    },
    {
      label: isInventory || isValidity ? 'PENDENTES' : 'AUSENTES',
      value: String(pendingCount),
      bg: amberBg,
      bar: amberBar,
      textColor: amberDark,
    },
    isInventory && showSystem
      ? {
          label: 'DIVERGÊNCIAS',
          value: String(divergenceItemsCount),
          bg: divergenceItemsCount > 0 ? roseBg : emeraldBg,
          bar: divergenceItemsCount > 0 ? roseBar : emeraldBar,
          textColor: divergenceItemsCount > 0 ? roseDark : emeraldDark,
        }
      : {
          label: isValidity ? 'CONFORMIDADE' : 'TAXA DE PRESENÇA',
          value: audit.presenceRate || `${totalCount > 0 ? Math.round((confirmedCount / totalCount) * 100) : 100}%`,
          bg: cardBg,
          bar: accent,
          textColor: ink,
        },
  ];

  const gap = 8;
  const cardWidth = (width - (metrics.length - 1) * gap) / metrics.length;
  const cardHeight = 48;

  metrics.forEach((metric, index) => {
    const x = margin + index * (cardWidth + gap);
    const boxBottom = y - cardHeight;
    rect(x, boxBottom, cardWidth, cardHeight, metric.bg);
    strokeRect(x, boxBottom, cardWidth, cardHeight, border, 0.7);
    rect(x, y - 3, cardWidth, 3, metric.bar);
    text(metric.label, x + 9, y - 16, 7.2, true, muted);
    text(metric.value, x + 9, y - 37, 15.5, true, metric.textColor);
  });

  y -= cardHeight + 18;

  // =========================================================================
  // 3. ENGINE DE TABELAS COM QUEBRA DE PÁGINA E CABEÇALHOS REPETIDOS
  // =========================================================================
  function drawSectionBanner(
    title: string,
    bgColor: string,
    barColor: string,
    textColor: string,
    continued = false
  ) {
    const h = 22;
    rect(margin, y - h, width, h, bgColor);
    strokeRect(margin, y - h, width, h, borderLight, 0.5);
    rect(margin, y - h, 4, h, barColor);
    text(continued ? `${title} (continuação)` : title, margin + 10, y - 14.5, 9.5, true, textColor);
    y -= h + 4;
  }

  function drawTableHeader(columns: TableColumn[]) {
    const h = 19;
    rect(margin, y - h, width, h, headerBg);
    strokeRect(margin, y - h, width, h, border, 0.6);
    let colX = margin;
    columns.forEach((col, idx) => {
      textAligned(col.label, colX, col.width, y - 12.5, 7.2, true, slate700, col.align || 'left');
      if (idx > 0) vLine(colX, y - h, h, borderLight, 0.5);
      colX += col.width;
    });
    y -= h;
  }

  function renderTable(
    sectionTitle: string,
    bannerColors: { bg: string; bar: string; text: string },
    columns: TableColumn[],
    rows: TableCell[][],
    emptyMessage: string
  ) {
    if (y - 68 < bottom) {
      startPage(false);
    }

    drawSectionBanner(sectionTitle, bannerColors.bg, bannerColors.bar, bannerColors.text, false);

    if (rows.length === 0) {
      const emptyH = 26;
      rect(margin, y - emptyH, width, emptyH, cardBg);
      strokeRect(margin, y - emptyH, width, emptyH, borderLight, 0.6);
      text(emptyMessage, margin + 10, y - 16, 8.5, false, muted);
      y -= emptyH + 14;
      return;
    }

    drawTableHeader(columns);

    rows.forEach((cells, rowIdx) => {
      const maxLines = Math.max(1, ...cells.map(c => c.lines.length));
      const rowH = Math.max(20, maxLines * 10.5 + 8);

      if (y - rowH < bottom) {
        startPage(false);
        drawSectionBanner(sectionTitle, bannerColors.bg, bannerColors.bar, bannerColors.text, true);
        drawTableHeader(columns);
      }

      const rowBottom = y - rowH;
      rect(margin, rowBottom, width, rowH, rowIdx % 2 === 1 ? zebraBg : white);
      hLine(margin, rowBottom, width, borderLight, 0.5);
      vLine(margin, rowBottom, rowH, borderLight, 0.5);
      vLine(margin + width, rowBottom, rowH, borderLight, 0.5);

      let colX = margin;
      cells.forEach((cell, colIdx) => {
        const col = columns[colIdx];
        if (colIdx > 0) vLine(colX, rowBottom, rowH, borderLight, 0.4);
        cell.lines.forEach((lineText, lineIdx) => {
          const baseline = y - 12 - lineIdx * 10.5;
          textAligned(
            lineText,
            colX,
            col.width,
            baseline,
            7.8,
            Boolean(cell.bold),
            cell.color || ink,
            col.align || 'left'
          );
        });
        colX += col.width;
      });

      y -= rowH;
    });

    y -= 14;
  }

  function maxCharsFor(colWidth: number): number {
    return Math.max(4, Math.floor((colWidth - 11) / 4.4));
  }

  // =========================================================================
  // SEÇÃO 1: ITENS CONFERIDOS / BIPADOS
  // =========================================================================
  if (isInventory) {
    if (showSystem) {
      const cols: TableColumn[] = [
        { label: '#', width: 26, align: 'center' },
        { label: 'PRODUTO', width: 185 },
        { label: 'CÓDIGOS', width: 105 },
        { label: 'FÍSICO', width: 40, align: 'right' },
        { label: 'SIST.', width: 40, align: 'right' },
        { label: 'DIV.', width: 42, align: 'right' },
        { label: 'AUDITOR / HORA', width: 85 },
      ];
      const rows: TableCell[][] = confirmed.map((item, idx) => {
        const phys = item.physicalQuantity ?? 0;
        const sys = typeof item.systemQuantity === 'number' ? item.systemQuantity : null;
        const div = sys !== null ? phys - sys : null;
        const divText = div === null ? '-' : div > 0 ? `+${div}` : String(div);
        const divColor = div === null || div === 0 ? emeraldDark : div > 0 ? amberDark : roseDark;

        return [
          { lines: [String(idx + 1)], color: muted },
          { lines: wrapText(item.name, maxCharsFor(185)), bold: true },
          {
            lines: formatCodesCell(item).flatMap(c => wrapText(c, maxCharsFor(105))),
            color: muted,
          },
          { lines: [String(phys)], bold: true },
          { lines: [sys !== null ? String(sys) : '-'], color: slate700 },
          { lines: [divText], bold: true, color: divColor },
          {
            lines: [
              ...wrapText(item.scannedBy || '-', maxCharsFor(85)),
              item.scannedAt || '-',
            ],
            color: muted,
          },
        ];
      });
      renderTable(
        `1. ITENS CONTADOS NO INVENTÁRIO (${confirmed.length})`,
        { bg: emeraldBg, bar: emeraldBar, text: emeraldDark },
        cols,
        rows,
        'Nenhum item contado nesta sessão.'
      );
    } else {
      const cols: TableColumn[] = [
        { label: '#', width: 26, align: 'center' },
        { label: 'PRODUTO', width: 222 },
        { label: 'CÓDIGOS (EAN / RED / FORN)', width: 125 },
        { label: 'QTD. FÍSICA', width: 58, align: 'right' },
        { label: 'AUDITOR / HORA', width: 92 },
      ];
      const rows: TableCell[][] = confirmed.map((item, idx) => [
        { lines: [String(idx + 1)], color: muted },
        { lines: wrapText(item.name, maxCharsFor(222)), bold: true },
        {
          lines: formatCodesCell(item).flatMap(c => wrapText(c, maxCharsFor(125))),
          color: muted,
        },
        { lines: [`${item.physicalQuantity ?? 0} un`], bold: true, color: emeraldDark },
        {
          lines: [
            ...wrapText(item.scannedBy || '-', maxCharsFor(92)),
            item.scannedAt || '-',
          ],
          color: muted,
        },
      ]);
      renderTable(
        `1. ITENS CONTADOS NO INVENTÁRIO (${confirmed.length})`,
        { bg: emeraldBg, bar: emeraldBar, text: emeraldDark },
        cols,
        rows,
        'Nenhum item contado nesta sessão.'
      );
    }
  } else if (isValidity) {
    const cols: TableColumn[] = [
      { label: '#', width: 26, align: 'center' },
      { label: 'PRODUTO', width: 175 },
      { label: 'CÓDIGOS', width: 105 },
      { label: 'LOTES E VALIDADES', width: 147 },
      { label: 'CONFERIDO', width: 70 },
    ];
    const rows: TableCell[][] = confirmed.map((item, idx) => [
      { lines: [String(idx + 1)], color: muted },
      { lines: wrapText(item.name, maxCharsFor(175)), bold: true },
      {
        lines: formatCodesCell(item).flatMap(c => wrapText(c, maxCharsFor(105))),
        color: muted,
      },
      {
        lines: wrapText(
          item.validitySummary ||
            (typeof item.physicalQuantity === 'number'
              ? `${item.physicalQuantity} un conferidas`
              : 'Lote registrado'),
          maxCharsFor(147)
        ),
        color: slate700,
      },
      {
        lines: [
          typeof item.totalValidityQuantity === 'number'
            ? `${item.totalValidityQuantity} un`
            : item.scannedAt || 'OK',
          ...wrapText(item.scannedBy || '-', maxCharsFor(70)),
        ],
        bold: true,
        color: emeraldDark,
      },
    ]);
    renderTable(
      `1. PRODUTOS CONFERIDOS NA VALIDADE (${confirmed.length})`,
      { bg: emeraldBg, bar: emeraldBar, text: emeraldDark },
      cols,
      rows,
      'Nenhum produto conferido até o momento.'
    );
  } else {
    const cols: TableColumn[] = [
      { label: '#', width: 26, align: 'center' },
      { label: 'PRODUTO', width: 210 },
      { label: 'CÓDIGOS (EAN / RED / FORN)', width: 132 },
      { label: 'LEITURA', width: 55, align: 'center' },
      { label: 'AUDITOR / HORA', width: 100 },
    ];
    const rows: TableCell[][] = confirmed.map((item, idx) => [
      { lines: [String(idx + 1)], color: muted },
      { lines: wrapText(item.name, maxCharsFor(210)), bold: true },
      {
        lines: formatCodesCell(item).flatMap(c => wrapText(c, maxCharsFor(132))),
        color: muted,
      },
      {
        lines: [item.scanMethod === 'manual' ? 'Manual' : 'Câmera'],
        bold: true,
        color: item.scanMethod === 'manual' ? amberDark : emeraldDark,
      },
      {
        lines: [
          ...wrapText(item.scannedBy || '-', maxCharsFor(100)),
          item.scannedAt || '-',
        ],
        color: muted,
      },
    ]);
    renderTable(
      `1. ITENS BIPADOS / CONFIRMADOS (${confirmed.length})`,
      { bg: emeraldBg, bar: emeraldBar, text: emeraldDark },
      cols,
      rows,
      'Nenhum item bipado nesta sessão.'
    );
  }

  // =========================================================================
  // SEÇÃO 2: ITENS PENDENTES / NÃO BIPADOS
  // =========================================================================
  if (showSystem && !isValidity) {
    const cols: TableColumn[] = [
      { label: '#', width: 26, align: 'center' },
      { label: 'PRODUTO', width: 255 },
      { label: 'CÓDIGOS (EAN / RED / FORN)', width: 162 },
      { label: 'SALDO SIST.', width: 80, align: 'right' },
    ];
    const rows: TableCell[][] = pending.map((item, idx) => {
      const stockVal = item.systemQuantity ?? item.stock;
      return [
        { lines: [String(idx + 1)], color: muted },
        { lines: wrapText(item.name, maxCharsFor(255)), bold: true },
        {
          lines: formatCodesCell(item).flatMap(c => wrapText(c, maxCharsFor(162))),
          color: muted,
        },
        {
          lines: [typeof stockVal === 'number' ? `${stockVal} un` : '-'],
          bold: true,
          color: amberDark,
        },
      ];
    });
    renderTable(
      `2. ITENS NÃO BIPADOS / PENDENTES (${pending.length})`,
      { bg: amberBg, bar: amberBar, text: amberDark },
      cols,
      rows,
      'Todos os itens do setor foram conferidos.'
    );
  } else {
    const cols: TableColumn[] = [
      { label: '#', width: 26, align: 'center' },
      { label: 'PRODUTO', width: 310 },
      { label: 'CÓDIGOS (EAN / RED / FORN)', width: 187 },
    ];
    const rows: TableCell[][] = pending.map((item, idx) => [
      { lines: [String(idx + 1)], color: muted },
      { lines: wrapText(item.name, maxCharsFor(310)), bold: true },
      {
        lines: formatCodesCell(item).flatMap(c => wrapText(c, maxCharsFor(187))),
        color: muted,
      },
    ]);
    renderTable(
      `2. ITENS NÃO BIPADOS / PENDENTES (${pending.length})`,
      { bg: amberBg, bar: amberBar, text: amberDark },
      cols,
      rows,
      'Todos os itens selecionados foram conferidos.'
    );
  }

  // =========================================================================
  // SEÇÃO 3: RUPTURAS IMINENTES (QUANDO APLICÁVEL)
  // =========================================================================
  if (!isValidity && (!isInventory || showSystem) && ruptures.length > 0) {
    const cols: TableColumn[] = [
      { label: '#', width: 26, align: 'center' },
      { label: 'PRODUTO EM RUPTURA', width: 250 },
      { label: 'CÓDIGO EAN', width: 127 },
      { label: 'SALDO', width: 60, align: 'right' },
      { label: 'MÍNIMO', width: 60, align: 'right' },
    ];
    const rows: TableCell[][] = ruptures.map((item, idx) => [
      { lines: [String(idx + 1)], color: muted },
      { lines: wrapText(item.name, maxCharsFor(250)), bold: true },
      { lines: wrapText(item.ean || '-', maxCharsFor(127)), color: muted },
      { lines: [`${item.stock} un`], bold: true, color: roseDark },
      { lines: [`${item.minStock} un`], color: slate700 },
    ]);
    renderTable(
      `3. RUPTURAS IMINENTES (${ruptures.length})`,
      { bg: roseBg, bar: roseBar, text: roseDark },
      cols,
      rows,
      'Nenhuma ruptura identificada.'
    );
  }

  // =========================================================================
  // RODAPÉ PADRONIZADO E MONTAGEM PDF 1.4
  // =========================================================================
  const contentStreams = pages.map((commands, index) => [
    ...commands,
    `q ${border} rg ${margin} 40 ${width} 0.8 re f Q`,
    `BT ${muted} rg /F1 8 Tf ${margin} 25 Td (${encodePdfLiteral('SuperPWA OpSys  •  Relatório Operacional de Auditoria')}) Tj ET`,
    `BT ${muted} rg /F1 8 Tf 490 25 Td (${encodePdfLiteral(`Página ${index + 1} de ${pages.length}`)}) Tj ET`,
  ].join('\n'));

  const objects: string[] = [];
  const addObj = (body: string) => {
    objects.push(body);
    return objects.length;
  };

  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pagesIdPlaceholder = addObj(''); // idx 2 -> object 3

  const encoder = new TextEncoder();
  const pageIds: number[] = [];
  for (const content of contentStreams) {
    const byteLength = encoder.encode(content).length;
    const contentId = addObj(`<< /Length ${byteLength} >>\nstream\n${content}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesIdPlaceholder} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[pagesIdPlaceholder - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesIdPlaceholder} 0 R >>`);

  const chunks: Uint8Array[] = [];
  let offset = 0;
  const pushText = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    offset += b.length;
  };

  pushText('%PDF-1.4\n');
  const offsets: number[] = [0];
  objects.forEach((body, idx) => {
    offsets.push(offset);
    pushText(`${idx + 1} 0 obj\n${body}\nendobj\n`);
  });

  const xrefOffset = offset;
  pushText(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= objects.length; i++) {
    pushText(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushText(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const totalLen = chunks.reduce((sum, arr) => sum + arr.length, 0);
  const pdfBytes = new Uint8Array(totalLen);
  let ptr = 0;
  for (const arr of chunks) {
    pdfBytes.set(arr, ptr);
    ptr += arr.length;
  }

  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeSetor = (audit.department || 'geral').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeDate = dateLabel.replace(/[^a-zA-Z0-9_-]/g, '-');
  const safeTime = (timeLabel || '00-00-00').replace(/:/g, '-');
  link.href = url;
  link.download = `auditoria_${safeSetor}_${safeDate}_${safeTime}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
