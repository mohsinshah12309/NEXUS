/**
 * @nexus/web - Lightweight Valid PDF 1.4 Document Generator
 * Shared utility for Phase 53 Evaluation Reports and Phase 54 Failure Lab Chaos Reports
 */

function escapePdfText(text: string): string {
  return text.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

/**
 * Generate a syntactically valid single-page PDF 1.4 binary string containing printable summary lines.
 */
export function buildSimplePdfReport(params: {
  readonly title: string;
  readonly lines: readonly string[];
}): string {
  const safeLines = [params.title, '', ...params.lines].slice(0, 42);
  const contentCommands = [
    'BT',
    '/F1 11 Tf',
    '48 750 Td',
    '14 TL',
    ...safeLines.map((line, index) =>
      index === 0 ? `(${escapePdfText(line)}) Tj` : `T* (${escapePdfText(line)}) Tj`
    ),
    'ET',
  ].join('\n');

  const obj1 = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  const obj2 = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
  const obj3 =
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n';
  const obj4 = `4 0 obj\n<< /Length ${contentCommands.length} >>\nstream\n${contentCommands}\nendstream\nendobj\n`;
  const obj5 = '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n';

  const header = '%PDF-1.4\n';
  const o1Offset = header.length;
  const o2Offset = o1Offset + obj1.length;
  const o3Offset = o2Offset + obj2.length;
  const o4Offset = o3Offset + obj3.length;
  const o5Offset = o4Offset + obj4.length;
  const xrefOffset = o5Offset + obj5.length;

  const pad = (n: number): string => String(n).padStart(10, '0');
  const xref =
    `xref\n0 6\n0000000000 65535 f \n` +
    `${pad(o1Offset)} 00000 n \n` +
    `${pad(o2Offset)} 00000 n \n` +
    `${pad(o3Offset)} 00000 n \n` +
    `${pad(o4Offset)} 00000 n \n` +
    `${pad(o5Offset)} 00000 n \n`;

  const trailer = `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return header + obj1 + obj2 + obj3 + obj4 + obj5 + xref + trailer;
}

export function buildPdfDataHref(params: {
  readonly title: string;
  readonly lines: readonly string[];
}): string {
  const pdfText = buildSimplePdfReport(params);
  return `data:application/pdf;charset=utf-8,${encodeURIComponent(pdfText)}`;
}
