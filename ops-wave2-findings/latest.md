### Diff review: ops/wave2-findings 5722bf1 (pull request 146, added since 16339b1): 1 points, 0 high

Base 16339b1 → 5722bf1. 7 files read. [run](https://github.com/ddsabag/vehicle-app/actions/runs/51739110670). Suggestions only: nothing here blocks a release.

> The change splits long diff reviews into parts, quiets night alerts for the backup clock and tells when it recovers, gives repository size its own weekly key, and adds AI-label and cover refusals to the social 'went up' message; there are two small gaps in what gets told.

| severity | rule | where | what | fix |
|---|---|---|---|---|
| medium | bug | [.github/scripts/infra-watch.mjs:280](https://github.com/ddsabag/vehicle-app/blob/5722bf1502d012840a2ceaff498f07b840ff6c70/.github/scripts/infra-watch.mjs#L280) | The report holds only one thing. On a Sunday with any other infra problem, the repository-size notice is dropped for that whole week. When the 1st of the month is a Sunday and the repository is big, the monthly old-branches notice is dropped too. | Send the infra-repo notice on its own (its own route call, or a second entry in the report) instead of as an alternative to the alert and the branches notice. |

Dropped (not tied to a line the change touched): 1.

- .github/social-publish.mjs:667 (a file the diff does not show): When Meta refuses the AI label, the 'went up' message now carries a manual to-do (add the label by hand). It is still sent silently and closed at once with clo…

Earlier on this pull request: [b60bd35](https://github.com/ddsabag/vehicle-app/blob/diff-review-out/ops-wave2-findings/b60bd35.md) 2 points; [53e5bd5](https://github.com/ddsabag/vehicle-app/blob/diff-review-out/ops-wave2-findings/53e5bd5.md) 1 point; [2dbfe72](https://github.com/ddsabag/vehicle-app/blob/diff-review-out/ops-wave2-findings/2dbfe72.md) 1 point; [7facb99](https://github.com/ddsabag/vehicle-app/blob/diff-review-out/ops-wave2-findings/7facb99.md) 0 points; [2d6c445](https://github.com/ddsabag/vehicle-app/blob/diff-review-out/ops-wave2-findings/2d6c445.md) 0 points; [c04a1de](https://github.com/ddsabag/vehicle-app/blob/diff-review-out/ops-wave2-findings/c04a1de.md) 0 points; [e8f59f7](https://github.com/ddsabag/vehicle-app/blob/diff-review-out/ops-wave2-findings/e8f59f7.md) 1 point; [e63fe6d](https://github.com/ddsabag/vehicle-app/blob/diff-review-out/ops-wave2-findings/e63fe6d.md) 0 points; [16339b1](https://github.com/ddsabag/vehicle-app/blob/diff-review-out/ops-wave2-findings/16339b1.md) 0 points.
