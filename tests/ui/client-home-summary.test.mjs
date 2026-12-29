import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeClientHome} from '../../src/clientHomeSummary.ts';

const TODAY = '2027-01-10';

const monthlyLoan = (over = {}) => ({
  id: 'm1',
  client_id: 'c1',
  original_principal: 20000,
  monthly_rate: 2,
  disbursed_on: '2026-11-20',
  first_due_on: '2026-12-20',
  next_due_on: '2027-01-20',
  terms_code: 'monthly_remaining_v1',
  balance: {principal: 20000, interest: 0, total: 20000, max_payment: 20000, advance_interest: 0},
  ...over
});

const installmentLoan = (over = {}) => ({
  id: 'i1',
  client_id: 'c1',
  original_principal: 14000,
  monthly_rate: 1,
  disbursed_on: '2026-12-25',
  first_due_on: '2027-01-25',
  next_due_on: '2027-01-25',
  terms_code: 'installment_flat_v2',
  balance: {principal: 14000, interest: 0, total: 14000, max_payment: 15000},
  ...over
});

const row = (n, due_on, over = {}) => ({
  id: `r${n}`,
  loan_id: 'i1',
  installment_number: n,
  due_on,
  principal_due: 7000,
  interest_due: 500,
  total_due: 7500,
  remaining_principal: 0,
  principal_paid: 0,
  interest_paid: 0,
  paid_on: null,
  ...over
});
const paid = {principal_paid: 7000, interest_paid: 500};
const charge = (due_on, amount = 400) => ({
  id: 'c-' + due_on, loan_id: 'm1', due_on, principal_basis: 20000, rate: 2, amount
});
const payment = interest_paid => ({
  id: 'p1', loan_id: 'm1', amount: interest_paid, interest_paid, principal_paid: 0,
  paid_on: '2027-01-05', method: 'Cash', reference: '', created_at: '2027-01-05T00:00:00Z'
});

test('Client Home totals split by loan type and always add up', () => {
  const s = summarizeClientHome(
    [monthlyLoan(), installmentLoan()], [], [], TODAY,
    [row(1, '2027-01-25'), row(2, '2027-02-25')]
  );
  assert.deepEqual(s.outstanding, {total: 35000, monthlyInterest: 20000, installment: 15000});
  assert.deepEqual(s.dueThisMonth, {
    total: 7900, monthlyInterest: 400, installment: 7500, state: 'due', nextDueOn: '2027-01-20', pastUnpaid: 0
  });
  assert.equal(s.activeLoansCount, 2);
});

test('Part payments reduce this month; advance interest offsets the unposted charge', () => {
  const s = summarizeClientHome(
    [monthlyLoan(), installmentLoan()], [], [payment(150)], TODAY,
    [row(1, '2027-01-25', {interest_paid: 500, principal_paid: 1000}), row(2, '2027-02-25')]
  );
  assert.equal(s.dueThisMonth.monthlyInterest, 250);
  assert.equal(s.dueThisMonth.installment, 6000);
});

test('Paid charges are skipped when choosing the next due date', () => {
  const s = summarizeClientHome(
    [monthlyLoan({next_due_on: '2027-02-05'}), installmentLoan()],
    [charge('2027-01-05')], [payment(400)], TODAY, [row(1, '2027-01-25')]
  );
  assert.equal(s.dueThisMonth.total, 7500);
  assert.equal(s.dueThisMonth.nextDueOn, '2027-01-25');
});

test('Paid up is distinct from nothing scheduled this month', () => {
  const paidUp = summarizeClientHome(
    [installmentLoan()], [], [], TODAY, [row(1, '2027-01-05', paid), row(2, '2027-02-05')]
  ).dueThisMonth;
  assert.equal(paidUp.state, 'paid_up');
  assert.equal(paidUp.total, 0);
  assert.equal(paidUp.nextDueOn, null);

  const none = summarizeClientHome([monthlyLoan({next_due_on: '2027-02-20'})], [], [], TODAY);
  assert.equal(none.dueThisMonth.state, 'none_scheduled');
  assert.equal(summarizeClientHome([], [], [], TODAY).dueThisMonth.state, 'none_scheduled');
});

test('Earlier arrears and future months stay out of this month; a posted charge is not counted twice', () => {
  const s = summarizeClientHome(
    [monthlyLoan({
      next_due_on: '2027-01-10',
      balance: {principal: 20000, interest: 800, total: 20800, max_payment: 20800}
    })],
    [charge('2026-12-20'), charge('2027-01-10')], [], TODAY
  );
  assert.equal(s.outstanding.total, 20800);
  assert.equal(s.dueThisMonth.total, 400);
});

