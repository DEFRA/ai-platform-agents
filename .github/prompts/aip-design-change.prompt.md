---
name: aip-design-change
description: 'Update the AI Platform HLD and detailed design for a requested change, preserving existing formatting and recording evidence and decisions.'
argument-hint: 'Design change, affected components and any constraints or links'
agent: AIP Planner
---

Update the AI Platform design for the request in this message. If no requirement or source is given, ask for one. Follow `aip-design` and the current `ai-platform-discovery-docs` repository instructions. Use the existing documentation, structured records and decision history as the primary source of truth.
Use the diagram-style.md guidelines for any diagrams you create or update.

## Guidelines

-Limit changes to the HLD and LLD in ai-platform-discovery-docs, plus directly affected diagrams and required design records.
- Preserve the agreed temporary exceptions; document applicable private paths and unresolved dependencies.
- Flag the conflicting controls page rather than changing it without permission.
- No infrastructure, application or other repository changes.

##  Process

1. Inspect the discovery repository's branch and working tree, HLD, relevant detailed design pages, decision history and structured records. Preserve existing work; do not build on unrelated unmerged work. Agree the branch if switching would affect the current checkout.
2. Compare the request with the current design and built evidence. Distinguish an explanation of existing direction from a new or conflicting decision; ask me to choose when that changes the design or scope. Do not treat proposals, exceptions or unverified paths as deployed.
3. Update the relevant HLD and detailed design together. Describe affected components, boundaries, paths, dependencies, DNS and access controls where relevant; separate runtime, management and delivery paths. Name assumptions, exceptions, owners, exit conditions and verification steps rather than presenting an unproven path as fact.
4. Check product-specific claims against current primary vendor documentation and cite the source and check date. Record unresolved product or network behaviour as open; do not invent an exception or claim it is private until proven.
5. Propagate changes to affected summaries, diagrams, decisions and architecture records as needed. Follow the discovery repository's rules for dates, record versions, decision history, plan and links; do not edit application repositories or claim implementation or deployment without evidence.
6. Preserve existing Markdown formatting and keep the diff focused on substantive changes. Do not run Prettier or reformat unrelated tables or lists; review every changed document and remove formatting-only churn. If a mandatory formatting gate conflicts with this instruction, report the conflict rather than silently reformatting.
7. Verify the actual change and review the diff. Run `npm run build`, `npm run lint` if JavaScript changed and `npm run diagrams:check` if diagrams changed, plus any required visual checks. Follow the discovery repository's restrictions on tests. Report checks, open questions and the branch; do not push, open a PR or deploy without approval.

Example, not a standing design decision: for private connectivity, check the current APIM network mode separately from private endpoints on Key Vault and other services. Describe the caller and runner paths, private DNS, public-access exceptions and their exit conditions. Verify APIM's Key Vault-backed named-value and certificate access rather than assuming a private endpoint proves that path; endpoint approval applies only to Private Link endpoints, not an injected gateway.
