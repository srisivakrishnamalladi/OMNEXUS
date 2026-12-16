# Incident Response Agent — Architecture & 4-Day Build Plan

> Status: proposed implementation blueprint for the Denovate Hyderabad 4.0 final.
> Goal: demonstrate an incident-response agent that learns from resolved incidents and uses that operational experience to investigate later incidents.

## 1. Product thesis

The agent is not a generic log-chatbot. Its differentiator is **persistent operational memory**:

1. An engineer submits a current incident (symptoms, logs, alerts, affected service).
2. The agent retrieves relevant prior incidents and runbook knowledge from Hindsight.
3. It compares the current evidence with those memories and produces a ranked, explainable investigation.
4. A human engineer reviews and approves any proposed remediation.
5. Once the incident is resolved, the agent records the verified root cause, actions, outcome, and lessons in Hindsight.
6. A later incident can benefit from that accumulated experience.

The product must distinguish observed evidence, recalled historical facts, and hypotheses. It must never claim a historical incident is identical to the current one.

## 2. Demo scope (MVP)

### Must work
- Create an incident from a structured form or pasted alert/log excerpt.
- Analyse and summarise the incident.
- Recall similar incidents from Hindsight.
- Show why each prior incident is relevant, including its root cause and successful resolution.
- Produce investigation steps and a proposed remediation with confidence and evidence.
- Let the engineer mark the incident resolved and submit the verified post-mortem.
- Retain the post-mortem in Hindsight and demonstrate recall in a second incident.

### Explicitly out of scope for the four-day build
- Direct production access or autonomous execution of shell commands.
- Real integrations with PagerDuty, Datadog, Kubernetes, cloud accounts, or ticketing systems.
- Claims of guaranteed root-cause detection.
- Multi-tenant enterprise administration.

All remediation is advisory and human-approved in this MVP.

## 3. High-level architecture

```text
                 OMNEXUS (existing host application)
              ┌─────────────────────────────────────┐
              │ Incident Response workspace/module  │
              │  - Incident intake                  │
              │  - Investigation timeline            │
              │  - Similar incidents                 │
              │  - Recommendation + approval         │
              └──────────────────┬──────────────────┘
                                 │ typed request/response
              ┌──────────────────▼──────────────────┐
              │ Incident Response service           │
              │                                     │
              │  1. Incident normaliser              │
              │  2. Evidence/context builder          │
              │  3. Hindsight memory adapter          │
              │  4. LLM investigation orchestrator   │
              │  5. Recommendation/evidence formatter │
              │  6. Resolution & post-mortem handler  │
              └──────────────┬───────────────┬──────┘
                             │               │
                    ┌────────▼──────┐  ┌─────▼──────────┐
                    │ Hindsight     │  │ LLM provider   │
                    │ retain        │  │ via Omnexus    │
                    │ recall        │  │ provider layer │
                    │ reflect       │  └────────────────┘
                    └───────────────┘
```

Keep the Incident Response logic behind a small service boundary. The UI should not call Hindsight or an LLM provider directly. Reuse Omnexus' existing model/provider layer where practical; do not fork or rewrite its core assistant.

## 4. Core workflow

### A. Intake
Normalise each incident into:
- incident_id
- title and description
- service / component
- environment
- severity
- observed_at
- symptoms[]
- log_excerpt (redacted)
- alert_source (demo/manual for MVP)

### B. Memory retrieval
Query Hindsight with a concise description of the symptoms, service, and relevant error signatures. Use tags/metadata to distinguish incident records and service/environment context. Retrieve a small set of relevant memories, then pass those memories to the investigation model.

### C. Investigation
The model returns structured JSON with:
- incident_summary
- observed_evidence[]
- similar_past_incidents[] (memory/source identifiers where available)
- likely_causes[] (clearly labelled hypotheses)
- recommended_checks[] (safe, read-only first)
- proposed_remediation
- confidence (qualitative, with rationale)
- missing_information[]
- human_approval_required: true

The model must not invent log lines, metrics, incident history, or completed actions. If memory retrieval returns nothing useful, it must say so and continue from current evidence only.

### D. Human review and resolution
The engineer can accept, reject, or edit a recommendation. The MVP records the decision; it does not execute infrastructure changes.

### E. Post-mortem retention
After a human marks the incident resolved, collect:
- verified root cause
- actual resolution steps
- outcome / validation
- impact and duration (if known)
- prevention / follow-up actions
- what did not work (optional)

Retain this as a structured incident narrative in Hindsight using a stable document identifier (for example, `incident:<incident_id>`) so an updated post-mortem can be re-ingested without duplicating the same document. Attach source metadata such as incident ID, service, environment, and resolution status where supported.

## 5. Hindsight memory design

Hindsight is the core differentiator, not a decorative integration.

