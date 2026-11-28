// Run the card-testing attack from a terminal (like a real fraudster would).
//   node scripts/attack.js [shopId] [seconds]
//   e.g. node scripts/attack.js shop_chai 60
// Only ever run this against your own local PayLoop demo.
import 'dotenv/config';
import { createAttacker } from '../simulator/attacker.js';

const shopId = process.argv[2] || 'shop_chai';
const seconds = Number(process.argv[3] || 60);
const attacker = createAttacker(`http://localhost:${process.env.PAYLOOP_PORT || 3000}`, { shopId });

console.log(`Card-testing ${shopId} for ${seconds}s with ₹1 payments...`);
attacker.start();
const report = setInterval(() => {
  const c = attacker.counts;
  console.log(`sent ${c.sent}  ·  cards that work ${c.success}  ·  dead cards ${c.failed}  ·  blocked by defences ${c.blocked}`);
}, 2000);

setTimeout(() => {
  attacker.stop();
  clearInterval(report);
  console.log('Attack stopped.');
}, seconds * 1000);
