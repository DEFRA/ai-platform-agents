---
name: aip-intent
description: 'Turn a transcript into an evidence-based intent, then offer manual or confirmed automated publication as an AI Platform opportunity.'
argument-hint: 'Paste a transcript or attach a text file; review the draft before saving it to ai-platform-discovery-docs/opportunities'
---

Follow the [transcript-to-intent skill](../skills/aip-intent/SKILL.md) for the transcript in this message.

- If no transcript is supplied, ask for pasted text or a readable text attachment.
- Draft in the person's words, separate evidence from assumptions and keep the intent focused on the problem and desired outcome, not a proposed implementation.
- Use the skill's template to capture the current situation, design boundaries and blocking questions. Recommend "Clarify first" or "Ready for design exploration" with reasons; neither is human approval.
- Show the sanitised draft and recommendation first. Ask for confirmation before writing it to the sibling `ai-platform-discovery-docs` repository; do not write without access or approval.
- On confirmation, save one Markdown file per selected outcome in `ai-platform-discovery-docs/opportunities/`, following the skill's safe filename and no-overwrite rules.
- Keep board administration out of the core intent. Create or update an issue in `DEFRA/ai-platform-discovery-docs` and add it to [Project 23](https://github.com/orgs/DEFRA/projects/23/views/2) in Opportunities / Ideas only if separately requested and confirmed.
- If the sibling repository is unavailable, provide the reviewed draft and exact suggested path; do not claim a file was written. Never start design, planning or building, or mark an intent approved.
