### Diff review: ops/wave2-findings 2dbfe72 (pull request 146, added since 53e5bd5): 1 points, 0 high

Base 53e5bd5 → 2dbfe72. 2 files read. [run](https://github.com/ddsabag/vehicle-app/actions/runs/51092623896). Suggestions only: nothing here blocks a release.

> Moving the luchit-uptime check before the KV write is the right idea, but without a KV store a mail can now be told quietly while nothing will ring the next day.

| severity | rule | where | what | fix |
|---|---|---|---|---|
| medium (likely) | bug | [worker/mail/worker.js:269](https://github.com/ddsabag/vehicle-app/blob/2dbfe7235e5adad4356ab67ddeec23f86abf9313/worker/mail/worker.js#L269) | `kept` now starts as `canDefer(env)` and is only reset when `env.ALERTS` exists. With no KV bound but luchit-uptime reachable, the failure is sent as the quiet 'לידיעה … יגיע צלצול' message, yet no pointer was written, so nothing will ring tomorrow. Before this change `kept` was false whenever there was no KV, so it rang at once. | Start with `let kept = false` and set the deferral flag only inside the `if (env.ALERTS)` block, for example `const defer = await canDefer(env)` there, then `kept = put ok ? defer : false`. |

Earlier on this pull request: [b60bd35](https://github.com/ddsabag/vehicle-app/blob/diff-review-out/ops-wave2-findings/b60bd35.md) 2 points; [53e5bd5](https://github.com/ddsabag/vehicle-app/blob/diff-review-out/ops-wave2-findings/53e5bd5.md) 1 point.
