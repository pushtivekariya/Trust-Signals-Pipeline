# Written Questions

Answer these questions in a new file: `questions/answers.md`

Each answer should be 150–300 words. We value clarity and specificity over length.

---

## Question 1: False Positives

A paying customer contacts support: "I got locked out of my account and had to verify my email, but I wasn't sharing my account with anyone. This is frustrating."

After investigation, you find their account triggered a high risk score due to:
- 3 distinct IP prefixes in 24 hours
- 2 different screen resolutions
- Sessions from 2 timezones

**Your task:**

1. What are the most likely legitimate explanations for this pattern?
2. How would you modify your risk scoring or challenge logic to reduce these false positives without making it trivial for actual sharers to evade detection?
3. What data would you want to collect (that you don't currently have) to better distinguish this user from a real account sharer?

---

## Question 2: Adversarial Evasion

Assume an attacker has read your `DESIGN.md` and knows exactly how your risk scoring works. They want to share an account among 5 people without triggering challenges.

**Your task:**

1. Describe 2–3 specific techniques they could use to evade your detection.
2. For each technique, explain how you would adapt your system to detect or mitigate it.
3. Is there a fundamental limit to what heuristic-based detection can achieve against a determined adversary? What would you need beyond heuristics?

---

## Question 3: Scaling to Production

Your service currently handles 100 events/second with in-memory storage. The product is successful, and you now need to handle 10,000 events/second with 99.9% availability.

**Your task:**

1. What are the first 3 architectural changes you would make? Be specific about technologies or patterns you'd use.
2. How would you handle the aggregation and risk scoring at this scale? (Consider: Where does computation happen? How do you avoid hot spots?)
3. What new failure modes emerge at this scale, and how would you monitor/alert for them?

---

## Evaluation Notes (for your reference)

We're looking for:

- **Specificity:** Concrete examples and techniques, not vague generalities
- **Tradeoff awareness:** Acknowledging tensions (e.g., security vs. UX, cost vs. latency)
- **Practical thinking:** Solutions that could actually be implemented, not theoretical ideals
- **Intellectual honesty:** Admitting limitations and unknowns

There are no "trick" questions. We want to understand how you think about real problems.