- **Retain:** save verified post-mortems and curated runbook knowledge.
- **Recall:** retrieve relevant past incidents before generating the investigation.
- **Reflect:** optionally synthesise patterns across several past incidents (for example, recurring causes or ineffective mitigations) when useful.

Use a dedicated demo bank such as `incident-response-demo`. Keep the bank ID stable across the demo so the second incident can recall the first. Use tags/metadata for service, environment, incident status, and source type where supported.

Important: retain only redacted, demo-safe incident data. Do not send credentials, tokens, personal data, customer payloads, or secrets to memory or the model.

Official references:
- Hindsight retain: https://hindsight.ai/oss/developer/api/retain
- Hindsight API reference (including recall): https://hindsight.ai/oss/api-reference
- Hindsight quickstart: https://hindsight.ai/oss/cookbook/recipes/quickstart

Implementation note: isolate Hindsight calls behind an adapter (e.g. `retainIncident()`, `recallIncidents()`, `reflectOnIncidentHistory()`). Confirm the exact client/API version and request/response schemas during implementation rather than spreading endpoint details through the UI.

## 6. Suggested module structure

Adapt these paths to the actual Omnexus source layout after inspecting its current renderer/main boundaries:

```text
src/
  incident-response/
    domain/
      incident.ts
      investigation.ts
    services/
      incident-service.ts
      investigation-service.ts
      postmortem-service.ts
    memory/
      hindsight-adapter.ts
      memory-types.ts
    prompts/
      investigate-incident.ts
      postmortem.ts
    ui/
      IncidentResponsePage.tsx
      IncidentIntakeForm.tsx
      InvestigationPanel.tsx
      SimilarIncidents.tsx
      ResolutionForm.tsx
```

Keep secrets and server-side provider calls out of renderer code. Use the existing Electron/main-process or trusted backend boundary for provider credentials and network calls.

## 7. Demo story (the key judging moment)

Use two synthetic incidents for the same demo service.

**Incident 1 — resolved learning event**
- A service becomes unhealthy after a deployment.
- The agent investigates the supplied symptoms.
- The engineer enters a verified root cause and successful resolution.
- The agent retains the post-mortem in Hindsight.

**Incident 2 — memory test**
- Later, submit a new incident with overlapping symptoms but a different incident ID.
- The agent recalls Incident 1 and explains which details match and which differ.
- It recommends the previously successful checks/resolution as a hypothesis, not as an automatic action.
- The UI visibly shows the recalled incident and its stored resolution.

The judging proof is the before/after: first incident creates operational memory; second incident benefits from it. Do not fake retrieval by hard-coding the first incident into the prompt or UI.

## 8. Four-day execution plan

### Day 1 — foundation
- Confirm Omnexus renderer/main-process integration point.
- Create the Incident Response module shell and typed domain models.
- Start/connect Hindsight and prove retain → recall using a synthetic incident.
- Add one seed incident and a repeatable smoke test.

### Day 2 — investigation loop
- Build incident intake and normalisation.
- Implement recall-before-reasoning.
- Add structured investigation output and evidence/hypothesis separation.
- Show similar incidents and recommended read-only checks.

### Day 3 — learning loop and demo UI
- Add resolution/post-mortem form.
- Retain verified resolution to Hindsight.
- Complete the two-incident memory demonstration.
- Add loading, empty-memory, API-error, and malformed-model-output states.

### Day 4 — reliability and presentation
- Run the full demo from a clean start.
- Verify the second incident retrieves the first incident from Hindsight.
- Remove secrets and sensitive sample data.
- Prepare README, architecture explanation, demo video, and judging presentation.
- Rehearse a short live demo and a fallback recording.

## 9. Acceptance criteria

The MVP is demo-ready only when all are true:

- [ ] A new incident can be submitted from the UI.
- [ ] The agent produces structured findings from the supplied evidence.
- [ ] Hindsight recall runs before investigation synthesis.
- [ ] Retrieved past incidents are visibly attributable to memory results.
- [ ] A human can record a verified resolution/post-mortem.
- [ ] The post-mortem is retained in the same stable Hindsight bank.
- [ ] A second, separately submitted incident recalls the first incident.
- [ ] No remediation is executed automatically.
- [ ] Empty memory, unavailable Hindsight, and LLM failure are handled honestly.
- [ ] Demo data contains no real secrets or customer information.

## 10. Technical decisions to confirm during implementation

1. Which existing Omnexus main-process/service boundary should own network calls and secrets?
2. Which existing Omnexus LLM provider should power investigation synthesis?
3. Which Hindsight deployment/client version will be used for the final demo?
4. Whether the module should be mounted inside the current Omnexus UI or launched as a dedicated demo window.

Default strategy: reuse Omnexus infrastructure, isolate the feature as a module, and keep the demo path small and deterministic without faking memory behaviour.
