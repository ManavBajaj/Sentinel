# Sentinel

**An AI security agent for a payment gateway that defends shops by changing feature flags in self-hosted Flagsmith.**

> Fraud moves in minutes. Security teams respond in hours. Sentinel responds in seconds, and every move it makes is a Flagsmith flag change: instant, reversible, and on the record.

Built for **Toggle Wars: The Flagsmith Experimentation Hackathon**, Track 3: *Build on Open Source Flagsmith*.

---

## The problem: card testing

Fraudsters buy lists of stolen card numbers but don't know which cards still work. So they pick a small shop on a payment gateway and fire hundreds of tiny payments (₹1, ₹2) with each card. Most fail; the few that succeed tell them which cards are live.

The shop pays the price. Every successful test turns into a **chargeback** when the real card owner disputes it (around ₹1,000 in fees each), and too many failed or fraudulent payments can get the shop banned from taking cards. A human team usually notices hours later, after thousands of cards have been tested.

## What Sentinel does

Sentinel watches every payment on **PayLoop**, a pretend payment gateway (all money is fake). It runs in a loop: **look → think → act → check**.

1. **Look:** reads new payments from PayLoop's API, and reads its own leash from Flagsmith.
2. **Think:** plain-code detection spots card testing (many tiny payments, mostly declined, many different cards). An LLM (Groq, free tier) picks the first response **from a fixed list of allowed choices** and explains it in plain English.
3. **Act:** changes Flagsmith flags. It never edits code or touches the database.
4. **Check:** sees whether the attack stopped, then calms the defences down again.

A typical run of the demo:

| Time | What happens |
|---|---|
| 0s | Attack starts: ₹1 payments with stolen cards hit *Chai Corner* |
| ~6s | Sentinel spots card testing. AI decides: *"raise to level 1 and test OTP on 25% of cards first"* |
| ~8s | `defence_level` for Chai Corner → 1, `otp_experiment` → **ON** (25% / 75% split by card) |
| ~30s | Experiment done: **0 of 27** stolen cards got through with OTP, **6 of 57** without. Honest customers lost: 0 |
| ~30s | OTP wins → Chai Corner → **level 2** (OTP always, ₹10 minimum, 1 failed try per card). Attack is now fully blocked |
| ~30s | Sentinel asks a human to **approve a refund** of the stolen-card payments that got through, before they become chargebacks |
| +45s | If the attack keeps going, Sentinel asks a human to approve **lockdown** (level 3): only the shop's known customers may pay, and payouts are held |
| later | Attack stops → Sentinel lowers the shop to level 1, then back to 0 |

---

## How Flagsmith is used

Flagsmith isn't a side feature here: **it's how the agent acts, and how humans control the agent.** Everything runs against **self-hosted, open-source Flagsmith** (Docker), using only free features.

| Flag | Type | What it does | Who changes it |
|---|---|---|---|
| `defence_level` | Remote config (int), **identity override per shop** | The shop's defence level 0–3. Each shop is a Flagsmith identity; level 0 is the default, higher levels are identity overrides | Sentinel (Admin API) or a human (dashboard dial / Flagsmith UI) |
| `defence_rules` | Remote config (JSON) | The rule book: what each level means (OTP, minimum amount, failed tries per card, foreign cards, known customers only, payout hold). Change the rules without a deploy | Humans |
| `otp_experiment` | **Multivariate flag, 25% `otp` / 75% `control`** | Sentinel's own A/B test. Flagsmith splits by identity, and the identity is the (hashed) card, so a card always lands in the same group | Sentinel switches it on and off |
| `agent_policy` | Remote config (JSON) | **The leash:** which actions Sentinel may take alone (`auto`) and which need a human (`approval`), plus an hourly action budget | Humans |
| `sentinel_enabled` | Boolean flag | **Kill switch.** Off = Sentinel may not change any flag | Humans |

**Two ways of talking to Flagsmith, each for a reason:**

