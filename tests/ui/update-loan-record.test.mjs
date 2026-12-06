import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('SQL migration defines finance_update_loan_record with SECURITY INVOKER wrapper, payment guards, and schedule recalculation', () => {
  const sql = fs.readFileSync(
    path.resolve('supabase/migrations/20261206110000_update_loan_record.sql'),
    'utf8'
  );
  assert.match(sql, /create or replace function finance_private\.update_loan_record\(/);
  assert.match(
    sql,
    /create or replace function public\.finance_update_loan_record\([\s\S]*security invoker set search_path = ''/
  );
  assert.match(sql, /grant execute on function public\.finance_update_loan_record\(uuid, numeric, numeric, date\) to authenticated;/);
  assert.match(sql, /v_loan\.cleared_archived_at is not null/);
  assert.match(sql, /New capital cannot be less than capital already repaid/);
  assert.match(sql, /Loan date cannot be after an existing payment date/);
  assert.match(sql, /v_due := \(p_date \+ make_interval\(months => v_period_idx\)\)::date;/);
  assert.match(sql, /set due_on = \('1900-01-01'::date \+ installment_number\)/);
  assert.match(sql, /'loan\.record_updated'/);
});

test('App.tsx Change record modal supports editing capital, monthly interest rate, and loan date for monthly and installment loans', () => {
  const appCode = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  assert.match(appCode, /edit_loan:\s*'Update loan record'/);
  assert.match(appCode, /Capital \/ Originally borrowed \(₹\)/);
  assert.match(appCode, /Date given \(Borrowed on\)/);
  assert.match(appCode, /Updated Loan Schedule Preview/);
  assert.match(appCode, /rpc\('finance_update_loan_record'/);

  const changeRecordBtns = appCode.match(/>\s*Change record\s*</g) || [];
  assert.equal(changeRecordBtns.length, 2, 'ClientDetailModal and LoanCard must both label button Change record');
  assert.doesNotMatch(appCode, /Change rate/);
});
