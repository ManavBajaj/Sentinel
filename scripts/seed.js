// Seeds the PayLoop project in self-hosted Flagsmith via the Admin API.
// Safe to re-run: it looks things up first and only creates what is missing.
import { admin, list } from './admin.js';

const PROJECT_NAME = 'PayLoop';
const ENV_NAME = 'Development';

const FEATURES = [
  { name: 'settlement_hold_days', value: 2, enabled: true, description: 'Days PayLoop holds money before paying a shop out' },
  { name: 'new_dashboard_chart', value: null, enabled: true, description: 'Harmless UI flag used by the browser SDK' },
  {
    name: 'webhook_config',
    value: JSON.stringify({ url: 'https://hooks.payloop.test/settle', secret: 'whsec_demo_9f8a7b6c5d' }),
    enabled: true,
    description: 'Settlement webhook config (demo: secret wrongly stored in a flag)',
  },
];

async function main() {
  const project = (await list('projects/')).find((p) => p.name === PROJECT_NAME);
  if (!project) throw new Error(`Project "${PROJECT_NAME}" not found`);
  const env = (await list(`environments/?project=${project.id}`)).find((e) => e.name === ENV_NAME);
  if (!env) throw new Error(`Environment "${ENV_NAME}" not found`);
  console.log(`Project ${project.name} (#${project.id}), environment ${env.name} (#${env.id})`);

  // 1. Features + their environment value
  const existing = await list(`projects/${project.id}/features/?page_size=999`);
  const features = {};
  for (const f of FEATURES) {
    let feature = existing.find((x) => x.name === f.name);
    if (!feature) {
      feature = await admin('POST', `projects/${project.id}/features/`, {
        name: f.name,
        type: 'STANDARD',
        description: f.description,
        initial_value: f.value === null ? null : String(f.value),
        default_enabled: f.enabled,
      });
      console.log(`  created feature ${f.name}`);
    } else {
      console.log(`  feature ${f.name} exists`);
    }
    features[f.name] = feature;

    const states = await list(`environments/${env.api_key}/featurestates/?feature=${feature.id}`);
    const envState = states.find((s) => !s.feature_segment && !s.identity);
    await admin('PATCH', `environments/${env.api_key}/featurestates/${envState.id}/`, {
      enabled: f.enabled,
      feature_state_value: f.value,
    });
  }

  // 2. Segment "Low risk": risk_tier EQUAL low
  const segments = await list(`projects/${project.id}/segments/?page_size=999`);
  let segment = segments.find((s) => s.name === 'Low risk');
  if (!segment) {
    segment = await admin('POST', `projects/${project.id}/segments/`, {
      name: 'Low risk',
      description: 'Shops PayLoop risk system scored as low risk',
      project: project.id,
      rules: [{ type: 'ALL', rules: [{ type: 'ANY', rules: [], conditions: [{ property: 'risk_tier', operator: 'EQUAL', value: 'low' }] }], conditions: [] }],
    });
    console.log('  created segment Low risk');
  } else {
    console.log('  segment Low risk exists');
  }

  // 3. Segment override: settlement_hold_days = 0 for Low risk
  const hold = features.settlement_hold_days;
  const fsegs = await list(`features/feature-segments/?environment=${env.id}&feature=${hold.id}`);
  if (!fsegs.find((fs) => fs.segment === segment.id)) {
    await admin('POST', `environments/${env.api_key}/features/${hold.id}/create-segment-override/`, {
      enabled: true,
      feature_state_value: { type: 'int', integer_value: 0 },
      feature_segment: { segment: segment.id },
    });
    console.log('  created override settlement_hold_days=0 for Low risk');
  } else {
    console.log('  override for Low risk exists');
  }

  console.log(`allow_client_traits in ${env.name}: ${env.allow_client_traits}`);
  console.log('Seed done.');
}

main().catch((e) => { console.error('Seed failed:', e.message); process.exit(1); });
