const fs = require('node:fs');
const path = require('node:path');

/**
 * Generates a valid, self-contained single/multi-page PDF 1.4 document from plain text lines
 * without requiring external PDF libraries.
 */
function buildPdfBuffer(title, lines) {
  const esc = (str) => String(str).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  const linesPerPage = 44;
  const pages = [];
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) pages.push([title]);

  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj(''); // placeholder 1
  const pagesId = addObj(''); // placeholder 2
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const pageIds = [];
  for (let p = 0; p < pages.length; p++) {
    const pageLines = pages[p];
    const streamParts = ['BT'];
    let y = 760;
    if (p === 0) {
      streamParts.push(`/F1 16 Tf 50 ${y} Td (${esc(title)}) Tj`);
      y -= 26;
      streamParts.push(`/F2 9 Tf 0 -22 Td (Electronic Waste Reverse Marketplace - EWRM Version 1.0) Tj`);
      y -= 24;
    } else {
      streamParts.push(`/F2 9 Tf 50 ${y} Td (${esc(title)} - Page ${p + 1}) Tj`);
      y -= 22;
    }

    let firstBodyLine = true;
    for (const line of pageLines) {
      const isHeading = line.startsWith('## ');
      const clean = isHeading ? line.slice(3) : line;
      if (isHeading) {
        streamParts.push('/F1 11 Tf');
      } else {
        streamParts.push('/F2 10 Tf');
      }
      if (firstBodyLine) {
        streamParts.push(`1 0 0 1 50 ${y} Tm (${esc(clean)}) Tj`);
        firstBodyLine = false;
      } else {
        streamParts.push(`0 -15 Td (${esc(clean)}) Tj`);
      }
    }
    streamParts.push('ET');
    const stream = streamParts.join('\n');
    const contentId = addObj(`<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontBoldId} 0 R /F2 ${fontRegularId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

function ensureUserGuidePdfs(docsDir) {
  fs.mkdirSync(docsDir, { recursive: true });

  const sellerGuide = buildPdfBuffer('EWRM Seller User Guide', [
    '## 1. Getting Started & Verification (FR-1.1 - FR-1.5)',
    '- Register using your name, email, phone number, and role = Seller.',
    '- Passwords require >=8 chars with upper, lower, digit, and symbol.',
    '- An Administrator reviews and approves your credentials before login.',
    '- Confirmation is delivered via Email, SMS, and In-App notifications.',
    '',
    '## 2. Profile & Payment Details (FR-2.1 - FR-3.3)',
    '- Update phone, email, or profile photo anytime from Profile Settings.',
    '- Add Bank Transfer (Account, IFSC, Branch) and/or UPI details.',
    '- Company sellers must enter company name and company bank details.',
    '',
    '## 3. Listing E-Waste (FR-4.1 - FR-4.4)',
    '- Click "Add E-waste Listing" from your Seller Dashboard.',
    '- Enter item type, brand, purchase date, condition, description, qty,',
    '  and expected base price, plus pickup location and preferred time.',
    '- Upload an item photo and purchase bill for Administrator valuation.',
    '',
    '## 4. Valuation & Comparing Offers (FR-4.5, FR-8.1 - FR-8.2)',
    '- An Administrator reviews your listing and approves a base price.',
    '- Once published, verified Refurbishers & Recyclers submit offers.',
    '- Compare offers by amount, pickup time, and buyer certification.',
    '- Accept the best offer; EWRM creates a unique Transaction ID.',
    '',
    '## 5. Pickup, Payment & Processing Tracking (FR-4.6, FR-9, FR-10)',
    '- Confirm the scheduled pickup with the buyer in Transactions.',
    '- Track buyer payment submission and Admin payment verification.',
    '- Follow refurbishment/recycling status updates until completion.'
  ]);

  const buyerGuide = buildPdfBuffer('EWRM Buyer (Refurbisher & Recycler) Guide', [
    '## 1. Registration & Credential Verification (FR-1.1 - FR-1.5)',
    '- Register as Refurbisher or Recycler and supply Certification ID.',
    '- Administrator verifies your credentials before marketplace access.',
    '- Receive SMS and Email confirmation upon approval.',
    '',
    '## 2. Discovering E-Waste Listings (FR-5.1 - FR-5.4, FR-6.1, FR-7.1)',
    '- Browse approved listings with verified Administrator base prices.',
    '- Use keyword search, e-waste type filter, location filter, and sort.',
    '- Inspect item photos, purchase bills, condition, and pickup slots.',
    '',
    '## 3. Submitting Offers (FR-6.2, FR-7.2)',
    '- Submit your offer price, remarks, and expected pickup date/time.',
    '- Receive instant notification when the seller accepts or declines.',
    '',
    '## 4. Payment & Admin Review (FR-6.6, FR-7.6, FR-9.1 - FR-9.4)',
    '- After offer acceptance, EWRM generates a unique Transaction ID.',
    '- Complete payment via Bank Transfer or UPI and record reference.',
    '- Administrator reviews and verifies payment status.',
    '',
    '## 5. Pickup & Processing Updates (FR-6.4 - FR-6.5, FR-7.4 - FR-7.5)',
    '- Confirm pickup location and time with the seller and mark collected.',
    '- Update Refurbishment (in_inspection -> refurbishing -> refurbished ->',
    '  completed) or Recycling (sorting -> dismantling -> recycled -> completed)',
    '  status milestones to keep the seller informed.'
  ]);

  fs.writeFileSync(path.join(docsDir, 'seller-guide.pdf'), sellerGuide);
  fs.writeFileSync(path.join(docsDir, 'buyer-guide.pdf'), buyerGuide);
}

module.exports = {
  buildPdfBuffer,
  ensureUserGuidePdfs
};
