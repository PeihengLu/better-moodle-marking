import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  loadPdfAndAnnotations,
  preparePdfBytesForPdfLib,
  readReviewGradeFromPdfBytes,
  saveAnnotationsToPdf,
} from '../src/lib/pdfCodec';
import { MarkAnnotation } from '../src/types/annotations';

async function main() {
  // 1. Create a 2-page PDF with mixed resolutions (standard A4 + 300-DPI scan A4)
  const doc = await PDFDocument.create();
  doc.addPage([595.28, 841.89]); // Page 0: Standard A4
  doc.addPage([2480, 3508]); // Page 1: High-res scanned A4
  const initialBytes = await doc.save();

  const initialLoad = await loadPdfAndAnnotations(initialBytes);
  assert.equal(initialLoad.annotations.length, 0);
  assert.equal(initialLoad.pageMetrics.length, 2);
  assert.ok(Math.abs(initialLoad.pageMetrics[0].a4Scale - 1.0) < 0.001);
  assert.ok(Math.abs(initialLoad.pageMetrics[1].a4Scale - 2480 / 595.28) < 0.001);

  const scale1 = initialLoad.pageMetrics[1].a4Scale;

  // 2. Add tick, half-tick, cross, text comment, and overall review
  const marks: MarkAnnotation[] = [
    {
      id: 'ann-tick',
      type: 'tick',
      pageIndex: 0,
      x: 100,
      y: 200,
      width: 30,
      height: 30,
      color: '#dc2626',
    },
    {
      id: 'ann-half',
      type: 'half-tick',
      pageIndex: 0,
      x: 160,
      y: 200,
      width: 30,
      height: 30,
      color: '#dc2626',
    },
    {
      id: 'ann-cross',
      type: 'cross',
      pageIndex: 1,
      x: 400,
      y: 600,
      width: 30 * scale1,
      height: 30 * scale1,
      color: '#dc2626',
    },
    {
      id: 'ann-comment',
      type: 'text',
      pageIndex: 1,
      x: 500,
      y: 900,
      width: 180 * scale1,
      height: 45 * scale1,
      color: '#2563eb',
      text: 'Nice derivation: check $\\frac{1}{2}\\alpha_i x^2 \\le \\sqrt{n}$ when $n = 0$!',
      fontSizeA4: 16,
    },
    {
      id: 'ann-review',
      type: 'review',
      pageIndex: 0,
      x: 430,
      y: 22,
      width: 140,
      height: 44,
      color: '#dc2626',
      fontSizeA4: 20,
      reviewGrade: 'Excellent!',
    },
  ];

  // 3. Save to PDF
  const savedBytes = await saveAnnotationsToPdf(initialBytes, marks);
  assert.ok(savedBytes.byteLength > initialBytes.byteLength);

  // 4. Reload and verify exact lossless recovery
  const reloaded = await loadPdfAndAnnotations(savedBytes);
  assert.equal(reloaded.annotations.length, marks.length);

  for (const expected of marks) {
    const found = reloaded.annotations.find((a) => a.id === expected.id);
    assert.ok(found, `Missing annotation ${expected.id}`);
    assert.deepEqual(found, expected);
  }

  // Verify cleanDisplayBytes stripped MarkPDF annotations (so pdf.js won't double-render)
  const cleanCheck = await loadPdfAndAnnotations(reloaded.cleanDisplayBytes);
  assert.equal(cleanCheck.annotations.length, 0);

  // 5. Edit annotations (change review, edit comment, delete cross) and re-save
  const editedMarks: MarkAnnotation[] = reloaded.annotations
    .filter((a) => a.id !== 'ann-cross')
    .map((a) => {
      if (a.id === 'ann-review') return { ...a, reviewGrade: 'Perfect!' as const };
      if (a.id === 'ann-comment') return { ...a, text: 'Updated comment', fontSizeA4: 20 };
      return a;
    });

  const resavedBytes = await saveAnnotationsToPdf(savedBytes, editedMarks);
  const reloaded2 = await loadPdfAndAnnotations(resavedBytes);
  assert.equal(reloaded2.annotations.length, 4);
  assert.equal(
    reloaded2.annotations.find((a) => a.id === 'ann-review')?.reviewGrade,
    'Perfect!'
  );
  assert.equal(
    reloaded2.annotations.find((a) => a.id === 'ann-comment')?.text,
    'Updated comment'
  );
  assert.equal(
    reloaded2.annotations.find((a) => a.id === 'ann-comment')?.fontSizeA4,
    20
  );
  assert.equal(
    reloaded2.annotations.find((a) => a.id === 'ann-cross'),
    undefined
  );

  // 6. Test hidden 'None' placeholder review (graded without visible stamp)
  const placeholderMarks: MarkAnnotation[] = [
    {
      id: 'ann-placeholder',
      type: 'review',
      pageIndex: 0,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      color: '#dc2626',
      reviewGrade: 'None',
    },
  ];
  const placeholderPdf = await saveAnnotationsToPdf(initialBytes, placeholderMarks);
  const detectedGrade = await readReviewGradeFromPdfBytes(placeholderPdf);
  assert.equal(detectedGrade, 'None');
  const ungradedGrade = await readReviewGradeFromPdfBytes(initialBytes);
  assert.equal(ungradedGrade, null);

  // 7. Classic xref + stale object stream is renamed; xref-stream files are not.
  const classicParts = [
    '%PDF-1.4\n',
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n',
    '3 0 obj\n<< /Type /ObjStm /N 0 /First 0 /Length 0 >>\nendobj\n',
  ];
  const xrefAt = classicParts.join('').length;
  classicParts.push(
    'xref\n0 4\n',
    '0000000000 65535 f \n',
    'trailer\n<< /Size 4 /Root 1 0 R >>\n',
    `startxref\n${xrefAt}\n%%EOF\n`
  );
  const classic = new TextEncoder().encode(classicParts.join(''));
  const preparedClassic = new TextDecoder().decode(
    preparePdfBytesForPdfLib(classic)
  );
  assert.equal(preparedClassic.includes('/ObjStm'), false);
  assert.equal(preparedClassic.includes('/ObjNop'), true);

  const streamOnly = new TextEncoder().encode(
    '%PDF-1.5\n3 0 obj\n<< /Type /ObjStm /N 0 >>\nendobj\nstartxref\n9\n%%EOF\n'
  );
  const preparedStream = new TextDecoder().decode(
    preparePdfBytesForPdfLib(streamOnly)
  );
  assert.equal(preparedStream.includes('/ObjStm'), true);

  console.log('PASS: PDF annotation round-trip, A4 multi-resolution scaling, hidden placeholder, and re-editing verified!');
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
