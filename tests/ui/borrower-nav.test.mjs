import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

test('Types and icons support borrower navigation and Profile page', () => {
  const typesCode = readFileSync(resolve(root, 'src/types.ts'), 'utf8');
  assert.match(typesCode, /'profile'/, 'Page type must include profile');

  const iconsCode = readFileSync(resolve(root, 'src/icons.tsx'), 'utf8');
  assert.match(iconsCode, /case 'profile':[\s\S]*?return <UserIcon/, 'PageIcon must return UserIcon for profile');
  assert.match(iconsCode, /export function OverviewIcon/, 'Must export OverviewIcon');
  assert.match(iconsCode, /export function LoansIcon/, 'Must export LoansIcon');
  assert.match(iconsCode, /export function UserIcon/, 'Must export UserIcon');
});

test('App.tsx implements borrower Home, Loans, Profile views and mobile bottom tabs', () => {
  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');

  // Borrower pages definition
  assert.match(appCode, /:\s*\['overview',\s*'loans',\s*'profile'\]/, 'Borrower pages must be overview, loans, profile');
  assert.match(appCode, /profile:\s*'Profile'/, 'labels must define profile: Profile');

  // Page safety redirect
  assert.match(appCode, /!\[\s*'overview',\s*'loans',\s*'profile'\s*\]\.includes\(page\)/, 'Must restrict borrower to allowed pages');

  // Mobile bottom navigation
  assert.match(appCode, /<nav className="borrower-bottom-nav"/, 'Must render borrower-bottom-nav when not owner');
  assert.match(appCode, /bottom-nav-item/, 'Must contain bottom-nav-item buttons');
  assert.match(appCode, /aria-current=\{page === 'overview' \? 'page' : undefined\}/, 'Must set aria-current for Home tab');
  assert.match(appCode, /aria-current=\{page === 'loans' \? 'page' : undefined\}/, 'Must set aria-current for Loans tab');
  assert.match(appCode, /aria-current=\{page === 'profile' \? 'page' : undefined\}/, 'Must set aria-current for Profile tab');

  // Borrower views
  assert.match(appCode, /<BorrowerHomeView/, 'Must render BorrowerHomeView on overview');
  assert.match(appCode, /<BorrowerLoansView/, 'Must render BorrowerLoansView on loans');
  assert.match(appCode, /<BorrowerProfileView/, 'Must render BorrowerProfileView on profile');

  // Borrower Home: monthly status distinguishing upcoming from paid + exact 4 cards, no lower panels
  assert.match(appCode, /summarizeBorrowerHome\(/, 'Home must derive metrics via summarizeBorrowerHome');
  assert.match(appCode, /className=\{'borrower-home-status ' \+ statusClass\}/, 'Home must render borrower-home-status card');
  assert.match(appCode, /Current month paid/, 'Home cleared status must identify paid current-month interest');
  assert.match(appCode, /Posted interest cleared · Upcoming \(pre-posting\)/, 'Home cleared status must distinguish pre-posting upcoming from paid');
  assert.match(appCode, /label="Total outstanding"/, 'Home must render Total outstanding card');
  assert.match(appCode, /label="Upcoming interest estimate"/, 'Home must render Upcoming interest estimate card');
  assert.match(appCode, /label="Posted unpaid interest"/, 'Home must render Posted unpaid interest card');
  assert.match(appCode, /label="Active loans"/, 'Home must render Active loans card');

  // Installment placeholders removed from borrower screens
  assert.ok(!appCode.includes('No persisted installment schedule'), 'Must remove installment schedule placeholder notice');
  assert.ok(!appCode.includes('Installment Calculations'), 'Must remove installment specification placeholder banner');
  assert.match(appCode, /Borrower identity fields, KYC document uploads.*await user specifications/, 'Must note identity verification awaits user specs under Profile');

  // Active-first Loans with preserved access to closed loans & receipts + persisted installment support
  assert.match(appCode, /partitionAndSortBorrowerLoans\(/, 'Loans must separate and sort active loans first');
  assert.match(appCode, /Closed &amp; receipts/, 'Loans must preserve access to closed loans and paid receipts');
  assert.match(appCode, /Closed loan paid receipts/, 'Closed tab must expose paid receipts for closed loans');
  assert.match(appCode, /allocateLoanInterestCharges\(/, 'Loans must allocate real interest charges');
  assert.match(appCode, /allocateLoanInstallments\(/, 'Loans must allocate persisted installment schedules');
  assert.match(appCode, /calculateMonthlyRateInstallments\(/, 'Owner disbursement must preview monthly-rate installment schedule');
  assert.match(appCode, /Monthly interest rate \(%\)/, 'Owner disbursement must label rate as Monthly interest rate (%)');
  assert.match(appCode, /Every 15 days \(\+15 days\)/, 'Owner disbursement must offer 15-day installment schedule');
  assert.match(appCode, /Monthly \(same date\)/, 'Owner disbursement must offer same-date monthly installment schedule');
  assert.match(appCode, /getInstallmentScheduledDueOnYmd\(/, 'Owner disbursement must preview installment due dates directly from Date given');
  assert.match(appCode, /finance_disburse_installments_v2/, 'Owner loan disbursement must invoke finance_disburse_installments_v2 for installment loans');
  assert.match(appCode, /getLoanPayments\(/, 'Loans detail must filter paid history per loan');
  assert.match(appCode, /getInstallmentReceipts\(/, 'Paid installment rows must resolve contributing receipts via installment allocations');
  assert.match(appCode, /Download receipt/, 'Loans and receipt modal must support downloading receipts');

  // Preserved questions and receipt viewing
  assert.match(appCode, /<QuestionThreads/, 'Must preserve QuestionThreads under Profile');
  assert.match(appCode, /setReceipt/, 'Must support viewing official payment receipts');
  assert.match(appCode, /Vetri \(Karur\)/, 'Financer contact must display Vetri (Karur)');
  assert.match(appCode, /velmurugancapital2026@gmail\.com/, 'Support email must display velmurugancapital2026@gmail.com');
  assert.match(appCode, /Coimbatore, Tamil Nadu/, 'Office location must display Coimbatore, Tamil Nadu');

  // Velmurugan Capital brand updates & preserved infrastructure/compatibility
  assert.match(appCode, /Velmurugan <b className="gold">Capital<\/b>/, 'Sidebar split logo must display Velmurugan Capital');
  assert.ok(!appCode.includes('Velmurugan Finance'), 'App.tsx must not display Velmurugan Finance in UI copy');
  assert.match(appCode, /VELMURUGAN CAPITAL/, 'Receipt modal must display VELMURUGAN CAPITAL');
  assert.match(appCode, /velmurugan-capital-archive-/, 'DOCX archive download must use velmurugan-capital-archive filename');
  assert.match(appCode, /PURGE-VELMURUGAN-FINANCE/, 'SQL purge confirmation phrase must remain compatible');
  const docxCode = readFileSync(resolve(root, 'src/docxArchive.ts'), 'utf8');
  assert.match(docxCode, /'VELMURUGAN CAPITAL'/, 'DOCX archive header must display VELMURUGAN CAPITAL');
  assert.match(docxCode, /installment_flat_v2/, 'DOCX archive must format installment_flat_v2 terms');
  assert.match(docxCode, /15-day/, 'DOCX archive must label semimonthly 15-day installment schedules');
  const vaultCode = readFileSync(resolve(root, 'src/vault.ts'), 'utf8');
  assert.match(vaultCode, /velmurugan-finance:v1:/, 'Vault AES-GCM AAD must preserve existing ciphertext/backup compatibility');
});

test('styles.css contains mobile bottom nav and borrower view styling', () => {
  const css = readFileSync(resolve(root, 'src/styles.css'), 'utf8');

  // Hidden on desktop, fixed bottom on mobile
  assert.match(css, /\.borrower-bottom-nav\s*\{\s*display:\s*none;/, 'bottom nav must be hidden on desktop');
  assert.match(css, /@media\s*\(max-width:\s*600px\)[\s\S]*?\.borrower-bottom-nav\s*\{[\s\S]*?position:\s*fixed/, 'bottom nav must be fixed at <=600px');
  assert.match(css, /\.borrower-shell\s+\.main-content\s*\{[\s\S]*?padding-bottom:/, 'main-content must have bottom padding on mobile in borrower-shell');

  // Component styles
  assert.match(css, /\.borrower-home-status\.status-cleared/, 'CSS must style green cleared Home monthly status');
  assert.match(css, /\.loan-scope-bar/, 'CSS must style loan active/closed filter tabs');
  assert.match(css, /\.borrower-month-status-card/, 'CSS must style borrower-month-status-card');
  assert.match(css, /\.borrower-month-status-card\.status-overdue/, 'CSS must style overdue status card');
  assert.match(css, /\.borrower-charge-badge/, 'CSS must style charge status badge');
  assert.match(css, /\.borrower-allocation-note/, 'CSS must style borrower allocation note');
  assert.match(css, /\.borrower-notice-card/, 'CSS must style borrower notice card');
  assert.match(css, /\.receipt-row-actions/, 'CSS must style receipt row actions');
  assert.match(css, /\.borrower-profile-card/, 'CSS must style borrower profile card');
  assert.match(css, /\.bottom-nav-item\.active/, 'CSS must style active bottom nav tab');
  assert.match(css, /@media\s*\(max-width:\s*600px\)[\s\S]*?\.topbar-actions\s+\.date-label\s*\{\s*display:\s*none;/, 'CSS must hide date-label in topbar on <=600px screens');

  const themeCss = readFileSync(resolve(root, 'src/paty-theme.css'), 'utf8');
  assert.match(themeCss, /\.topbar\s*\{\s*background:\s*rgba\(16,\s*26,\s*38,\s*0\.96\)/, 'paty-theme.css must keep opaque 0.96 topbar background');
});
