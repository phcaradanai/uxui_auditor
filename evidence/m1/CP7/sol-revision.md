# Source revision for independent M1 review

Local Git source: `C:/Users/phcar/project_uxui_auditor/.runtime/reviewer-snapshots/m1-source`

Branch: `m1-review`

Commit: `b6471865d6c30340eacf4e53012fab83b73859ec`

From PowerShell, with Node.js 24.22.3 on PATH, clone into a new local directory with the following commands.

```powershell
git clone --no-hardlinks --branch m1-review 'C:/Users/phcar/project_uxui_auditor/.runtime/reviewer-snapshots/m1-source' m1-reviewer-clone
Set-Location m1-reviewer-clone
git checkout --detach b6471865d6c30340eacf4e53012fab83b73859ec
git status --short --branch
npm ci
npx playwright install chromium
npm run build
npm run versions
npm test
```

The source snapshot contains the project, existing checkpoint evidence and the CP2 mutation matrix. The clean checkout has no `.runtime/`, `node_modules/`, `dist/` or `out/` before setup. The snapshot is immutable and retains the original evidence. The clean-clone logs generated after that commit belong to the original workspace's `evidence/m1/CP0/` directory.

The test suite binds 127.0.0.1:4173. Run it when that port is free. Codex's Windows sandbox denies Chromium's loopback navigation. Reviewer can run in a local terminal with loopback access or use an authorized loopback execution in Codex. The local clone command also needed an escalated execution in Codex because the sandbox blocked Git for Windows' MSYS process.

The independent Reviewer cloned this exact commit and ran the full suite. The resulting [CP0 test log](../CP0/test.txt) records 11 of 11 passing and exit 0. The [clean-tree log](../CP0/reviewer-clean-tree.txt) records the absent generated directories before setup. Sol's first clone test log is retained as `../CP0/first-clone-test-port-conflict.txt` because another run occupied port 4173. The final Reviewer sign-off is tracked separately.
