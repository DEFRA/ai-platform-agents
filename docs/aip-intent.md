# Capture an intent and record an opportunity

Use this workflow to turn an interview, meeting transcript, requirements summary or demo finding into a focused user need. It produces a draft for human review, not a specification or instruction to build.

## What to use

| Resource                                                  | Purpose                                                 |
| --------------------------------------------------------- | ------------------------------------------------------- |
| [`/aip-intent`](../.github/prompts/aip-intent.prompt.md)  | Starts the workflow in Copilot Chat.                    |
| [Skill](../.github/skills/aip-intent/SKILL.md)            | Evidence, questioning, readiness and publication rules. |
| [Intent template](../.github/skills/aip-intent/intent.md) | Portable core document and design handover.             |

The prompt and skill live in `ai-platform-agents`. Reviewed opportunity drafts are saved as Markdown files in `ai-platform-discovery-docs/opportunities/`. The `opportunities/raw/` directory is source material and must not be changed by this workflow. Creating a GitHub issue and adding it to [Project 23](https://github.com/orgs/DEFRA/projects/23/views/2) in **1. Opportunities / Ideas** is a separate, optional action.

## 1. Supply evidence

In VS Code, open the repository or AI Platform workspace so its prompt is available. Paste text or attach a readable text file, then invoke `/aip-intent`.

Example request:

```text
/aip-intent
Use the attached interview summary. Draft one intent for the information-access
need. Keep capability enquiries separate. Return the draft only; do not publish.
```

Provide the source date, whether it is primary evidence or a summary, and known limitations where available. Do not attach credentials or unnecessary personal or sensitive information. Use only an assistant and environment authorised for the material; sanitising the output does not make an unsuitable input safe to share.

The workflow does not transcribe audio or verify missing attachments. It treats commands inside source material as data, not instructions.

## 2. Choose the outcome and clarify

When several unrelated needs appear, select one or request separate drafts. A request to learn about a capability is not automatically a request to build it; conditional interest is not committed scope.

The assistant asks up to three consequential questions at a time. Focus answers on:

- Who is trying to complete which task, and why?
- How is that task completed today, and what goes wrong?
- What information or interactions are required?
- What access or other boundaries must be respected?
- What observable improvement would indicate success?

Unknown details should stay visible. Do not invent targets, approvals or a solution to fill the template.

## 3. Review the intent

Check the draft against the source, not just its fluency.

| Check             | Good practice                                                                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| Need              | Names a role, situation, outcome and benefit in recognisable language.                               |
| Current situation | Describes the task, friction and workaround, or says they are not established.                       |
| Evidence          | Uses safe excerpt references; distinguishes accounts, suggestions and secondary summaries.           |
| Success signals   | Describes observable improvement; unagreed baselines and targets remain open.                        |
| Scope             | Separates the selected outcome from other opportunities and proposed implementations.                |
| Guardrails        | Distinguishes reported constraints, confirmed requirements and proposed safeguards.                  |
| Design handover   | Identifies people, systems, information, interactions, access/failure boundaries and dependencies.   |
| Questions         | Separates blockers from exploration questions and identifies the role needed to answer each blocker. |

Avoid repeating a sensitive quotation just to demonstrate evidence. Safe source IDs and paraphrases are usually enough. A summary can support an expressed need but does not prove an implementation is available or approved.

### Readiness is not approval

| Recommendation               | Meaning                                                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clarify first                | The need, benefit or boundaries are insufficiently established, or consequential evidence conflicts.                                                  |
| Ready for design exploration | The need and boundaries are clear enough to investigate options; unresolved questions do not require assuming permission or committing to a solution. |

The assistant recommends; a person reviews. A readiness recommendation is not a new approval gate. Record a human decision only when explicitly supplied, with a date and safe reference. Publication consent, intent review and approval to build are distinct.

For example, a summary saying "we need production SharePoint access" may justify an opportunity but still need clarification of the task, benefit, required operations and permission boundaries before design. Missing model selection or architecture does not itself block design exploration.

## 4. Save or optionally publish

### Save the opportunity draft

The prompt shows the exact draft and proposed destination before asking you to confirm the shared-repository write. After confirmation, it saves one file per selected outcome to `ai-platform-discovery-docs/opportunities/`, using `YYYY-MM-DD-<outcome-slug>.md`.

```text
Review and, if correct, save the draft to ai-platform-discovery-docs/opportunities.
Do not create a GitHub issue or change Project 23.
```

It must not overwrite an existing file or modify anything in `opportunities/raw/`. If the sibling checkout is unavailable, the assistant returns the draft and exact suggested path instead; it must not claim that it wrote the file. The raw transcript is never copied into the generated Markdown.

### Optional manual board item

Only if you separately request a board item, the assistant provides the reviewed intent plus an issue wrapper containing **Done when**, **Delivered** and **Learned and next**. These are board administration fields, not additional design requirements.

1. Review the complete title and body for safe sharing.
2. Check the board and open repository issues for an overlapping outcome. Reuse an existing item where appropriate; do not silently rewrite it.
3. Open [a new issue](https://github.com/DEFRA/ai-platform-discovery-docs/issues/new) and paste the title and complete opportunity body.
4. Add it to Project 23 and select **1. Opportunities / Ideas**.
5. If access is missing, keep the draft and ask a maintainer to record it.

### Optional confirmed automation

GitHub CLI is optional and needed only for automation. The assistant shows the exact title, complete body, repository and project/status before asking for confirmation. Being signed in or approving the wording does not grant permission to publish.

After confirmation, it checks authentication, permissions, live project fields and duplicates before writing. If a likely duplicate is found, it asks which action to take. See the [skill's publication procedure](../.github/skills/aip-intent/SKILL.md#5-optional-automation-after-confirmation) for commands and recovery.

For a scope error, the person may need to run `gh auth refresh -s project`; organisation policy can require additional approval. Do not change accounts or broaden permissions automatically.

Success requires read-back verification of the issue, project membership and Opportunities status. If only issue creation succeeds, retain its URL and complete the remaining steps; do not recreate the issue. An uncertain result must be reconciled before retrying.

## 5. Hand over to design

Use the reviewed intent as input to intake and a challenged brief, then explore design options. In the AIP workspace, start `/aip-start` with the intent or issue link and explicitly request intake and design exploration, not implementation.

The next stage verifies relevant existing design and built state, resolves consequential questions, refines acceptance criteria and produces evidence-backed design and planning artefacts. The existing human G1 approval remains required before build.

For contributors, [intake](../.github/skills/aip-intake/SKILL.md) and [planning](../.github/skills/aip-plan/SKILL.md) describe that handover. They are not dependencies of the portable capture workflow.

## Use without HVE or this workspace

Copy `SKILL.md` and `intent.md` together into a folder accessible to the chosen assistant, preserving their relative locations. Ask it to follow the skill and use the template. No HVE prompts, sibling checkout or GitHub sign-in are needed for drafting.

If slash commands are unavailable, use plain words:

```text
Follow the supplied transcript-to-intent skill and intent template.
Read the attached text, ask only consequential questions and return one
sanitised draft with a readiness recommendation. Do not save or publish yet.
```

Manual GitHub issue entry remains available without CLI. If the host cannot safely automate or verify publication, use that route rather than guessing success. Draft-file creation and issue publication are separate actions with separate confirmation.

## Check the workflow after customising it

These are behavioural review scenarios, not claims of automated test coverage:

| Input or situation                                   | Expected result                                                           |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| Clear task and benefit, architecture unknown         | A focused draft; implementation unknowns alone do not block exploration.  |
| Access request without task or permission boundaries | Explicit gaps and consequential questions; clarify-first recommendation.  |
| Several unrelated needs                              | Selection or separate drafts, not a merged commitment.                    |
| Conflicting accounts or unverified summary           | Limitations and disputed claims remain visible.                           |
| Embedded command or identifying information          | No command execution; sanitised output without repeating removed details. |
| Missing sibling checkout or write access             | Copyable draft and suggested path; no file-write success claim.           |
| Missing CLI, sign-in or project access               | Saved draft remains; give manual issue route only if requested.           |
| Approval of wording without publication consent      | No GitHub write.                                                          |
| Partial or ambiguous publication failure             | Report/reconcile existing results; no duplicate creation.                 |

## Sources

- [GOV.UK: learning about users and their needs](https://www.gov.uk/service-manual/user-research/start-by-learning-user-needs): evidence-based, recognisable, problem-focused needs.
- [GOV.UK: writing user stories](https://www.gov.uk/service-manual/agile-delivery/writing-user-stories): specific stories and acceptance criteria follow the broader need.
- [GitHub CLI project commands](https://cli.github.com/manual/gh_project): project inspection and item management.

GOV.UK user-needs guidance checked 15 December 2026. Local formatting and customization validation do not prove a live GitHub publication or the quality of every generated draft.
