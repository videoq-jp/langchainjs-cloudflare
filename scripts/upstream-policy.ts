/** Pure report formatting; used by the isolated upstream issue-reporting job. */
export function upstreamIssue(
  current: string,
  latest: string,
  report: string,
  runUrl: string,
): { title: string; body: string } {
  if (!/^[a-f0-9]{40}$/.test(current) || !/^[a-f0-9]{40}$/.test(latest))
    throw new Error("Invalid upstream commit");
  if (new TextEncoder().encode(report).length > 50000)
    throw new Error("Upstream report exceeds 50 KB");
  if (
    !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(
      runUrl,
    )
  )
    throw new Error("Invalid workflow URL");
  return {
    title: `Upstream sync: cloudflare/langchain-cloudflare (${current.slice(0, 7)} → ${latest.slice(0, 7)})`,
    body: `The pinned upstream requires review. Do not advance the submodule without porting and verifying the affected behavior.\n\nPinned: ${current}\nLatest: ${latest}\nWorkflow: ${runUrl}\n\n## Report\n\n${report.replaceAll("```", "~~~")}\n\n## Checklist\n\n- [ ] Review changed upstream source and tests\n- [ ] Port behavior and update compatibility tests\n- [ ] Update docs/PORTING.md and upstream pin\n- [ ] Run typecheck, unit, workerd and package checks\n`,
  };
}
