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
