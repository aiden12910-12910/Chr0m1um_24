# Chr0m1um Agent Setup

## Current rollout status

The bootstrap integration is analysis-only. It does not edit repository files, create branches, open pull requests, merge changes, deploy Cloudflare resources, or operate the live VM.

The workflow is stored at `.github/workflows/issue-agent.yml`. GitHub only receives `issue_comment` workflow events from the repository's default branch, so this workflow will not run until this branch has been reviewed and merged into `main`.

## Requirements

- A Cloudflare account with Workers AI available on the Free plan.
- A Cloudflare API token scoped to this account with the minimum Workers AI permission needed to run inference (Workers AI: Read).
- The Cloudflare account ID.

Add these two repository Actions secrets under **Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account ID.
- `CLOUDFLARE_AI_TOKEN`: the scoped API token.

Never add either value to a source file, Issue, pull request, or chat message. Do not use an account-wide Global API Key.

## Invoke the analysis

After the workflow is present on `main` and both secrets are configured, comment on a normal GitHub Issue as the repository owner:

```text
/agent analyze
```

The workflow ignores pull-request comments and comments from anyone other than the repository owner. During this bootstrap phase, it posts at most one successful AI analysis comment per Issue.

## Model and quota

- Model: `@cf/zai-org/glm-4.7-flash`.
- Provider: Cloudflare Workers AI REST API.
- The workflow sends one bounded request per eligible Issue command.
- It does not configure a paid fallback. If the account's free daily allocation is exhausted, the request fails and no model switch or paid upgrade is attempted.
- Cloudflare's published Workers AI Free allocation is 10,000 Neurons per day, resetting at 00:00 UTC. Actual Issue count depends on prompt and completion size.

Check current Cloudflare pricing and model availability before enabling the workflow:
- https://developers.cloudflare.com/workers-ai/platform/pricing/
- https://developers.cloudflare.com/workers-ai/models/glm-4.7-flash/

## Permissions and safety

The workflow grants only:
- `contents: read`
- `issues: write`

It does not grant `contents: write`, `pull-requests: write`, deployment permissions, or access to the live VM. Issue text is treated as untrusted input. The model receives the Issue and the project's reviewed Markdown memory; it is not given repository write tools.

The existing `.github/workflows/validate.yml` is intentionally unchanged.

## Next phase

A code-writing agent must be designed and reviewed separately. Do not expand this workflow's permissions or add patch application, branch pushes, PR creation, merging, or deployment without a separate explicit review and approval.
