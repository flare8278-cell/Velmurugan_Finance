import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatDueDeltaLabel,
  formatOrdinal,
  formatOrdinalDate
} from '../../src/borrowerLedger.ts';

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

  // Borrower Home: exactly three summary cards, in order
  const homeCode = appCode.slice(
    appCode.indexOf('function BorrowerHomeView('),
    appCode.indexOf('function BorrowerLoansView(')
  );
  assert.match(homeCode, /summarizeClientHome\(/, 'Home must derive figures via summarizeClientHome');
  assert.deepEqual(
    [...homeCode.matchAll(/<h2 id="bh-[a-z]+">([^<]+)<\/h2>/g)].map(m => m[1]),
    ['Total outstanding', 'Due this month', 'Active loans'],
    'Home must render exactly three summary cards in order'
  );
  assert.match(homeCode, /You’re all paid up this month/, 'Home must show the paid-up message');
  assert.match(homeCode, /No payments due this month/, 'Home must show the nothing-scheduled message');
  assert.match(homeCode, /pastUnpaid === 0 \? \([\s\S]{0,80}You’re all paid up/, 'Paid-up message requires no older dues');
  assert.match(homeCode, /Past payments still unpaid · /, 'Home must show older unpaid payments');
  assert.match(homeCode, /Past payment amount unavailable/, 'Home must not show ₹0 for an unknown past amount');
  assert.match(homeCode, /View loans/, 'Home must link to the Loans page');
  assert.doesNotMatch(homeCode, /Posted unpaid interest|<Stat\b/, 'Home must not show extra metrics');

  // Installment placeholders removed from borrower screens
  assert.ok(!appCode.includes('No persisted installment schedule'), 'Must remove installment schedule placeholder notice');
  assert.ok(!appCode.includes('Installment Calculations'), 'Must remove installment specification placeholder banner');
  assert.doesNotMatch(appCode, /KYC document uploads.*await user specifications/, 'Profile should omit unfinished feature placeholders');

  // Active-first Loans with preserved access to closed loans & receipts + persisted installment support
  assert.match(appCode, /partitionAndSortBorrowerLoans\(/, 'Loans must separate and sort active loans first');
  assert.match(appCode, /Closed &amp; receipts/, 'Loans must preserve access to closed loans and paid receipts');
  assert.match(appCode, /View Receipts/, 'Closed loan cards must expose View Receipts button directly');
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
  assert.match(themeCss, /\.bh-cards/, 'paty-theme.css must style Client Home cards');
  assert.match(themeCss, /\.b-seg-tabs/, 'paty-theme.css must style segmented borrower loan tabs');
  assert.match(themeCss, /\.b-loan-card/, 'paty-theme.css must style borrower loan cards');
  assert.match(themeCss, /\.b-detail-hero/, 'paty-theme.css must style borrower detail hero card');
  assert.match(themeCss, /\.b-period-card/, 'paty-theme.css must style borrower schedule period cards');
});

test('Borrower loan view supports unified card, detail hero, and schedule cards for both installment and monthly loans', () => {
  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');

  assert.match(appCode, /View Details/, 'Borrower loan card must expose View Details action');
  assert.match(appCode, /Instalment Details/, 'Installment loan card must expose Instalment Details action');
  assert.match(appCode, /Monthly Schedule/, 'Monthly interest loan card must expose Monthly Schedule action');
  assert.match(appCode, /View Instalment Details/, 'Installment detail view must link to View Instalment Details');
  assert.match(appCode, /View Monthly Interest Details/, 'Monthly detail view must link to View Monthly Interest Details');
  assert.match(appCode, /Details of Instalment/, 'Installment schedule subview must show Details of Instalment header');
  assert.match(appCode, /Details of Monthly Interest/, 'Monthly schedule subview must show Details of Monthly Interest header');
  assert.match(appCode, /Payment Receipts &amp; History/, 'Both loan detail views must link to Payment Receipts & History');

  assert.equal(formatOrdinal(1), '1st');
  assert.equal(formatOrdinal(2), '2nd');
  assert.equal(formatOrdinal(3), '3rd');
  assert.equal(formatOrdinal(11), '11th');
  assert.equal(formatOrdinal(22), '22nd');
  assert.equal(formatOrdinalDate('2027-01-03'), '3rd Jan, 2027');
  assert.equal(formatDueDeltaLabel('2027-01-03', '2026-12-09'), 'In 25 days');
  assert.equal(formatDueDeltaLabel('2026-12-09', '2026-12-09'), 'Due today');
  assert.equal(formatDueDeltaLabel('2026-12-05', '2026-12-09'), '4 days ago');
});

test('Borrower profile matches menu layout with Not available Bank Accounts and Setup Autopay', () => {
  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  assert.match(appCode, /bp-hero-card/, 'Profile must render centered bp-hero-card');
  assert.doesNotMatch(appCode, /bp-promo-card/, 'Request Loan banner must be moved off Profile onto Home');
  assert.match(appCode, /bh-request-section/, 'Home must render Request a loan section');
  assert.match(appCode, /Property Loan/, 'Home Request Loan must offer Property Loan');
  assert.match(appCode, /Gold Loan/, 'Home Request Loan must offer Gold Loan');
  assert.match(appCode, /Personal Loan/, 'Home Request Loan must offer Personal Loan');
  assert.match(appCode, /owner-loan-notify-bar/, 'Owner Home must render small loan request notify bar');
  assert.match(appCode, /loan-requests-panel/, 'Owner Questions view must list who requested a loan');
  assert.match(appCode, /<strong>Bank Accounts<\/strong>[\s\S]*?Not available/, 'Profile must display Bank Accounts as Not available');
  assert.match(appCode, /<strong>Setup Autopay<\/strong>[\s\S]*?Not available/, 'Profile must display Setup Autopay as Not available');
  assert.match(appCode, /<strong>Profile Photo<\/strong>/, 'Profile must include Profile Photo section');
  assert.match(appCode, /<strong>Documents<\/strong>/, 'Profile must include Documents upload section');
  assert.match(appCode, /<strong>Help &amp; Feedback<\/strong>/, 'Profile must include Help & Feedback section');
  assert.match(appCode, /<strong>About Us<\/strong>/, 'Profile must include About Us section');

  const themeCss = readFileSync(resolve(root, 'src/paty-theme.css'), 'utf8');
  assert.match(themeCss, /\.bp-hero-card/, 'paty-theme.css must style bp-hero-card');
  assert.match(themeCss, /\.bp-menu-group/, 'paty-theme.css must style bp-menu-group');
});
