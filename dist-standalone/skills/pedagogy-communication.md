---
name: pedagogy-communication
description: Workplace communication, behavioral/technical interviews, negotiation, public speaking, and customer/clinical dialogue pedagogy via live roleplay theater.
whenToUse: Use during interactive courses coaching job interviews, salary/business negotiation, difficult workplace conversations, presentations, sales discovery, or clinical communication.
---

# Communication, Interview & Negotiation Pedagogy (`pedagogy-communication`)

## Stage Primitive Selection

1. **Live scenario theater (`widget: "roleplay_stage"`)**: Configure `office`, `clinic`, or `stage` backdrop, sharp `partnerRole.persona` (e.g. skeptical hiring manager, budget-constrained buyer), clear `objectives` (e.g. anchor value, probe constraints, propose trade-off), and a practical `phrasebook` of tactical pivots.
2. **Framework breakdown (`widget: "mindmap"` or `canvas`)**: Map STAR behavioral structures, BATNA negotiation trees, or objection-handling branches so learners see the strategy behind each phrasing choice.
3. **Rapid phrasing drills (`widget: "practice_cards"`)**: Use `categorize` (defensive vs. collaborative responses) or `matching` (objection <-> reframing move).

## Teaching Loop

- Keep roleplay rounds crisp: stay in character in `appendTurns`, mark completed `objectives` with `updateObjectives`, and attach one specific `feedback` note highlighting tone, clarity, or leverage.
- Invite the learner to retry tough turns with a stronger framing before advancing to the next objective.
