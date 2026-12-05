import type {Workspace} from './types.ts';
import {money, date, dateTimeIst} from './api.ts';
import {fromPaise, isLoanClosed, sumMoney, toPaise} from './borrowerLedger.ts';
import {createZip, downloadBytes} from './zip.ts';

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlPara(
  text: string,
  opts: {bold?: boolean; size?: number; color?: string; align?: string; spaceBefore?: number; spaceAfter?: number} = {}
): string {
  const align = opts.align ? `<w:jc w:val="${opts.align}"/>` : '';
  const before = opts.spaceBefore !== undefined ? ` w:before="${opts.spaceBefore}"` : '';
  const after = opts.spaceAfter !== undefined ? ` w:after="${opts.spaceAfter}"` : '';
  const spacing = before || after ? `<w:spacing${before}${after}/>` : '';
  const pPr = align || spacing ? `<w:pPr>${align}${spacing}</w:pPr>` : '';

  const bold = opts.bold ? '<w:b/>' : '';
  const color = opts.color ? `<w:color w:val="${opts.color}"/>` : '';
  const size = opts.size ? `<w:sz w:val="${opts.size}"/>` : '';
  const rPr = bold || color || size ? `<w:rPr>${bold}${color}${size}</w:rPr>` : '';

  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function xmlTableCell(
  text: string,
  width: number,
  isHeader = false,
  isNumeric = false,
  rowIndex = 0
): string {
  const bg = isHeader
    ? '<w:shd w:val="clear" w:color="auto" w:fill="0F1D2E"/>'
    : rowIndex % 2 === 1
    ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>'
    : '<w:shd w:val="clear" w:color="auto" w:fill="FFFFFF"/>';
  const color = isHeader ? 'FFFFFF' : '0F172A';
  const bold = isHeader ? '<w:b/>' : '';
  const align = isNumeric ? 'right' : 'left';
  return `
    <w:tc>
      <w:tcPr>
        <w:tcW w:w="${width}" w:type="dxa"/>
        <w:tcMar>
          <w:top w:w="120" w:type="dxa"/>
          <w:left w:w="160" w:type="dxa"/>
          <w:bottom w:w="120" w:type="dxa"/>
          <w:right w:w="160" w:type="dxa"/>
        </w:tcMar>
        ${bg}
      </w:tcPr>
      <w:p>
        <w:pPr><w:jc w:val="${align}"/></w:pPr>
        <w:r>
          <w:rPr>${bold}<w:color w:val="${color}"/><w:sz w:val="20"/></w:rPr>
          <w:t xml:space="preserve">${escapeXml(text)}</w:t>
        </w:r>
      </w:p>
    </w:tc>`;
}

function xmlTable(headers: {label: string; width: number; numeric?: boolean}[], rows: string[][]): string {
  const gridCols = headers.map(h => `<w:gridCol w:w="${h.width}"/>`).join('');
  let xml = `
  <w:tbl>
    <w:tblPr>
      <w:tblW w:w="0" w:type="auto"/>
      <w:tblBorders>
        <w:top w:val="single" w:sz="8" w:space="0" w:color="0F1D2E"/>
        <w:left w:val="none"/>
        <w:bottom w:val="single" w:sz="8" w:space="0" w:color="0F1D2E"/>
        <w:right w:val="none"/>
        <w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
        <w:insideV w:val="none"/>
      </w:tblBorders>
    </w:tblPr>
    <w:tblGrid>${gridCols}</w:tblGrid>
    <w:tr>`;

  for (const h of headers) {
    xml += xmlTableCell(h.label, h.width, true, h.numeric, 0);
  }
  xml += '</w:tr>';

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const row = rows[rowIdx];
    xml += '<w:tr>';
    for (let i = 0; i < row.length; i++) {
      const h = headers[i];
      xml += xmlTableCell(row[i] || '', h ? h.width : 2000, false, h ? h.numeric : false, rowIdx);
    }
    xml += '</w:tr>';
  }

  xml += '</w:tbl>';
  return xml;
}

