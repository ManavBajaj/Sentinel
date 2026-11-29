// Default values shared by the seed script and Sentinel's demo reset.

// The leash: what Sentinel may do alone ("auto") and what needs a human ("approval").
export const DEFAULT_AGENT_POLICY = {
  max_actions_per_hour: 10,
  actions: {
    change_level: 'auto',   // raise/lower a shop between levels 0-2
    run_experiment: 'auto', // start/stop the OTP experiment
    lockdown: 'approval',   // level 3
    refund: 'approval',     // refund suspicious payments
  },
};

// What each defence level means (stored in Flagsmith as defence_rules, editable there).
//   otp: "never" | "under_50" (only payments under ₹50) | "always"
//   known_customers_only: only cards that already paid successfully at this shop may pay
//   hold_payouts: PayLoop refuses to pay the shop out until a human reviews it
export const DEFENCE_RULES = {
  0: { name: 'Normal', otp: 'never', max_failed_tries_per_card_per_hour: null, min_amount: 1, block_foreign_cards: false, known_customers_only: false, hold_payouts: false },
  1: { name: 'Suspicious', otp: 'never', max_failed_tries_per_card_per_hour: 3, min_amount: 1, block_foreign_cards: false, known_customers_only: false, hold_payouts: false },
  2: { name: 'Under attack', otp: 'always', max_failed_tries_per_card_per_hour: 1, min_amount: 10, block_foreign_cards: true, known_customers_only: false, hold_payouts: false },
  3: { name: 'Lockdown', otp: 'always', max_failed_tries_per_card_per_hour: 1, min_amount: 10, block_foreign_cards: true, known_customers_only: true, hold_payouts: true },
};
