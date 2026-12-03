import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { upstreamIssue } from "./upstream-policy.ts";
const { title, body } = upstreamIssue(
  process.env.CURRENT ?? "",
  process.env.LATEST ?? "",
  readFileSync("upstream-report.txt", "utf8"),
  process.env.RUN_URL ?? "",
);
function gh(args: string[]): string {
  return execFileSync("gh", args, { encoding: "utf8" }).trim();
}
const directory = mkdtempSync(join(tmpdir(), "cloudflare-upstream-report-"));
try {
  const bodyPath = join(directory, "body.md");
  writeFileSync(bodyPath, body);
  gh([
    "label",
    "create",
    "upstream",
    "--description",
    "Cloudflare upstream port review",
    "--color",
    "0E8A16",
    "--force",
  ]);
  const issues = JSON.parse(
    gh([
      "issue",
      "list",
      "--label",
      "upstream",
      "--state",
      "open",
      "--json",
      "number,title",
    ]),
  ) as { number: number; title: string }[];
  const existing = issues.find((issue) =>
    issue.title.startsWith("Upstream sync: cloudflare/langchain-cloudflare"),
  );
  gh(
    existing
      ? [
          "issue",
          "edit",
          String(existing.number),
          "--title",
          title,
          "--body-file",
          bodyPath,
        ]
      : [
          "issue",
          "create",
          "--title",
          title,
          "--label",
          "upstream",
          "--body-file",
          bodyPath,
        ],
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