- **Server SDK with local evaluation** (`flagsmith-nodejs`, one shared client): the SDK downloads the environment (every flag, the 25% split and every per-shop identity override) every 2 seconds and answers from that copy in memory. PayLoop uses it on **every payment** (the shop's `defence_level` + `defence_rules`, and which `otp_experiment` group the card is in), and Sentinel uses it for its own kill switch and leash. No network call per payment, and Flagsmith gets one request every 2 seconds however heavy the attack, so a slow Flagsmith can never make payments wait or make Sentinel blind.
- **Admin API**: Sentinel sets identity overrides and switches the experiment; the dashboard edits `agent_policy` and `sentinel_enabled`. Changes reach PayLoop within ~2 seconds and show up in Flagsmith's own history. If Flagsmith is slow, Sentinel retries each step until it works.

**Why flags are the right "hands" for an AI agent:** you don't want an AI editing code or databases in production. A flag change is instant, reversible with one click, and visible to the whole team in Flagsmith. The leash (`agent_policy`) and the kill switch (`sentinel_enabled`) are also flags, so **Flagsmith controls the payments, and it also controls the AI.**

---

## Architecture

```mermaid
flowchart LR
  subgraph sim[Simulator]
    H[Honest customers]
    A[Card-testing bot]
  end
  subgraph pl[PayLoop gateway]
    API[POST /api/payments]
    R[rules.js<br/>apply defence rules]
    B[bank.js<br/>pretend bank]
  end
  subgraph fs[Self-hosted Flagsmith]
    F[(defence_level<br/>defence_rules<br/>otp_experiment<br/>agent_policy<br/>sentinel_enabled)]
  end
  subgraph se[Sentinel agent]
    D[detect.js<br/>plain-code detection]
    AI[brain.js<br/>Groq LLM]
    L[agent.js<br/>look-think-act loop]
  end
  UI[Control room<br/>dashboard]

  H --> API
  A --> API
  API --> R --> B
  R -- server SDK<br/>remote + local eval --> F
  L -- GET /api/payments --> API
  L --> D
  L --> AI
  L -- Admin API --> F
  UI -- /api/sentinel, /api/payments --> L
  UI -- level dial, approvals,<br/>policy, kill switch --> L
```

Sentinel talks to PayLoop **only over HTTP** and to Flagsmith **only through its APIs**, so it can be pointed at another gateway that exposes a payments feed.

---

## Run it

**You need:** Docker Desktop, Node.js 20+ and a free [Groq API key](https://console.groq.com) (optional: without it Sentinel runs on rules only).

```bash
# 1. Start self-hosted Flagsmith (http://localhost:8000)
docker compose up -d

# 2. In the Flagsmith dashboard: create an organisation, a project called "PayLoop"
#    and use its "Development" environment. Copy the keys you need into .env:
cp .env.example .env
#    FLAGSMITH_CLIENT_KEY  = Development environment key  (SDK keys page)
#    FLAGSMITH_SERVER_KEY  = server-side key, starts with ser.  (SDK keys page)
#    FLAGSMITH_ADMIN_KEY   = organisation API key  (Organisation settings → API keys)
#    GROQ_API_KEY          = your Groq key

# 3. Install and create the flags
npm install
npm run seed

# 4. Start PayLoop + Sentinel + the control room
npm run dev
```

Open **http://localhost:3000** and click **▶ Simulate attack** in the top bar. Or run the attacker from a second terminal, the way a fraudster would:

```bash
npm run attack -- shop_chai 60
```

**Things to try during the demo:**
- Watch the feed: what Sentinel noticed, what it did (with the exact flag it changed) and why. Lines marked **AI** were written by the LLM.
- Click **Approve** on the refund request.
- Switch an action to **Ask me** in *Agent leash*, or press **Stop Sentinel**, then check the same flags in the Flagsmith dashboard.
- Turn any shop's dial by hand: PayLoop applies the new rules within ~2 seconds.
- **Reset** puts every flag back to its default.

**Tests** (with `npm run dev` running in another terminal):

```bash
node scripts/try-defence-level.js   # per-shop identity overrides work
node scripts/try-payment-rules.js   # PayLoop enforces each level's rules
node scripts/try-lockdown.js        # level 3: known customers only, payouts held
```

---

## Project structure

```
payloop/              the pretend payment gateway
  server.js           starts PayLoop + Sentinel + simulator + website
  flags.js            reads defence levels and the experiment split (local evaluation)
  rules.js            applies a level's rules to one payment (pure function)
  bank.js             pretend bank: real customers' cards work, most stolen cards don't
  store.js            recent payments in memory (only first 6 + last 4 card digits)
  routes/api.js       payments, refunds, shops
  public/             the Sentinel control room (plain HTML/CSS/JS, no build step)
sentinel/             the AI agent
  agent.js            look → think → act → check loop, leash, approvals
  detect.js           detection and experiment maths (no AI)
  brain.js            Groq LLM: choose from allowed actions + explain; safe fallback if the AI is down
  routes.js           control room API
simulator/            honest customer traffic + the card-testing bot
shared/               shared Flagsmith SDK client, Admin API helpers, default rules + policy
scripts/              seed, attack, tests
```

## Safety and honesty

- **Everything is pretend:** PayLoop, its shops, customers, cards and money are fictional. The card-testing bot only ever talks to your local PayLoop. Run it only against systems you own.
- **The AI is on a leash.** It can only pick from a fixed list of actions; code validates its answer; the leash decides what it may do alone; big actions (lockdown, refunds) need a human by default; and there's an hourly budget and a kill switch. If the AI is unavailable, Sentinel falls back to rule-based decisions.
- Keys live in `.env` (git-ignored). The browser never sees a Flagsmith key.