test('A missing installment schedule is reported instead of guessed', () => {
  const s = summarizeClientHome([monthlyLoan(), installmentLoan()], [], [], TODAY, []);
  assert.equal(s.dueThisMonth.state, 'unavailable');
});

test('Closed loans are excluded from the active count and balance', () => {
  const closed = monthlyLoan({balance: {principal: 0, interest: 0, total: 0, max_payment: 0}});
  const s = summarizeClientHome([closed, installmentLoan()], [], [], TODAY, [row(1, '2027-01-25')]);
  assert.equal(s.activeLoansCount, 1);
  assert.equal(s.closedLoansCount, 1);
  assert.equal(s.outstanding.monthlyInterest, 0);
});

const arrearsLoan = (interest, next_due_on) =>
  monthlyLoan({
    next_due_on,
    balance: {principal: 20000, interest, total: 20000 + interest, max_payment: 20000 + interest}
  });

test('Past unpaid: older dues only', () => {
  const s = summarizeClientHome(
    [arrearsLoan(400, '2027-02-20')], [charge('2026-12-20')], [], TODAY
  );
  assert.equal(s.dueThisMonth.state, 'none_scheduled');
  assert.equal(s.dueThisMonth.total, 0);
  assert.equal(s.dueThisMonth.pastUnpaid, 400);
  assert.equal(s.outstanding.total, 20400);
});

test('Past unpaid: current-month dues only, even when already late', () => {
  const s = summarizeClientHome(
    [installmentLoan()], [], [], TODAY, [row(1, '2027-01-05'), row(2, '2027-02-05')]
  );
  assert.equal(s.dueThisMonth.total, 7500);
  assert.equal(s.dueThisMonth.pastUnpaid, 0);
});

test('Past unpaid: older and current dues stay separate across loan types and part payments', () => {
  const s = summarizeClientHome(
    [arrearsLoan(400, '2027-01-20'), installmentLoan()],
    [charge('2026-12-20', 550)], [payment(150)], TODAY,
    [row(1, '2026-12-25', {interest_paid: 500, principal_paid: 2900}), row(2, '2027-01-25')]
  );
  assert.equal(s.dueThisMonth.pastUnpaid, 4500);
  assert.equal(s.dueThisMonth.total, 7900);
  assert.equal(s.dueThisMonth.nextDueOn, '2027-01-20');
});

test('Past unpaid: this month paid on one loan while another has older dues', () => {
  const s = summarizeClientHome(
    [arrearsLoan(400, '2027-02-20'), installmentLoan()], [charge('2026-12-20')], [], TODAY,
    [row(1, '2027-01-05', paid), row(2, '2027-02-05')]
  );
  assert.equal(s.dueThisMonth.state, 'paid_up');
  assert.equal(s.dueThisMonth.pastUnpaid, 400);
});

test('Past unpaid: a missing schedule is unknown, even if another loan has known older dues', () => {
  const s = summarizeClientHome(
    [arrearsLoan(400, '2027-02-20'), installmentLoan()], [charge('2026-12-20')], [], TODAY, []
  );
  assert.equal(s.dueThisMonth.pastUnpaid, null);
});

test('A missing schedule with a zero server balance is unknown, not settled', () => {
  const noRows = installmentLoan({balance: {principal: 0, interest: 0, total: 0, max_payment: 0}});
  const s = summarizeClientHome([monthlyLoan(), noRows], [], [], TODAY, []);
  assert.deepEqual(s.outstanding, {total: null, monthlyInterest: 20000, installment: null});
  assert.equal(s.dueThisMonth.state, 'unavailable');
  assert.equal(s.dueThisMonth.pastUnpaid, null);
});

test('Month boundary: the 1st belongs to this month, the day before is past unpaid', () => {
  const rows = [row(1, '2026-12-31'), row(2, '2027-01-01'), row(3, '2027-01-31'), row(4, '2027-02-01')];
  for (const today of ['2027-01-01', '2027-01-31']) {
    const due = summarizeClientHome([installmentLoan()], [], [], today, rows).dueThisMonth;
    assert.equal(due.total, 15000);
    assert.equal(due.pastUnpaid, 7500);
    assert.equal(due.nextDueOn, '2027-01-01');
  }
});
