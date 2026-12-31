import { execFileSync } from "node:child_process";

function git(args, input) {
  return execFileSync("git", ["--no-replace-objects", ...args], {
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      LC_ALL: "C",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
}

const [project, upstream, previous] = process.argv.slice(2);
if (
  process.argv.length < 4 ||
  process.argv.length > 5 ||
  process.argv
    .slice(2)
    .some(
      (pin) =>
        !/^[0-9a-f]{40}$/u.test(pin) ||
        git(["cat-file", "-t", pin]).trim() !== "commit",
    )
) {
  throw new Error(
    "Expected full Aina and upstream commit SHAs and optionally the previous upstream SHA",
  );
}
if (git(["rev-parse", "--is-shallow-repository"]).trim() !== "false")
  throw new Error("Use a complete clone");
const base = git(["merge-base", project, upstream]).trim();
if (previous) git(["merge-base", "--is-ancestor", previous, upstream]);

const origins = git([
  "log",
  "--format=%B",
  "--fixed-strings",
  "--grep=(cherry picked from commit ",
  upstream + ".." + project,
  "--",
]);
const sources = new Set(
  Array.from(
    origins.matchAll(/^\(cherry picked from commit ([0-9a-f]{40})\)$/gmu),
    (match) => match[1],
  ),
);

const log = git([
  "log",
  "--right-only",
  "--cherry-mark",
  "--no-merges",
  "--reverse",
  "--topo-order",
  "--format=%m%x00%H%x00%P%x00%s",
  "-z",
  project + "..." + upstream,
  ...(previous ? ["^" + previous] : []),
  "--",
]);
const fields = log.split("\0");
const candidates = [];
for (let i = 0; i < fields.length - 1; i += 4) {
  const [mark, commit, parent, subject] = fields.slice(i, i + 4);
  if (!parent || subject === undefined)
    throw new Error("Expected single-parent commits");
  candidates.push({
    commit,
    parent,
    subject,
    patchMatch: mark === "=",
    sourceRecorded: sources.has(commit),
  });
}

if (candidates.length) {
  const tree = git(["rev-parse", project + "^{tree}"]).trim();
  const input = candidates
    .map(({ parent, commit }) => {
      const trial = git([
        "-c",
        "user.name=Aina Trial",
        "-c",
        "user.email=trial@example.invalid",
        "commit-tree",
        tree,
        "-p",
        parent,
        "-m",
        "Trial against " + project,
      ]).trim();
      return trial + " " + commit + "\n";
    })
    .join("");
  const results = git(
    ["merge-tree", "--stdin", "--name-only", "--no-messages"],
    input,
  ).split("\0\0");
  if (results.pop() !== "" || results.length !== candidates.length)
    throw new Error("Incomplete merge-tree output");
  for (const [index, result] of results.entries()) {
    const [clean, mergedTree, ...conflicts] = result.split("\0");
    if (!["0", "1"].includes(clean) || !mergedTree)
      throw new Error("Unexpected merge-tree output");
    candidates[index].trial =
      clean === "0" ? "conflict" : mergedTree === tree ? "unchanged" : "clean";
    candidates[index].conflicts = conflicts;
  }
}
console.log(
  JSON.stringify(
    { project, upstream, base, previous: previous ?? null, candidates },
    null,
    2,
  ),
);
