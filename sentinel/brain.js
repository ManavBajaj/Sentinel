// Sentinel's AI brain (Groq, free tier). The AI does two things:
//   1. picks the first response to an attack, from a fixed list of allowed choices
//   2. explains what happened in plain English
// If the AI is slow, down, or answers something invalid, Sentinel uses a safe
// rule-based answer instead, so the defence never depends on the AI being up.
import 'dotenv/config';

const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const KEY = process.env.GROQ_API_KEY;

export const aiInfo = { model: MODEL, enabled: Boolean(KEY), lastError: null };

const SYSTEM = `You are Sentinel, an AI security agent inside PayLoop, a payment gateway.
You protect shops from card-testing attacks (fraudsters firing tiny payments with stolen cards to see which still work).
You never act directly: you choose from allowed options, and PayLoop applies them as feature-flag changes.
Write for a busy security team: plain English, short, concrete numbers, no jargon. Answer ONLY with JSON.`;

async function ask(prompt, timeoutMs = 9000) {
  if (!KEY) throw new Error('No GROQ_API_KEY');
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
      temperature: 0.2,
      max_completion_tokens: 600,
      ...(MODEL.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const data = await res.json();
  return JSON.parse(data.choices[0].message.content);
}

const CHOICES = {
  experiment: 'Raise the shop to level 1 and test "OTP on every payment" on 25% of cards before rolling it out',
  level2: 'Raise the shop straight to level 2 (OTP always, minimum ₹10, 1 failed try per card)',
  watch: 'Do nothing yet, keep watching',
};

// 1. First response to a suspected attack.
export async function decideOnAttack(shop, stats) {
  const fallback = {
    action: 'experiment',
    explanation: `${stats.testPayments} payments of ₹1 at ${shop.name} in ${stats.windowSeconds} seconds, ${Math.round(stats.testDeclineRate * 100)}% declined, from ${stats.distinctCards} different cards. Someone is checking stolen cards. I'll test OTP on a quarter of cards before switching it on for everyone.`,
    by: 'rules',
  };
  try {
    const out = await ask(`A shop may be under attack. Facts (last ${stats.windowSeconds}s):
${JSON.stringify({ shop: shop.name, currentDefenceLevel: shop.level, ...stats, firstTestAt: undefined })}
The shop's honest customers normally pay ₹90-₹3,400; tiny ₹1-₹5 payments are not normal for it.
Choose ONE action: ${JSON.stringify(CHOICES)}.
Prefer "experiment" when an attack is likely but the cost of OTP to honest customers is unknown.
Return {"action": "<experiment|level2|watch>", "explanation": "<2 short sentences: what you see and what you are doing>"}`);
    if (!CHOICES[out.action] || typeof out.explanation !== 'string') throw new Error('invalid AI answer');
    aiInfo.lastError = null;
    return { action: out.action, explanation: out.explanation.slice(0, 400), by: 'ai' };
  } catch (e) {
    aiInfo.lastError = e.message;
    return fallback;
  }
}

// 2. Explain the experiment result.
export async function explainExperiment(shop, arms, won) {
  const fallback = won
    ? `With OTP, ${arms.otp.fraudPassed} of ${arms.otp.attempts} stolen cards got through; without it, ${arms.control.fraudPassed} of ${arms.control.attempts}. Honest customers lost: ${arms.otp.honestLostCount} of ${arms.otp.honestTotal}. OTP is worth it, so I'm turning it on for everyone at ${shop.name}.`
    : `OTP didn't clearly help (${arms.otp.fraudPassed}/${arms.otp.attempts} vs ${arms.control.fraudPassed}/${arms.control.attempts} stolen cards through), so I'm not forcing it on ${shop.name}'s customers yet.`;
  try {
    const out = await ask(`Your OTP experiment at ${shop.name} finished. Results per group:
${JSON.stringify(arms)}
(fraudPassed = stolen-card test payments that went through; honestLostCount = real customers blocked by OTP)
Decision already made by the rules: ${won ? 'OTP wins, roll out to all payments (level 2)' : 'OTP did not clearly win, keep level 1'}.
Return {"explanation": "<2 short sentences explaining the result and decision with the numbers>"}`);
    if (typeof out.explanation !== 'string') throw new Error('invalid AI answer');
    aiInfo.lastError = null;
    return { explanation: out.explanation.slice(0, 400), by: 'ai' };
  } catch (e) {
    aiInfo.lastError = e.message;
    return { explanation: fallback, by: 'rules' };
  }
}
