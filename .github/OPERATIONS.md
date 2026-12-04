# 定期運用の自動化

| 対象                | 実行タイミング（JST、GitHub側の遅延あり） | 結果                              |
| ------------------- | ----------------------------------------- | --------------------------------- |
| CodeQL              | PR・main更新、毎週月曜11:11               | Security > Code scanning          |
| 全依存関係のOSV検査 | 毎週月曜10:19                             | Actions / 脆弱性Issue             |
| Dependabot PRの滞留 | 毎日09:43                                 | 48時間以上進まないPRをIssueへ集約 |

定期ワークフローはmainからのみ実行します。ActionsのRun workflowでも確認できます。
依存関係はインストールせず、全てのレビュー済みロックファイルをデータとして検査します。
検査サービスのエラー・未完了は正常扱いしません。脆弱性の発見で定期検査は失敗し、修正版が未提供のものも通知します。
既存のPR向け「新規導入バージョン」検査と、定期的な全体検査を併用します。

通知は所有者を担当者とするBot所有のIssueへ監視項目ごとに集約し、正常化すると閉じます。
再発時は同じIssueを開き直します。Issueに `operations-muted` ラベルを付けると通知の更新を止めます。
滞留検査はPRを変更しません。重大更新の手動レビュー待ちも通知対象です。
人が作成した同名Issueは変更しません。GitHubのIssue通知設定に従って通知されます。

Runtime Updates は毎日09:13 JSTにNode.js・npmの更新PRを準備します。配布物のハッシュ確認、系列別PR、実行環境での検証は [RUNTIME-UPDATES.md](RUNTIME-UPDATES.md) を参照してください。

## Cloudflare-specific adaptation

- Integration CI regenerates pinned Python contracts, checks real binding types,
  and runs local workerd/D1 rather than a Postgres service. The required job names
  and all-job `CI Success` gate match the Postgres operations policy.
- Installed ESM/CJS consumers run on Node 20.0.0, 20, 22, 24 and 26; development
  tools use the exact shared Node/npm pins. `workerd` is the additional reviewed
  native-package install script in the lockfile policy; CI installs with scripts
  disabled and verifies registry signatures before execution.
- Upstream diff reporting retains the Cloudflare submodule and correspondence
  checks. Python package versions are recorded independently of npm SemVer.
- npm initial registration and OIDC trust restoration are complete;
  see [publication recovery](../docs/PUBLISH-RECOVERY.md). No npm token is stored
  in GitHub. The original registration incident is retained as historical evidence.

### Workflow event policy

GitHub blocks `pull_request_target` by default in public repositories as of
2026-12-02. `.github/actions-event-policy.json` allows that event only for
`.github/workflows/dependency-queue.yml`; other workflows retain the default
protection. The controller checks out trusted main scripts and validates signed
same-repository bot PR metadata. It never installs or executes PR-head code.
Repository policy ID at setup: `21717`.

### Setup verification

The baseline commit `acc93ccf6ef53f05f041bb870e8171edb26cb992` passed the full
[CI run](https://github.com/videoq-jp/langchainjs-cloudflare/actions/runs/47177613432),
including 165 automation tests, 128 integration/unit assertions, Workers/D1,
Python contracts and all five consumer Node lines. Separate manual runs verified
runtime discovery, dependency security/stalls, upstream reporting, isolated
Claude environment setup and the App-backed dependency controller.
Initial npm registration and OIDC publication are complete; see
[the verified publication record](../docs/PUBLISH-RECOVERY.md).
