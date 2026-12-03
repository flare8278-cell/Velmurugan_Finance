export type Installment = {
  number: number;
  principal: number;
  interest: number;
  payment: number;
  remainingPrincipal: number;
};

export type InstallmentScheduleFrequency = 'monthly' | 'semimonthly';

/** Scales a percentage (up to 4 decimals) into half-up rounded integer paise. */
export function percentOfPaise(amountPaise: number, ratePercent: number, multiplier = 1): number {
  const rateScaled = Math.round(ratePercent * 10000);
  return Number(
    (BigInt(amountPaise) * BigInt(rateScaled) * BigInt(multiplier) * 2n + 1_000_000n) / 2_000_000n
  );
}

/** Amounts are integer paise. Legacy reducing-balance monthly EMI calculator preserved for existing schedules. */
export function calculateInstallments(
  principalPaise: number,
  monthlyRatePercent: number,
  months: number
): Installment[] {
  if (!Number.isSafeInteger(principalPaise) || principalPaise < months || principalPaise > 100_000_000_000) {
    throw new RangeError('Enter a valid loan principal.');
  }
  if (!Number.isInteger(months) || months < 1 || months > 360) {
    throw new RangeError('Enter a repayment term between 1 and 360 months.');
  }
  if (!Number.isFinite(monthlyRatePercent) || monthlyRatePercent < 0 || monthlyRatePercent > 100) {
    throw new RangeError('Enter a monthly interest rate between 0 and 100%.');
  }
  const rate = monthlyRatePercent / 100;
  const monthlyPayment = Math.round(rate === 0
    ? principalPaise / months
    : principalPaise * rate / -Math.expm1(-months * Math.log1p(rate)));
  let balance = principalPaise;
  return Array.from({length: months}, (_, index) => {
    const remainingMonths = months - index - 1;
    const interest = percentOfPaise(balance, monthlyRatePercent);
    const principal = remainingMonths === 0
      ? balance
      : Math.min(balance - remainingMonths, Math.max(1, monthlyPayment - interest));
    balance -= principal;
    return {number: index + 1, principal, interest, payment: principal + interest, remainingPrincipal: balance};
  });
}

function splitFlatInstallments(
  principalPaise: number,
  totalInterestPaise: number,
  installmentCount: number
): Installment[] {
  const totalRepaymentPaise = principalPaise + totalInterestPaise;
  const targetPayment = Math.floor((2 * totalRepaymentPaise + installmentCount) / (2 * installmentCount));
  const idealInterest = Math.floor((2 * totalInterestPaise + installmentCount) / (2 * installmentCount));

  let remainingPrincipal = principalPaise;
  let remainingInterest = totalInterestPaise;

  return Array.from({length: installmentCount}, (_, index) => {
    const remainingRows = installmentCount - index - 1;
    let principal: number;
    let interest: number;
    if (remainingRows === 0) {
      principal = remainingPrincipal;
      interest = remainingInterest;
    } else {
      const maxPrincipal = remainingPrincipal - remainingRows;
      interest = Math.max(0, Math.min(remainingInterest, idealInterest));
      const rawPrincipal = targetPayment - interest;
      principal = Math.max(1, Math.min(maxPrincipal, rawPrincipal));
    }
    remainingPrincipal -= principal;
    remainingInterest -= interest;
    return {
      number: index + 1,
      principal,
      interest,
      payment: principal + interest,
      remainingPrincipal
    };
  });
}

/**
 * Amounts are integer paise. Applies a one-time total interest percentage
 * to original principal (e.g. 20000 at 20% = 24000) and splits across `months`,
 * matching PostgreSQL `finance_private.generate_flat_installment_schedule` to the paise.
 */
export function calculateFlatInstallments(
  principalPaise: number,
  totalRatePercent: number,
  months: number
): Installment[] {
  if (!Number.isInteger(months) || months < 1 || months > 360) {
    throw new RangeError('Enter a repayment term between 1 and 360 months.');
  }
  if (!Number.isSafeInteger(principalPaise) || principalPaise < months || principalPaise > 10_000_000_000) {
    throw new RangeError('Enter a valid loan principal.');
  }
  if (!Number.isFinite(totalRatePercent) || totalRatePercent < 0 || totalRatePercent > 100) {
    throw new RangeError('Enter a total interest rate between 0 and 100%.');
  }

  const totalInterestPaise = percentOfPaise(principalPaise, totalRatePercent);
  return splitFlatInstallments(principalPaise, totalInterestPaise, months);
}

/**
 * Amounts are integer paise. Multiplies monthly interest rate by `months` to get
 * total interest (e.g. 4%/mo x 10 mo = 40%) and splits across `months` (monthly)
 * or `months * 2` (every 15 days), matching PostgreSQL
 * `finance_private.generate_monthly_rate_installment_schedule` bit-for-bit.
 */
export function calculateMonthlyRateInstallments(
  principalPaise: number,
  monthlyRatePercent: number,
  months: number,
  frequency: InstallmentScheduleFrequency = 'monthly'
): Installment[] {
  if (!Number.isInteger(months) || months < 1 || months > 360) {
    throw new RangeError('Enter a repayment term between 1 and 360 months.');
  }
  if (frequency !== 'monthly' && frequency !== 'semimonthly') {
    throw new RangeError('Select monthly or every 15 days installment frequency.');
  }
  const installmentCount = frequency === 'semimonthly' ? months * 2 : months;
  if (!Number.isSafeInteger(principalPaise) || principalPaise < installmentCount || principalPaise > 10_000_000_000) {
    throw new RangeError('Enter a valid loan principal.');
  }
  if (!Number.isFinite(monthlyRatePercent) || monthlyRatePercent < 0 || monthlyRatePercent > 100) {
    throw new RangeError('Enter a monthly interest rate between 0 and 100%.');
  }

  const totalInterestPaise = percentOfPaise(principalPaise, monthlyRatePercent, months);
  return splitFlatInstallments(principalPaise, totalInterestPaise, installmentCount);
}