export function generateDocxArchive(data: Workspace): Uint8Array {
  const clients = data.clients || [];
  const loans = data.loans || [];
  const payments = data.payments || [];
  const installments = data.installments || [];
  const archivedLoans = data.archived_loans || [];
  const activeLoansCount = loans.filter(l => !isLoanClosed(l)).length;

  const totalCapital = sumMoney(loans.map(l => l.original_principal || 0));
  const totalPrincipalDue = sumMoney(loans.map(l => l.balance?.principal || 0));
  const totalInterestDue = sumMoney(loans.map(l => l.balance?.interest || 0));
  const totalRepaid = sumMoney(payments.map(p => p.amount || 0));
  const installmentLoansCount = loans.filter(
    l =>
      l.terms_code === 'installment_reducing_v1' ||
      l.terms_code === 'installment_flat_v1' ||
      l.terms_code === 'installment_flat_v2'
  ).length;

  const clientMap = new Map(clients.map(c => [c.id, c]));
  const loanMap = new Map(loans.map(l => [l.id, l]));

  let doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${xmlPara('VELMURUGAN CAPITAL', {bold: true, size: 40, color: '0F1D2E', spaceAfter: 80})}
    ${xmlPara('Executive Business Ledger & Comprehensive Financial Archive', {bold: true, size: 28, color: '1E3A5F', spaceAfter: 200})}
    ${xmlPara(`Archive Generated: ${dateTimeIst(data.refreshed_at || new Date().toISOString())}`, {size: 20, color: '334155', spaceAfter: 60})}
    ${xmlPara('Classification: Confidential Executive Audit & Compliance Ledger', {bold: true, size: 20, color: '0369A1', spaceAfter: 240})}

    ${xmlPara('SECURITY & CREDENTIAL EXCLUSION GUARANTEE', {bold: true, size: 22, color: '0369A1', spaceBefore: 200, spaceAfter: 80})}
    ${xmlPara('In compliance with zero-knowledge financial security standards, this document contains purely operational accounting balances and transaction receipts. All customer authentication credentials, master password hashes, zero-knowledge secret vault ciphertext, and recovery phrases are explicitly excluded from this export and remain preserved on server infrastructure.', {size: 19, color: '334155', spaceAfter: 280})}

    ${xmlPara('1. EXECUTIVE FINANCIAL SUMMARY', {bold: true, size: 26, color: '0F1D2E', spaceBefore: 200, spaceAfter: 120})}
    ${xmlTable(
      [
        {label: 'Metric / Financial Indicator', width: 5500},
        {label: 'Value (INR)', width: 3500, numeric: true}
      ],
      [
        ['Total Registered Customer Accounts', `${clients.length} accounts (${clients.filter(c => c.active).length} active)`],
        ['Total Cumulative Capital Disbursed', money(totalCapital)],
        ['Active Principal Balance Outstanding', money(totalPrincipalDue)],
        ['Unpaid Accrued Interest Balance', money(totalInterestDue)],
        ['Total Verified Repayment Collections', money(totalRepaid)],
        ['Active Loan Contracts', `${activeLoansCount} active (${loans.length} total)`]
      ]
    )}

    ${xmlPara('2. CLIENT PORTFOLIO DIRECTORY', {bold: true, size: 26, color: '0F1D2E', spaceBefore: 360, spaceAfter: 120})}
    ${xmlTable(
      [
        {label: 'Code', width: 1400},
        {label: 'Customer Name', width: 2600},
        {label: 'Contact', width: 1800},
        {label: 'Status', width: 1200},
        {label: 'Principal Due', width: 2000, numeric: true}
      ],
      clients.map(c => {
        const clientLoans = loans.filter(l => l.client_id === c.id);
        const clientPrincipal = sumMoney(clientLoans.map(l => l.balance?.principal || 0));
        return [
          c.customer_code,
          c.name,
          c.phone || '—',
          c.active ? 'ACTIVE' : 'ARCHIVED',
          money(clientPrincipal)
        ];
      })
    )}

    ${xmlPara('3. LOAN REGISTRY', {bold: true, size: 26, color: '0F1D2E', spaceBefore: 360, spaceAfter: 120})}
    ${xmlTable(
      [
        {label: 'Loan #', width: 1400},
        {label: 'Client Name', width: 2200},
        {label: 'Terms', width: 1800},
        {label: 'Disbursed', width: 1500},
        {label: 'Total Balance', width: 2100, numeric: true}
      ],
      loans.map((l, idx) => {
        const c = clientMap.get(l.client_id);
        const totalPct = Number((Number(l.monthly_rate || 0) * Number(l.installment_months || 0)).toFixed(4));
        const termsLabel =
          l.terms_code === 'installment_flat_v2'
            ? l.installment_frequency === 'semimonthly'
              ? `${l.installment_months || '—'}m · ${(l.installment_months || 0) * 2}x 15-day (${l.monthly_rate}%/mo = ${totalPct}% total)`
              : `${l.installment_months || '—'}x Monthly Flat (${l.monthly_rate}%/mo = ${totalPct}% total)`
            : l.terms_code === 'installment_flat_v1'
            ? `${l.installment_months || '—'}x Flat (${l.monthly_rate}% total)`
            : l.terms_code === 'installment_reducing_v1'
            ? `${l.installment_months || '—'}x Reducing (${l.monthly_rate}%/mo)`
            : `Monthly (${l.monthly_rate}%/mo)`;
        return [
          `LN-${idx + 1} (${l.id.slice(0, 6).toUpperCase()})`,
          c ? c.name : 'Unknown',
          termsLabel,
          date(l.disbursed_on),
          money(l.balance?.total || 0)
        ];
      })
    )}

    ${
      installments.length > 0
        ? `${xmlPara(`4. FROZEN INSTALLMENT SCHEDULES (${installmentLoansCount} installment loans)`, {bold: true, size: 26, color: '0F1D2E', spaceBefore: 360, spaceAfter: 120})}
    ${xmlTable(
      [
        {label: 'Loan / Inst #', width: 2000},
        {label: 'Due Date', width: 1500},
        {label: 'Principal Due', width: 1800, numeric: true},
        {label: 'Interest Due', width: 1800, numeric: true},
        {label: 'Remaining', width: 1900, numeric: true}
      ],
      installments.map(inst => {
        const rem = fromPaise(
          Math.max(
            0,
            toPaise(inst.total_due) - toPaise(inst.principal_paid) - toPaise(inst.interest_paid)
          )
        );
        return [
          `${inst.loan_id.slice(0, 6).toUpperCase()} #${inst.installment_number}`,
          date(inst.due_on),
          money(inst.principal_due),
          money(inst.interest_due),
          rem === 0 ? 'PAID' : money(rem)
        ];
      })
    )}`
        : ''
    }

    ${xmlPara(`${installments.length > 0 ? '5' : '4'}. PAYMENT & REPAYMENT RECEIPTS LEDGER`, {bold: true, size: 26, color: '0F1D2E', spaceBefore: 360, spaceAfter: 120})}
    ${xmlTable(
      [
        {label: 'Receipt #', width: 1600},
        {label: 'Customer', width: 2200},
        {label: 'Date', width: 1600},
        {label: 'Amount Paid', width: 1800, numeric: true},
        {label: 'Interest Cleared', width: 1800, numeric: true}
      ],
      payments.map((p, idx) => {
        const l = loanMap.get(p.loan_id);
        const c = l ? clientMap.get(l.client_id) : null;
        return [
          p.reference || `RCT-${idx + 1}`,
          c ? c.name : 'Unknown',
          date(p.paid_on),
          money(p.amount),
          money(p.interest_paid)
        ];
      })
    )}

    ${
      archivedLoans.length > 0
        ? `${xmlPara(`${installments.length > 0 ? '6' : '5'}. HISTORY OF CLEARED LOANS (${archivedLoans.length} archived)`, {bold: true, size: 26, color: '0F1D2E', spaceBefore: 360, spaceAfter: 120})}
    ${xmlTable(
      [
        {label: 'Client', width: 2200},
        {label: 'Loan #', width: 1400},
        {label: 'Disbursed', width: 1500},
        {label: 'Principal', width: 1900, numeric: true},
        {label: 'Total Repaid', width: 2000, numeric: true}
      ],
      archivedLoans.map(a => [
        `${a.client_name} (${a.customer_code})`,
        a.id.slice(0, 6).toUpperCase(),
        date(a.disbursed_on),
        money(a.original_principal),
        money(a.total_repaid)
      ])
    )}`
        : ''
    }

    ${xmlPara(`${(installments.length > 0 ? 6 : 5) + (archivedLoans.length > 0 ? 1 : 0)}. COMPLIANCE & TAMPER-EVIDENT RECORD CERTIFICATION`, {bold: true, size: 24, color: '0F1D2E', spaceBefore: 360, spaceAfter: 80})}
    ${xmlPara('Every payment receipt recorded in this ledger carries an immutable, tamper-evident record. Payments clear unpaid posted interest first or allocate custom Interest and Capital splits on monthly_remaining_v1 loans, and follow chronological installment schedules on installment_flat_v1, installment_flat_v2, and installment_reducing_v1 loans. Database level Row-Level Security (RLS) ensures full tenant isolation.', {size: 19, color: '334155', spaceAfter: 200})}

    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const wordRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
</Relationships>`;

  const encoder = new TextEncoder();
  const zipBytes = createZip([
    {name: '[Content_Types].xml', data: encoder.encode(contentTypes)},
    {name: '_rels/.rels', data: encoder.encode(rels)},
    {name: 'word/document.xml', data: encoder.encode(doc)},
    {name: 'word/_rels/document.xml.rels', data: encoder.encode(wordRels)}
  ]);

  return zipBytes;
}

export function downloadDocx(filename: string, bytes: Uint8Array): void {
  downloadBytes(
    filename,
    bytes as BlobPart,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
}
