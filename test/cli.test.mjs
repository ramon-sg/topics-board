// Tests of the command line, as built and as bundled, and of what the package publishes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const own = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

const run = (cli, ...args) =>
  spawnSync(process.execPath, [join(ROOT, cli), ...args], {
    encoding: "utf8",
  });

for (const cli of ["dist/cli.js", "bundle/cli.js"]) {
  test(`${cli} --version prints the package's version`, () => {
    const result = run(cli, "--version");

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${own.version}\n`);
  });
}

for (const args of [["--help"], ["-h"], []]) {
  test(`${JSON.stringify(args)} prints the help`, () => {
    const result = run("dist/cli.js", ...args);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Uso: topics-board/);
    assert.match(result.stdout, /--version/);
  });
}

for (const args of [["--nope"], ["serve"]]) {
  test(`${args[0]} is bad usage`, () => {
    const result = run("dist/cli.js", ...args);

    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /--help/);
  });
}

test("the package has the bundle and no runtime dependencies", () => {
  const [pack] = JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: ROOT,
      encoding: "utf8",
    }),
  );

  assert.deepEqual(pack.files.map((file) => file.path).sort(), [
    "LICENSE",
    "README.md",
    "bundle/cli.js",
    "package.json",
  ]);
  assert.equal(own.dependencies, undefined);
});
