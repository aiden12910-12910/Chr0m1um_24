# Engineering Decisions

## 2026-12-21 — Agent rollout starts analysis-only

- Use GitHub Actions to run the workflow when an authorized repository owner comments `/agent analyze` on an Issue.
- Use Cloudflare Workers AI model `@cf/zai-org/glm-4.7-flash` as the initial hosted model.
- Store durable project context in reviewed Markdown files in this repository.
- Keep GitHub permissions limited to reading repository contents and writing Issue comments.
- Do not grant contents-write or pull-request-write permissions in the bootstrap workflow.
- Do not generate or apply code patches in this first phase.
- No automatic merge, deployment, or live VM operations.
- If Cloudflare credentials are absent or the free allocation is exhausted, the AI analysis step must fail closed; do not switch to a paid plan or alternate paid provider.

## Future changes require review

- Any code-writing workflow needs a separate security review and explicit owner approval.
- Any memory update must be reviewed as a normal repository change.
- Keep the existing `validate.yml` workflow intact.
