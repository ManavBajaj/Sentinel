// Applies a defence level's rules to one payment. Pure function: no Flagsmith, no network.
// Returns null if the payment may go to the bank, or the reason it is blocked.
//
//   payment: { amount, card: { country }, otpPassed }
//   rules:   { otp, min_amount, max_failed_tries_per_card_per_hour, block_foreign_cards }
//   context: { shopCountry, triesThisHour, experimentOtp, knownCustomer }
//     triesThisHour: times this card already FAILED or was blocked at this shop in the last hour
//     experimentOtp: true if Sentinel's experiment put this card in the "OTP" group
//     knownCustomer: true if this card has paid successfully at this shop before
export function checkRules(payment, rules, { shopCountry, triesThisHour, experimentOtp = false, knownCustomer = false }) {
  if (payment.amount < (rules.min_amount ?? 1)) return 'below_min_amount';

  if (rules.block_foreign_cards && payment.card.country !== shopCountry) return 'foreign_card';

  if (rules.known_customers_only && !knownCustomer) return 'unknown_card';

  const maxTries = rules.max_failed_tries_per_card_per_hour;
  if (maxTries != null && triesThisHour >= maxTries) return 'too_many_tries';

  const otpNeeded = experimentOtp || rules.otp === 'always' || (rules.otp === 'under_50' && payment.amount < 50);
  if (otpNeeded && !payment.otpPassed) return 'otp_required';

  return null;
}

// Plain-English reasons for the dashboard.
export const REASONS = {
  below_min_amount: 'Amount below the minimum',
  foreign_card: 'Foreign card blocked',
  unknown_card: 'New card during lockdown',
  too_many_tries: 'Too many failed tries with this card',
  otp_required: 'OTP not completed',
  card_declined: 'Declined by bank',
};
