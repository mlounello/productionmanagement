import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";

const socket = process.env.PM_AUDITION_TEST_SOCKET;
const prefix = "set search_path=app_production_management,public; set test.actor='00000000-0000-4000-8000-000000000001';";
function run(sql) {
  return new Promise((resolve, reject) => {
    const child = spawn("psql", ["-h", socket, "-d", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", `${prefix} ${sql}`]);
    let output = "";
    child.stdout.on("data", (bytes) => { output += bytes; });
    child.stderr.on("data", (bytes) => { output += bytes; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output: output.trim() }));
  });
}

test("competing moves to one seat admit exactly one and preserve the losing booking", { skip: !socket }, async () => {
  // The first writer holds both its submission and destination slot through commit.
  // Either connection may win; neither outcome can overbook.
  const results = await Promise.all([
    run("begin; select move_test(4,120,121); select pg_sleep(.25); commit;"),
    run("begin; select move_test(5,114,121); select pg_sleep(.25); commit;"),
  ]);
  assert.deepEqual(results.map(({ code }) => code).sort(), [0, 1], JSON.stringify(results));
  assert.match(results.find(({ code }) => code !== 0).output, /destination is full/);
  const verified = await run("select count(*) from audition_submission_slots where slot_id=u(121); select count(*) from audition_submission_slots where submission_id in (u(4),u(5)) and slot_id in (u(120),u(114));");
  assert.equal(verified.code, 0);
  assert.equal(verified.output, "1\n1");
});
