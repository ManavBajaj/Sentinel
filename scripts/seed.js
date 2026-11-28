// Sets up all Sentinel flags in self-hosted Flagsmith via the Admin API.
// Safe to re-run: creates what's missing and resets values to these defaults.
//   npm run seed
import { admin, list } from '../shared/flagsmith-admin.js';
import { DEFAULT_AGENT_POLICY } from '../shared/defaults.js';

const PROJECT_NAME = 'PayLoop';
const ENV_NAME = 'Development';

// What each defence level means. Editable later in the Flagsmith dashboard.
//   otp: "never" | "under_50" (only payments under ₹50) | "always"
const DEFENCE_RULES = {
  0: { name: 'Normal', otp: 'never', max_failed_tries_per_card_per_hour: null, min_amount: 1, block_foreign_cards: false, hold_payouts: false },
  1: { name: 'Suspicious', otp: 'never', max_failed_tries_per_card_per_hour: 3, min_amount: 1, block_foreign_cards: false, hold_payouts: false },
  2: { name: 'Under attack', otp: 'always', max_failed_tries_per_card_per_hour: 1, min_amount: 10, block_foreign_cards: true, hold_payouts: false },
  3: { name: 'Lockdown', otp: 'always', max_failed_tries_per_card_per_hour: 1, min_amount: 10, block_foreign_cards: true, hold_payouts: true },
};

const FEATURES = [
  {
    name: 'defence_level',
    description: 'Defence level 0-3 for a shop. Default 0; Sentinel sets per-shop values as identity overrides.',
    value: 0,
  },
  {
    name: 'defence_rules',
    description: 'What each defence level means (JSON). PayLoop applies these rules on every payment.',
    value: JSON.stringify(DEFENCE_RULES),
  },
  {
    name: 'otp_experiment',
    description: 'Sentinel experiment: when ON, cards in the "otp" variant (25%) must pass OTP at shops on level 1+. Split by card.',
    type: 'MULTIVARIATE',
    value: 'control',
    enabled: false,
    variants: [{ type: 'unicode', string_value: 'otp', default_percentage_allocation: 25 }],
  },
  {
    name: 'sentinel_enabled',
    description: 'Kill switch. OFF = Sentinel may not change any flag.',
    value: null,
    enabled: true,
  },
  {
    name: 'agent_policy',
    description: 'Sentinel leash (JSON): which actions it may take alone and its hourly action budget.',
    value: JSON.stringify(DEFAULT_AGENT_POLICY),
  },
];

async function main() {
  const project = (await list('projects/')).find((p) => p.name === PROJECT_NAME);
  if (!project) throw new Error(`Project "${PROJECT_NAME}" not found`);
  const env = (await list(`environments/?project=${project.id}`)).find((e) => e.name === ENV_NAME);
  if (!env) throw new Error(`Environment "${ENV_NAME}" not found`);
  console.log(`Project ${project.name}, environment ${env.name}`);

  const existing = await list(`projects/${project.id}/features/?page_size=999`);
  for (const f of FEATURES) {
    let feature = existing.find((x) => x.name === f.name);
    if (!feature) {
      feature = await admin('POST', `projects/${project.id}/features/`, {
        name: f.name,
        type: f.type || 'STANDARD',
        description: f.description,
        initial_value: f.value === null ? null : String(f.value),
        default_enabled: f.enabled ?? true,
        ...(f.variants ? { multivariate_options: f.variants } : {}),
      });
      console.log(`  created ${f.name}`);
    } else {
      console.log(`  ${f.name} exists (reset to default)`);
    }
    const states = await list(`environments/${env.api_key}/featurestates/?feature=${feature.id}`);
    const envState = states.find((s) => !s.feature_segment && !s.identity);
    await admin('PATCH', `environments/${env.api_key}/featurestates/${envState.id}/`, { enabled: f.enabled ?? true, feature_state_value: f.value });
  }
  console.log('Seed done.');
}

main().catch((e) => { console.error('Seed failed:', e.message); process.exit(1); });
